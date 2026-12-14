import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FastForward,
  Loader2,
  Lock,
  Maximize,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Rewind,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Subtitles,
  Tv,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AdBlockerPanel } from "@/components/ms/AdBlockerPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  incrementAdShieldBlockedCount,
  recordAdShieldBlock,
  useAdShieldState,
} from "@/lib/ad-shield-store";
import { installParentNavigationGuard } from "@/lib/site-ad-blocker";
import {
  buildVidSrcEmbedUrl,
  getCompatibleIframeSandbox,
  getSafeIframeOrigin,
  isApprovedEmbedUrl,
  isRunningInsideSandboxedAncestor,
  parseValidHttpsSubtitleUrl,
  resolveVidSrcSourceId,
  sanitizeWorkingVidSrcDomain,
  WORKING_VIDSRC_DOMAINS,
  type ApprovedVidSrcDomain,
  type MediaType,
  type PlayerSettings,
} from "@/lib/vidsrc-player";
import {
  fetchVidSrcInfo,
  loadPlayerSettings,
  loadWatchProgress,
  savePlayerSettings,
  saveWatchProgress,
  type VidSrcSeasonMetadata,
} from "@/lib/vidsrc-service";
import { cn } from "@/lib/utils";

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

const SUBTITLE_LANGUAGES = [
  { code: "", label: "Default (Player)" },
  { code: "en", label: "English (en)" },
  { code: "es", label: "Spanish (es)" },
  { code: "fr", label: "French (fr)" },
  { code: "de", label: "German (de)" },
  { code: "pt", label: "Portuguese (pt)" },
  { code: "ar", label: "Arabic (ar)" },
  { code: "hi", label: "Hindi (hi)" },
  { code: "ja", label: "Japanese (ja)" },
  { code: "ko", label: "Korean (ko)" },
  { code: "zh", label: "Chinese (zh)" },
] as const;

type PlayerStatus = "idle" | "playing" | "paused" | "completed" | "seeked";

function formatTimecode(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface TheaterPlayerProps {
  mediaType: MediaType;
  imdbId?: string | null | undefined;
  tmdbId?: number | string | null | undefined;
  id?: string | number | null | undefined;
  title: string;
  year?: number | null | undefined;
  quality?: string | null | undefined;
  initialSeason?: number | undefined;
  initialEpisode?: number | undefined;
  initialSeasonsCount?: number | null | undefined;
  defaultDomain?: string | undefined;
  onClose: () => void;
  onEpisodeChange?: ((season: number, episode: number) => void) | undefined;
}

export const TheaterPlayer: React.FC<TheaterPlayerProps> = ({
  mediaType,
  imdbId,
  tmdbId,
  id,
  title,
  year,
  quality,
  initialSeason = 1,
  initialEpisode = 1,
  initialSeasonsCount,
  defaultDomain,
  onClose,
  onEpisodeChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const verifiedOriginRef = useRef<string | null>(null);
  const statusRef = useRef<PlayerStatus>("idle");
  const lastSavedFlushRef = useRef<number>(0);

  const sourceId = useMemo(
    () => resolveVidSrcSourceId({ imdbId, tmdbId, id }),
    [id, imdbId, tmdbId],
  );

  const [settings, setSettings] = useState<PlayerSettings>(() => {
    const stored = loadPlayerSettings();
    if (defaultDomain && stored.domain === "vidsrc.sh") {
      return { ...stored, domain: sanitizeWorkingVidSrcDomain(defaultDomain) };
    }
    return { ...stored, domain: sanitizeWorkingVidSrcDomain(stored.domain) };
  });

  const [season, setSeason] = useState(initialSeason);
  const [episode, setEpisode] = useState(initialEpisode);
  const [theaterWide, setTheaterWide] = useState(true);
  const [showOptions, setShowOptions] = useState(false);
  const [showShieldPanel, setShowShieldPanel] = useState(false);
  const [clicksUnlocked, setClicksUnlocked] = useState(false);
  const [unlockSecondsLeft, setUnlockSecondsLeft] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [restartedFromZero, setRestartedFromZero] = useState(false);

  // Two-way player telemetry state
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // Live VidSrc metadata verification state
  const [metaLoading, setMetaLoading] = useState(false);
  const [resolvedTitle, setResolvedTitle] = useState<string>(title);
  const [resolvedYear, setResolvedYear] = useState<number | null>(year ?? null);
  const [resolvedQuality, setResolvedQuality] = useState<string | null>(quality ?? null);
  const [seasons, setSeasons] = useState<VidSrcSeasonMetadata[]>([]);
  const [metaWarning, setMetaWarning] = useState<string | null>(null);

  // Saved resume position for the active title/episode
  const [resumeSeconds, setResumeSeconds] = useState<number>(0);
  const [sandboxedHost, setSandboxedHost] = useState<boolean>(false);

  useEffect(() => {
    setSandboxedHost(isRunningInsideSandboxedAncestor());
  }, []);

  const adShield = useAdShieldState();
  const approvedDomain = useMemo(
    () => sanitizeWorkingVidSrcDomain(settings.domain),
    [settings.domain],
  );
  const useTvPicker = mediaType === "tv" && Boolean(settings.useTvPicker);

  // Reset title/episode state when a new media item is selected
  useEffect(() => {
    setSeason(initialSeason);
    setEpisode(initialEpisode);
    setResolvedTitle(title);
    setResolvedYear(year ?? null);
    setResolvedQuality(quality ?? null);
    setSeasons([]);
    setMetaWarning(null);
    setRestartedFromZero(false);
    setStatus("idle");
    setCurrentTime(0);
    setDuration(0);
  }, [mediaType, sourceId, title, year, quality, initialSeason, initialEpisode]);

  // Persist PlayerSettings whenever modified
  const updateSettings = useCallback((patch: Partial<PlayerSettings>) => {
    setSettings((prev) => {
      const next: PlayerSettings = {
        ...prev,
        ...patch,
        domain: sanitizeWorkingVidSrcDomain(patch.domain ?? prev.domain),
      };
      savePlayerSettings(next);
      return next;
    });
  }, []);

  // Load saved watch progress whenever title/season/episode changes
  useEffect(() => {
    if (!sourceId || useTvPicker) {
      setResumeSeconds(0);
      return;
    }
    const saved = loadWatchProgress({
      mediaType,
      sourceId,
      season: mediaType === "tv" ? season : undefined,
      episode: mediaType === "tv" ? episode : undefined,
    });
    setRestartedFromZero(false);
    setResumeSeconds(saved && saved.progress > 5 ? Math.floor(saved.progress) : 0);
  }, [episode, mediaType, season, sourceId, useTvPicker]);

  const effectiveStartAt = useMemo(() => {
    if (useTvPicker || restartedFromZero) return undefined;
    return resumeSeconds > 5 ? resumeSeconds : undefined;
  }, [restartedFromZero, resumeSeconds, useTvPicker]);

  const embedUrl = useMemo(() => {
    if (!sourceId) return "";
    const candidate = buildVidSrcEmbedUrl({
      domain: approvedDomain,
      mediaType,
      id: sourceId,
      season: mediaType === "tv" ? season : undefined,
      episode: mediaType === "tv" ? episode : undefined,
      useTvPicker,
      startAt: effectiveStartAt,
      settings,
    });
    return isApprovedEmbedUrl(candidate) ? candidate : "";
  }, [approvedDomain, effectiveStartAt, episode, mediaType, season, settings, sourceId, useTvPicker]);

  const sandboxAttr = useMemo(
    () => getCompatibleIframeSandbox(approvedDomain),
    [approvedDomain],
  );

  // Sync statusRef for popup/redirect guard
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Reset verified origin & automatically re-arm Click-Shield whenever embed URL changes
  useEffect(() => {
    verifiedOriginRef.current = null;
    setStatus("idle");
    setCurrentTime(0);
    setDuration(0);
    setClicksUnlocked(false);
    setUnlockSecondsLeft(0);
  }, [embedUrl, reloadNonce]);

  // Auto re-lock Click-Shield 20s after user unlocks direct player clicks
  useEffect(() => {
    if (!clicksUnlocked) {
      setUnlockSecondsLeft(0);
      return;
    }
    setUnlockSecondsLeft(20);
    const interval = window.setInterval(() => {
      setUnlockSecondsLeft((prev) => {
        if (prev <= 1) {
          setClicksUnlocked(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [clicksUnlocked]);

  const toggleStageFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el || typeof document === "undefined") return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejections in restricted frames
    }
  }, []);

  // Layer 1: Parent popup & top-navigation redirect guard while TheaterPlayer is open & shield is enabled
  useEffect(() => {
    if (!adShield.enabled) return;
    return installParentNavigationGuard(
      () => iframeRef.current,
      () => statusRef.current === "playing",
      (detail) => {
        if (detail) {
          recordAdShieldBlock(detail);
        } else {
          incrementAdShieldBlockedCount();
        }
      },
    );
  }, [adShield.enabled]);

  // Live availability & episode metadata verification via VidSrc /info/...json
  useEffect(() => {
    if (!sourceId) return;
    const controller = new AbortController();
    setMetaLoading(true);
    setMetaWarning(null);

    void fetchVidSrcInfo({
      domain: approvedDomain,
      mediaType,
      id: sourceId,
      season: mediaType === "tv" ? season : undefined,
      episode: mediaType === "tv" ? episode : undefined,
      useTvPicker,
      signal: controller.signal,
    })
      .then((info) => {
        if (controller.signal.aborted) return;
        if (info.title) setResolvedTitle(info.title);
        if (info.year) setResolvedYear(info.year);
        if (info.quality) setResolvedQuality(info.quality);
        if (info.seasons.length > 0) setSeasons(info.seasons);
        setMetaWarning(info.available ? null : info.errorMessage);
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        if (!controller.signal.aborted) {
          setMetaWarning(
            `Could not verify live metadata on ${approvedDomain}. Playback may still work.`,
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setMetaLoading(false);
      });

    return () => controller.abort();
  }, [approvedDomain, episode, mediaType, season, sourceId, useTvPicker]);

  const handleEpisodeSelect = useCallback(
    (nextSeason: number, nextEpisode: number) => {
      setSeason(nextSeason);
      setEpisode(nextEpisode);
      setRestartedFromZero(false);
      onEpisodeChange?.(nextSeason, nextEpisode);
    },
    [onEpisodeChange],
  );

  // Parent -> Iframe postMessage command dispatcher (silent try/catch fallback to '*')
  const sendCommand = useCallback(
    (action: string, value?: number) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || !embedUrl) return;
      const targetOrigin = verifiedOriginRef.current || getSafeIframeOrigin(embedUrl) || "*";
      const payload = {
        player: true,
        action,
        ...(typeof value === "number" ? { value } : {}),
      };
      try {
        win.postMessage(payload, targetOrigin);
      } catch {
        try {
          win.postMessage(payload, "*");
        } catch {
          // Never surface postMessage errors to the user
        }
      }
    },
    [embedUrl],
  );

  // Keyboard shortcuts (Escape closes; Space, ArrowLeft/Right, M, F control playback safely via postMessage)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName.toUpperCase();
      if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") {
        return;
      }
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (!embedUrl) return;
      if (event.key === " " || event.key === "k" || event.key === "K") {
        event.preventDefault();
        const nextAction = statusRef.current === "playing" ? "pause" : "play";
        sendCommand(nextAction);
        setStatus(nextAction === "play" ? "playing" : "paused");
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        sendCommand("seek-10");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        sendCommand("seek+10");
      } else if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        setIsMuted((prev) => {
          const next = !prev;
          sendCommand(next ? "mute" : "unmute");
          return next;
        });
      } else if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        void toggleStageFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [embedUrl, onClose, sendCommand, toggleStageFullscreen]);

  // Iframe -> Parent PLAYER_EVENT listener (strictly verified against iframeRef.current.contentWindow)
  useEffect(() => {
    if (!embedUrl || !sourceId) return;

    const onMessage = (event: MessageEvent) => {
      const frameWin = iframeRef.current?.contentWindow;
      if (!frameWin || event.source !== frameWin) return;

      if (event.origin && event.origin !== "null") {
        verifiedOriginRef.current = event.origin;
      }

      let payload: unknown = event.data;
      if (typeof payload === "string") {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== "object") return;
      const msg = payload as {
        type?: unknown;
        data?: {
          player_status?: unknown;
          player_progress?: unknown;
          player_duration?: unknown;
          player_info?: {
            season?: unknown;
            episode?: unknown;
          };
        };
      };

      if (msg.type !== "PLAYER_EVENT" || !msg.data) return;

      const rawStatus = msg.data.player_status;
      const nextStatus: PlayerStatus | null =
        rawStatus === "playing" ||
        rawStatus === "paused" ||
        rawStatus === "seeked" ||
        rawStatus === "completed"
          ? rawStatus
          : null;
      const nextProgress =
        typeof msg.data.player_progress === "number" && Number.isFinite(msg.data.player_progress)
          ? Math.max(0, msg.data.player_progress)
          : 0;
      const nextDuration =
        typeof msg.data.player_duration === "number" && Number.isFinite(msg.data.player_duration)
          ? Math.max(0, msg.data.player_duration)
          : 0;

      if (nextStatus) setStatus(nextStatus);
      if (nextProgress >= 0) setCurrentTime(nextProgress);
      if (nextDuration > 0) setDuration(nextDuration);

      if (nextStatus) {
        const now = Date.now();
        const isTerminal =
          nextStatus === "paused" || nextStatus === "seeked" || nextStatus === "completed";
        if (isTerminal || now - lastSavedFlushRef.current >= 3_000) {
          lastSavedFlushRef.current = now;
          const infoSeason = Number(msg.data.player_info?.season);
          const infoEpisode = Number(msg.data.player_info?.episode);
          const effectiveSeason =
            mediaType === "tv"
              ? Number.isInteger(infoSeason) && infoSeason >= 1
                ? infoSeason
                : season
              : undefined;
          const effectiveEpisode =
            mediaType === "tv"
              ? Number.isInteger(infoEpisode) && infoEpisode >= 1
                ? infoEpisode
                : episode
              : undefined;

          saveWatchProgress({
            mediaType,
            sourceId,
            title: resolvedTitle,
            season: effectiveSeason,
            episode: effectiveEpisode,
            progress: nextStatus === "completed" ? 0 : nextProgress,
            duration: nextDuration,
          });
        }
      }

      // Auto-advance TV episode on completion when autonext is enabled & not in Series Picker mode
      if (
        nextStatus === "completed" &&
        mediaType === "tv" &&
        settings.autonext &&
        !useTvPicker
      ) {
        const curS = Number(msg.data.player_info?.season ?? season) || season;
        const curE = Number(msg.data.player_info?.episode ?? episode) || episode;
        const seasonInfo = seasons.find((item) => item.season === curS);
        if (seasonInfo && curE >= seasonInfo.episodes) {
          const nextSeason = seasons.find((item) => item.season === curS + 1);
          if (nextSeason) {
            handleEpisodeSelect(nextSeason.season, 1);
          }
        } else {
          handleEpisodeSelect(curS, Math.min(curE + 1, 500));
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    embedUrl,
    episode,
    handleEpisodeSelect,
    mediaType,
    resolvedTitle,
    season,
    seasons,
    settings.autonext,
    sourceId,
    useTvPicker,
  ]);

  const seasonOptions = useMemo<VidSrcSeasonMetadata[]>(() => {
    if (seasons.length > 0) return seasons;
    const count = Math.max(initialSeasonsCount ?? 5, season, 1);
    return Array.from({ length: Math.min(count, 30) }, (_, idx) => ({
      season: idx + 1,
      episodes: Math.max(24, episode),
    }));
  }, [episode, initialSeasonsCount, season, seasons]);

  const activeSeasonMeta =
    seasonOptions.find((item) => item.season === season) ?? seasonOptions[0];
  const activeEpisodeCount = Math.max(activeSeasonMeta?.episodes ?? 24, episode, 1);

  const canGoPrevEpisode =
    mediaType === "tv" && !useTvPicker && (episode > 1 || season > (seasonOptions[0]?.season ?? 1));
  const lastSeasonMeta = seasonOptions[seasonOptions.length - 1];
  const canGoNextEpisode =
    mediaType === "tv" &&
    !useTvPicker &&
    Boolean(
      !lastSeasonMeta ||
        season < lastSeasonMeta.season ||
        episode < lastSeasonMeta.episodes,
    );

  const goPrevEpisode = () => {
    if (episode > 1) {
      handleEpisodeSelect(season, episode - 1);
      return;
    }
    const idx = seasonOptions.findIndex((s) => s.season === season);
    if (idx > 0) {
      const prevSeason = seasonOptions[idx - 1];
      if (prevSeason) handleEpisodeSelect(prevSeason.season, prevSeason.episodes);
    }
  };

  const goNextEpisode = () => {
    if (activeSeasonMeta && episode < activeSeasonMeta.episodes) {
      handleEpisodeSelect(season, episode + 1);
      return;
    }
    const idx = seasonOptions.findIndex((s) => s.season === season);
    if (idx >= 0 && idx < seasonOptions.length - 1) {
      const nextSeason = seasonOptions[idx + 1];
      if (nextSeason) handleEpisodeSelect(nextSeason.season, 1);
    } else {
      handleEpisodeSelect(season, Math.min(episode + 1, 500));
    }
  };

  const handleRestartFromZero = () => {
    setRestartedFromZero(true);
    setResumeSeconds(0);
    setCurrentTime(0);
    if (sourceId) {
      saveWatchProgress({
        mediaType,
        sourceId,
        title: resolvedTitle,
        season: mediaType === "tv" ? season : undefined,
        episode: mediaType === "tv" ? episode : undefined,
        progress: 0,
        duration,
      });
    }
    sendCommand("seek0");
    setReloadNonce((n) => n + 1);
  };

  const subtitleUrlTrimmed = (settings.subUrl ?? "").trim();
  const subtitleUrlInvalid =
    subtitleUrlTrimmed.length > 0 && !parseValidHttpsSubtitleUrl(subtitleUrlTrimmed);

  const progressPercent =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const clickShieldActive = Boolean(
    embedUrl && adShield.enabled && adShield.categories.clickShield && !clicksUnlocked,
  );

  const handleSafePlayToggle = useCallback(
    (fromClickShield = false) => {
      const nextAction = statusRef.current === "playing" ? "pause" : "play";
      sendCommand(nextAction);
      setStatus(nextAction === "play" ? "playing" : "paused");
      if (fromClickShield) {
        recordAdShieldBlock({
          category: "clickShield",
          method: "click-shield",
          target: "Protected video click (kept inside MovieStream)",
          rule: "VidSrc Click-Shield",
        });
      }
    },
    [sendCommand],
  );

  return (
    <section
      aria-label={`VidSrc Theater Player: ${resolvedTitle}`}
      data-testid="vidsrc-theater-player"
      data-ms-ui="theater-player"
      className={cn(
        "mb-8 transition-all duration-200",
        theaterWide ? "w-full" : "mx-auto max-w-4xl",
      )}
    >
      <div
        ref={containerRef}
        className="overflow-hidden rounded-2xl border border-border/90 bg-zinc-950 shadow-2xl"
      >
        {/* Top Theater Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 bg-black/90 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="inline-flex shrink-0 items-center rounded-md bg-primary/20 px-2 py-0.5 text-[11px] font-bold tracking-wider text-primary uppercase">
              {mediaType === "tv"
                ? useTvPicker
                  ? "TV Picker"
                  : `S${season} E${episode}`
                : "Movie"}
            </span>
            <div className="min-w-0">
              <h2 className="truncate font-display text-xl tracking-wide text-white sm:text-2xl">
                {resolvedTitle}
              </h2>
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/65">
                {resolvedYear && <span>{resolvedYear}</span>}
                {resolvedQuality && (
                  <>
                    <span>·</span>
                    <span className="font-semibold text-emerald-400">{resolvedQuality}</span>
                  </>
                )}
                <span>·</span>
                <span className="font-mono text-[11px] text-white/55">{approvedDomain}</span>
                {metaLoading && (
                  <span className="inline-flex items-center gap-1 text-primary">
                    <Loader2 className="size-3 animate-spin" />
                    Checking info…
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Toolbar Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowShieldPanel((v) => !v)}
              data-testid="ad-shield-toggle-btn"
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors",
                adShield.enabled
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25",
              )}
            >
              {adShield.enabled ? (
                <ShieldCheck className="size-3.5" />
              ) : (
                <ShieldAlert className="size-3.5" />
              )}
              <span className="whitespace-nowrap">AdBlock Shield</span>
              {adShield.blockedCount > 0 && (
                <span
                  data-testid="ad-shield-count"
                  className="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] tabular-nums"
                >
                  {adShield.blockedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              data-testid="player-options-toggle-btn"
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                showOptions
                  ? "border-primary bg-primary/20 text-white"
                  : "border-white/15 bg-white/5 text-white/85 hover:bg-white/15",
              )}
            >
              <SlidersHorizontal className="size-3.5" />
              <span className="hidden sm:inline">Player Options</span>
            </button>

            <button
              type="button"
              onClick={() => setTheaterWide((w) => !w)}
              data-testid="theater-width-toggle-btn"
              title={theaterWide ? "Switch to Compact view" : "Switch to Theater view"}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/85 transition hover:bg-white/15"
            >
              {theaterWide ? (
                <>
                  <Minimize2 className="size-3.5" />
                  <span className="hidden md:inline">Compact</span>
                </>
              ) : (
                <>
                  <Maximize2 className="size-3.5" />
                  <span className="hidden md:inline">Theater</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              title="Reload player"
              aria-label="Reload player"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white/85 transition hover:bg-white/15"
            >
              <RefreshCw className="size-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Close player (Esc)"
              aria-label="Close player"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white/85 transition hover:border-primary/60 hover:bg-primary/20 hover:text-white"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Sandboxed Host Preview Banner (outer preview iframe inherits sandbox into VidSrc) */}
        {sandboxedHost && (
          <div
            role="alert"
            data-testid="vidsrc-sandboxed-host-banner"
            className="flex flex-wrap items-center justify-between gap-2.5 border-b border-amber-500/35 bg-amber-950/60 px-4 py-2.5 text-xs text-amber-100"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
              <p className="leading-relaxed">
                <strong className="text-white">Preview pane sandbox detected:</strong> This
                embedded preview wraps MovieStream in an outer{" "}
                <code className="rounded bg-black/40 px-1">&lt;iframe sandbox&gt;</code>, which
                browsers automatically inherit into child frames and VidSrc rejects. Open
                MovieStream directly in a full browser tab to play VidSrc videos.
              </p>
            </div>
            <a
              href={typeof window !== "undefined" ? window.location.href : "/vidsrc"}
              target="_blank"
              rel="noopener noreferrer"
              data-ms-allow-new-tab="true"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary/90"
            >
              <ExternalLink className="size-3.5" />
              Open in Full Tab
            </a>
          </div>
        )}

        {/* Non-blocking Availability Warning Banner */}
        {metaWarning && (
          <div
            role="status"
            data-testid="vidsrc-availability-warning"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-950/40 px-4 py-2 text-xs text-amber-200"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0 text-amber-400" />
              <span>{metaWarning}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowOptions(true)}
              className="font-semibold text-amber-300 underline underline-offset-2 hover:text-white"
            >
              Switch mirror
            </button>
          </div>
        )}

        {/* Resume From Saved Position Banner */}
        {resumeSeconds > 15 && !restartedFromZero && !useTvPicker && (
          <div
            data-testid="vidsrc-resume-banner"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-primary/25 bg-primary/10 px-4 py-2 text-xs text-white"
          >
            <span>
              Resuming from saved position at{" "}
              <strong className="font-mono text-primary">{formatTimecode(resumeSeconds)}</strong>
            </span>
            <button
              type="button"
              onClick={handleRestartFromZero}
              className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/50 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/15"
            >
              <RotateCcw className="size-3" />
              Restart from 0:00
            </button>
          </div>
        )}

        {/* Built-in Standard AdBlock Shield Control Panel */}
        {showShieldPanel && <AdBlockerPanel onClose={() => setShowShieldPanel(false)} />}

        {/* Direct-Clicks Unlocked Auto-Relock Warning Strip */}
        {clicksUnlocked && adShield.enabled && adShield.categories.clickShield && (
          <div
            data-testid="click-shield-unlocked-banner"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-950/50 px-4 py-2 text-xs text-amber-100"
          >
            <span className="flex items-center gap-2">
              <Unlock className="size-3.5 shrink-0 text-amber-400" />
              Direct player menu clicks unlocked — auto re-locks in{" "}
              <strong className="font-mono tabular-nums text-white">{unlockSecondsLeft}s</strong>
            </span>
            <button
              type="button"
              onClick={() => setClicksUnlocked(false)}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              <Lock className="size-3" />
              Re-lock Click-Shield
            </button>
          </div>
        )}

        {/* Expandable Player Options Panel */}
        {showOptions && (
          <div
            data-testid="player-options-panel"
            className="grid gap-4 border-b border-white/10 bg-zinc-900/90 px-4 py-4 text-xs text-white sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="space-y-1.5">
              <label htmlFor="vidsrc-mirror-select" className="block font-semibold text-white/85">
                Mirror Domain
              </label>
              <select
                id="vidsrc-mirror-select"
                value={approvedDomain}
                onChange={(e) =>
                  updateSettings({ domain: e.target.value as ApprovedVidSrcDomain })
                }
                className="h-9 w-full rounded-lg border border-white/15 bg-zinc-950 px-2.5 text-xs text-white outline-none focus:ring-1 focus:ring-primary"
              >
                {WORKING_VIDSRC_DOMAINS.map((dom) => (
                  <option key={dom} value={dom}>
                    {dom}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vidsrc-dslang-select" className="block font-semibold text-white/85">
                Default Subtitle Language
              </label>
              <select
                id="vidsrc-dslang-select"
                value={settings.dsLang ?? ""}
                onChange={(e) => updateSettings({ dsLang: e.target.value })}
                className="h-9 w-full rounded-lg border border-white/15 bg-zinc-950 px-2.5 text-xs text-white outline-none focus:ring-1 focus:ring-primary"
              >
                {SUBTITLE_LANGUAGES.map((lang) => (
                  <option key={lang.code || "default"} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vidsrc-suburl-input" className="flex items-center gap-1 font-semibold text-white/85">
                <Subtitles className="size-3.5 text-primary" />
                External Subtitle (.vtt/.srt HTTPS)
              </label>
              <Input
                id="vidsrc-suburl-input"
                type="url"
                value={settings.subUrl ?? ""}
                onChange={(e) => updateSettings({ subUrl: e.target.value })}
                placeholder="https://example.com/captions.vtt"
                className="h-9 border-white/15 bg-zinc-950 text-xs text-white"
              />
              {subtitleUrlInvalid && (
                <p className="text-[11px] text-amber-400">
                  Must be a valid HTTPS URL (ignored until valid).
                </p>
              )}
              {subtitleUrlTrimmed && !subtitleUrlInvalid && (
                <div className="flex gap-1.5 pt-1">
                  <Input
                    value={settings.subLabel ?? ""}
                    onChange={(e) => updateSettings({ subLabel: e.target.value })}
                    placeholder="Label (e.g. English)"
                    className="h-8 border-white/15 bg-zinc-950 text-xs text-white"
                  />
                  <Input
                    value={settings.subLang ?? ""}
                    onChange={(e) => updateSettings({ subLang: e.target.value })}
                    placeholder="Lang (en)"
                    className="h-8 w-20 border-white/15 bg-zinc-950 text-xs text-white"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-white/85">Autoplay on load</span>
                  <Switch
                    checked={settings.autoplay}
                    onCheckedChange={(checked) => updateSettings({ autoplay: checked })}
                    aria-label="Toggle autoplay"
                  />
                </div>
                {mediaType === "tv" && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-white/85">Auto-Next Episode</span>
                    <Switch
                      checked={settings.autonext}
                      onCheckedChange={(checked) => updateSettings({ autonext: checked })}
                      aria-label="Toggle auto-next episode"
                    />
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="h-8 w-full border-white/15 bg-white/5 text-xs text-white hover:bg-white/15"
              >
                <RefreshCw className="mr-1.5 size-3.5" />
                Reload Player
              </Button>
            </div>
          </div>
        )}

        {/* TV Season/Episode Selector & Series Picker Mode Bar */}
        {mediaType === "tv" && (
          <div
            data-testid="vidsrc-tv-controls"
            className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 bg-zinc-950 px-4 py-2.5 text-xs text-white"
          >
            <div className="flex items-center gap-1.5">
              <Tv className="size-3.5 text-primary" />
              <div className="inline-flex rounded-lg border border-white/15 bg-black/60 p-0.5">
                <button
                  type="button"
                  onClick={() => updateSettings({ useTvPicker: false })}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    !useTvPicker ? "bg-primary text-white" : "text-white/70 hover:text-white",
                  )}
                >
                  Episode Selector
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ useTvPicker: true })}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    useTvPicker ? "bg-primary text-white" : "text-white/70 hover:text-white",
                  )}
                >
                  Series Picker
                </button>
              </div>
            </div>

            {!useTvPicker && (
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="sr-only" htmlFor="theater-season-select">
                  Season
                </label>
                <select
                  id="theater-season-select"
                  aria-label="Season"
                  value={season}
                  onChange={(e) => {
                    const nextS = Number(e.target.value) || 1;
                    handleEpisodeSelect(nextS, 1);
                  }}
                  className="h-8 rounded-lg border border-white/15 bg-zinc-900 px-2.5 text-xs font-medium text-white outline-none focus:ring-1 focus:ring-primary"
                >
                  {seasonOptions.map((s) => (
                    <option key={s.season} value={s.season}>
                      Season {s.season} ({s.episodes} eps)
                    </option>
                  ))}
                </select>

                <label className="sr-only" htmlFor="theater-episode-select">
                  Episode
                </label>
                <select
                  id="theater-episode-select"
                  aria-label="Episode"
                  value={episode}
                  onChange={(e) => {
                    const nextE = Number(e.target.value) || 1;
                    handleEpisodeSelect(season, nextE);
                  }}
                  className="h-8 rounded-lg border border-white/15 bg-zinc-900 px-2.5 text-xs font-medium text-white outline-none focus:ring-1 focus:ring-primary"
                >
                  {Array.from({ length: Math.min(activeEpisodeCount, 200) }, (_, i) => i + 1).map(
                    (eNum) => (
                      <option key={eNum} value={eNum}>
                        Episode {eNum}
                      </option>
                    ),
                  )}
                </select>

                <button
                  type="button"
                  disabled={!canGoPrevEpisode}
                  onClick={goPrevEpisode}
                  aria-label="Previous episode"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="size-3.5" />
                  <span className="hidden sm:inline">Prev</span>
                </button>
                <button
                  type="button"
                  disabled={!canGoNextEpisode}
                  onClick={goNextEpisode}
                  aria-label="Next episode"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-white transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span className="hidden sm:inline">Next</span>
                  <ChevronRight className="size-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Responsive 16:9 VidSrc Embedded Player Stage */}
        <div className="relative aspect-video w-full bg-black">
          {embedUrl ? (
            <>
              <iframe
                ref={iframeRef}
                key={`${embedUrl}|${reloadNonce}`}
                src={embedUrl}
                title={resolvedTitle}
                data-testid="vidsrc-embed-iframe"
                {...(sandboxAttr ? { sandbox: sandboxAttr } : {})}
                referrerPolicy="origin"
                allowFullScreen
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media; airplay"
                onLoad={() => {
                  if (settings.autoplay) {
                    sendCommand("play");
                  }
                }}
                className="h-full w-full border-0 bg-black"
              />

              {/* Click-Shield Overlay: absorbs clicks over VidSrc so popunder scripts cannot spawn new tabs */}
              {clickShieldActive && (
                <div
                  data-testid="vidsrc-click-shield-overlay"
                  data-ms-ui="click-shield"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleSafePlayToggle(true);
                  }}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void toggleStageFullscreen();
                  }}
                  onAuxClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    recordAdShieldBlock({
                      category: "clickShield",
                      method: "auxclick",
                      target: "Blocked middle-click new tab over VidSrc player",
                      rule: "VidSrc Click-Shield",
                    });
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    recordAdShieldBlock({
                      category: "clickShield",
                      method: "contextmenu",
                      target: "Blocked context-menu trap over VidSrc player",
                      rule: "VidSrc Click-Shield",
                    });
                  }}
                  className={cn(
                    "absolute inset-0 z-10 flex cursor-pointer items-center justify-center transition-colors",
                    status === "idle" ? "bg-black/45 hover:bg-black/35" : "bg-transparent",
                  )}
                >
                  {status === "idle" && (
                    <div className="flex flex-col items-center gap-3 px-4 text-center">
                      <button
                        type="button"
                        aria-label="Play with Click-Shield"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSafePlayToggle(true);
                        }}
                        className="inline-flex h-14 items-center gap-2.5 rounded-full bg-primary px-7 text-sm font-semibold text-white shadow-xl transition hover:scale-[1.02] hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      >
                        <Play className="size-5 fill-current" />
                        <span>Play Ad-Free</span>
                      </button>
                      <p className="text-xs font-medium text-white/85">
                        Click-Shield active · Blocks new-tab ad popups on play
                      </p>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-white/75">
              <AlertTriangle className="size-8 text-primary" />
              <p className="text-sm font-medium text-white">Invalid VidSrc Title ID</p>
              <p className="max-w-sm text-xs text-white/60">
                A valid IMDb ID (tt...) or numeric TMDB ID is required to play on VidSrc.
              </p>
            </div>
          )}
        </div>

        {/* Two-Way postMessage Parent Transport Controls Bar (avoids inner iframe mousedown triggers) */}
        {embedUrl && (
          <div
            data-testid="vidsrc-transport-bar"
            className="border-t border-white/10 bg-black/95 px-4 py-2.5"
          >
            {duration > 0 && (
              <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const nextAction = status === "playing" ? "pause" : "play";
                    sendCommand(nextAction);
                    setStatus(nextAction === "play" ? "playing" : "paused");
                  }}
                  aria-label={status === "playing" ? "Pause" : "Play"}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition hover:bg-primary/90"
                >
                  {status === "playing" ? (
                    <>
                      <Pause className="size-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="size-3.5 fill-current" />
                      <span>Play</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => sendCommand("seek-10")}
                  aria-label="Rewind 10 seconds"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/90 transition hover:bg-white/15"
                >
                  <Rewind className="size-3.5" />
                  <span>-10s</span>
                </button>

                <button
                  type="button"
                  onClick={() => sendCommand("seek+10")}
                  aria-label="Forward 10 seconds"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/90 transition hover:bg-white/15"
                >
                  <span>+10s</span>
                  <FastForward className="size-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    sendCommand("seek0");
                    setCurrentTime(0);
                  }}
                  aria-label="Seek to 0:00"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/90 transition hover:bg-white/15"
                >
                  <RotateCcw className="size-3" />
                  <span>0:00</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !isMuted;
                    sendCommand(nextMuted ? "mute" : "unmute");
                    setIsMuted(nextMuted);
                  }}
                  aria-label={isMuted ? "Unmute" : "Mute"}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/90 transition hover:bg-white/15"
                >
                  {isMuted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                  <span className="hidden sm:inline">{isMuted ? "Unmute" : "Mute"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {adShield.enabled && adShield.categories.clickShield && (
                  <button
                    type="button"
                    data-testid="click-shield-lock-btn"
                    onClick={() => setClicksUnlocked((u) => !u)}
                    title={
                      clicksUnlocked
                        ? "Re-lock Click-Shield to block new-tab ad clicks"
                        : "Temporarily unlock clicks to use VidSrc's inner server or caption menu"
                    }
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition",
                      clicksUnlocked
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25",
                    )}
                  >
                    {clicksUnlocked ? (
                      <>
                        <Unlock className="size-3.5" />
                        <span>Re-lock Shield</span>
                      </>
                    ) : (
                      <>
                        <Lock className="size-3.5" />
                        <span>Click-Shield On</span>
                      </>
                    )}
                  </button>
                )}

                <span
                  data-testid="vidsrc-time-display"
                  className="font-mono text-xs tabular-nums text-white/75"
                >
                  {formatTimecode(currentTime)} / {formatTimecode(duration)}
                </span>

                <select
                  aria-label="Playback speed"
                  value={playbackRate}
                  onChange={(e) => {
                    const nextRate = Number(e.target.value) || 1;
                    setPlaybackRate(nextRate);
                    sendCommand("rate", nextRate);
                  }}
                  className="h-8 rounded-lg border border-white/15 bg-zinc-900 px-2 text-xs font-medium text-white outline-none focus:ring-1 focus:ring-primary"
                >
                  {SPEED_OPTIONS.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}x
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => void toggleStageFullscreen()}
                  aria-label="Toggle fullscreen"
                  title="Fullscreen (F)"
                  className="inline-flex size-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white/90 transition hover:bg-white/15"
                >
                  <Maximize className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
