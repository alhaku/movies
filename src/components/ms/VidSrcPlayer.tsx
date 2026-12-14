import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  FastForward,
  Lock,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Rewind,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { AdBlockerPanel } from "@/components/ms/AdBlockerPanel";
import { SubscriptionRequiredModal } from "@/components/ms/WatchGate";
import type { PreviewBeatAction } from "@/components/ms/VideoPlayer";
import { supabase } from "@/integrations/supabase/client";
import {
  incrementAdShieldBlockedCount,
  recordAdShieldBlock,
  useAdShieldState,
} from "@/lib/ad-shield-store";
import { FREE_PREVIEW_SECONDS } from "@/lib/subscription-rules";
import { installParentNavigationGuard } from "@/lib/site-ad-blocker";
import {
  buildVidSrcEmbedUrl,
  getCompatibleIframeSandbox,
  isApprovedEmbedUrl,
  isRunningInsideSandboxedAncestor,
  normalizeVidSrcOrigin,
  type MediaType,
  type PlayerSettings,
} from "@/lib/vidsrc-player";
import { cn } from "@/lib/utils";

type PlayerStatus = "idle" | "playing" | "paused" | "completed" | "seeked";

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function getNativeFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function fmtDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface VidSrcPlayerProps {
  mediaType: MediaType;
  sourceId: string; // IMDb (tt...) or numeric TMDB ID
  title: string;
  subtitle?: string | undefined;
  poster?: string | undefined;
  backTo?: string | undefined;
  initialSeason?: number | undefined;
  initialEpisode?: number | undefined;
  seasons?: Array<{ season: number; episodes: number }> | undefined;
  seasonsCount?: number | undefined;
  settings: PlayerSettings;
  savedStartAt?: number | undefined;
  /** Server-authorized embed URL from /api/vidsrc/play. When provided, overrides local URL building. */
  authorizedEmbedUrl?: string | null | undefined;
  isResolving?: boolean | undefined;
  resolveError?: string | null | undefined;
  onEpisodeChange?: ((season: number, episode: number) => void) | undefined;
  onProgress?:
    | ((progressSec: number, durationSec: number, season?: number, episode?: number) => void)
    | undefined;
  onBlockedAttempt?: (() => void) | undefined;
  preview?:
    | {
        remaining: number;
        beat: (action: PreviewBeatAction) => Promise<{ remaining: number; unlimited: boolean }>;
      }
    | undefined;
}

/**
 * Dedicated in-app VidSrc player for MovieStream's VidSrc tab.
 *
 * - Plays strictly inside MovieStream with zero source switching and zero external "Open Player" links.
 * - Installs a parent-window popup & external-navigation guard while active.
 * - Controls playback via postMessage from an external MovieStream transport bar so clicks stay outside the iframe.
 * - Preserves MovieStream's server-verified free preview countdown and paywall enforcement.
 */
export const VidSrcPlayer: React.FC<VidSrcPlayerProps> = ({
  mediaType,
  sourceId,
  title,
  subtitle,
  poster,
  backTo = "/vidsrc",
  initialSeason = 1,
  initialEpisode = 1,
  seasons,
  seasonsCount,
  settings,
  savedStartAt,
  authorizedEmbedUrl,
  isResolving = false,
  resolveError = null,
  onEpisodeChange,
  onProgress,
  onBlockedAttempt,
  preview,
}) => {
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const verifiedOriginRef = useRef<string | null>(null);
  const statusRef = useRef<PlayerStatus>("idle");
  const loadTimerRef = useRef<number | undefined>(undefined);
  const accessTokenRef = useRef<string | null>(null);
  const lastProgressFlushRef = useRef<number>(0);

  const [season, setSeason] = useState(initialSeason);
  const [episode, setEpisode] = useState(initialEpisode);
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const [iframeKey, setIframeKey] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(true);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [iframeError, setIframeError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showShieldPanel, setShowShieldPanel] = useState(false);
  const [clicksUnlocked, setClicksUnlocked] = useState(false);
  const [unlockSecondsLeft, setUnlockSecondsLeft] = useState(0);
  const [previewLeft, setPreviewLeft] = useState<number | null>(
    preview ? Math.max(0, Math.min(FREE_PREVIEW_SECONDS, preview.remaining)) : null,
  );
  const [locked, setLocked] = useState(preview ? preview.remaining <= 0 : false);
  const [sandboxedHost, setSandboxedHost] = useState(false);

  const adShield = useAdShieldState();

  useEffect(() => {
    setSandboxedHost(isRunningInsideSandboxedAncestor());
  }, []);

  // Sync internal season/episode when route params change externally
  useEffect(() => {
    setSeason(initialSeason);
  }, [initialSeason]);

  useEffect(() => {
    setEpisode(initialEpisode);
  }, [initialEpisode]);

  const allowedOrigin = useMemo(
    () => normalizeVidSrcOrigin(settings.domain),
    [settings.domain],
  );

  // Prefer the backend-authorized embed URL when supplied; fall back to strictly validated builder only in standalone mode
  const embedUrl = useMemo(() => {
    if (authorizedEmbedUrl !== undefined) {
      return authorizedEmbedUrl && isApprovedEmbedUrl(authorizedEmbedUrl)
        ? authorizedEmbedUrl
        : "";
    }
    const candidate = buildVidSrcEmbedUrl({
      domain: allowedOrigin,
      mediaType,
      id: sourceId,
      season: mediaType === "tv" ? season : undefined,
      episode: mediaType === "tv" ? episode : undefined,
      startAt: savedStartAt,
      settings,
    });
    return isApprovedEmbedUrl(candidate) ? candidate : "";
  }, [
    authorizedEmbedUrl,
    allowedOrigin,
    mediaType,
    sourceId,
    season,
    episode,
    savedStartAt,
    settings,
  ]);

  const sandboxValue = useMemo(
    () => getCompatibleIframeSandbox(allowedOrigin),
    [allowedOrigin],
  );

  const changeEpisode = useCallback(
    (nextSeason: number, nextEpisode: number) => {
      setSeason(nextSeason);
      setEpisode(nextEpisode);
      setStatus("idle");
      onEpisodeChange?.(nextSeason, nextEpisode);
    },
    [onEpisodeChange],
  );

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    verifiedOriginRef.current = null;
    setIframeError(null);
    setIframeLoaded(false);
    setStatus("idle");
    setIframeLoading(Boolean(embedUrl) && !isResolving);
    setIframeKey((k) => k + 1);
  }, [embedUrl, isResolving]);

  // Send playback commands to VidSrc without requiring clicks inside the iframe
  const sendCommand = useCallback(
    (action: string, value?: number) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || !embedUrl) return;
      let targetOrigin = verifiedOriginRef.current;
      if (!targetOrigin) {
        try {
          targetOrigin = new URL(embedUrl).origin;
        } catch {
          targetOrigin = allowedOrigin;
        }
      }
      const message = {
        player: true,
        action,
        ...(typeof value === "number" ? { value } : {}),
      };
      try {
        win.postMessage(message, targetOrigin);
      } catch {
        // Ignore postMessage errors if iframe origin is not yet ready
      }
    },
    [allowedOrigin, embedUrl],
  );

  const lockPreview = useCallback(() => {
    sendCommand("pause");
    setLocked(true);
    setPreviewLeft(0);
    setPseudoFullscreen(false);
    if (getNativeFullscreenElement()) {
      const doc = document as FullscreenDocument;
      void Promise.resolve(doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.()).catch(() => {});
    }
  }, [sendCommand]);

  // Auto re-lock Click-Shield 20s after direct player clicks are unlocked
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

  // Guard parent window against popups & external _top redirects while player is active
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
        onBlockedAttempt?.();
      },
    );
  }, [adShield.enabled, onBlockedAttempt]);

  // Listen for VidSrc PLAYER_EVENT messages strictly from our iframe's contentWindow & expected origin
  useEffect(() => {
    if (!embedUrl || locked) return;
    let expectedOrigin: string;
    try {
      expectedOrigin = new URL(embedUrl).origin;
    } catch {
      expectedOrigin = allowedOrigin;
    }

    const onMessage = (event: MessageEvent) => {
      const frameWin = iframeRef.current?.contentWindow;
      if (frameWin && event.source !== frameWin) return;
      if (event.origin !== expectedOrigin) return;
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
      const playerStatus: PlayerStatus | null =
        rawStatus === "playing" ||
        rawStatus === "paused" ||
        rawStatus === "completed" ||
        rawStatus === "seeked"
          ? rawStatus
          : null;
      const playerProgress =
        typeof msg.data.player_progress === "number" && Number.isFinite(msg.data.player_progress)
          ? Math.max(0, msg.data.player_progress)
          : 0;
      const playerDuration =
        typeof msg.data.player_duration === "number" && Number.isFinite(msg.data.player_duration)
          ? Math.max(0, msg.data.player_duration)
          : 0;

      if (playerStatus) setStatus(playerStatus);

      if (playerStatus) {
        const now = Date.now();
        const isTerminal =
          playerStatus === "paused" || playerStatus === "seeked" || playerStatus === "completed";
        if (isTerminal || now - lastProgressFlushRef.current >= 4_000) {
          lastProgressFlushRef.current = now;
          onProgress?.(
            playerStatus === "completed" ? 0 : playerProgress,
            playerDuration,
            mediaType === "tv" ? season : undefined,
            mediaType === "tv" ? episode : undefined,
          );
        }
      }

      // Auto-advance to next TV episode when current finishes
      if (playerStatus === "completed" && mediaType === "tv" && settings.autonext) {
        const curS = Number(msg.data.player_info?.season ?? season) || season;
        const curE = Number(msg.data.player_info?.episode ?? episode) || episode;
        const seasonInfo = seasons?.find((item) => item.season === curS);
        if (seasonInfo && curE >= seasonInfo.episodes) {
          const nextSeason = seasons?.find((item) => item.season === curS + 1);
          if (nextSeason) {
            changeEpisode(nextSeason.season, 1);
          }
        } else {
          changeEpisode(curS, Math.min(curE + 1, 500));
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    allowedOrigin,
    changeEpisode,
    embedUrl,
    episode,
    locked,
    mediaType,
    onProgress,
    season,
    seasons,
    settings.autonext,
  ]);

  // Monitor online/offline state
  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setOffline(!navigator.onLine);
    }
    const onOffline = () => setOffline(true);
    const onOnline = () => setOffline(false);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // Track native fullscreen changes across desktop & WebKit browsers
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(getNativeFullscreenElement());
      setIsFullscreen(active);
      if (!active) setPseudoFullscreen(false);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
    };
  }, []);

  // Auto-dismiss loading overlay after 3s so cross-origin sub-resources never trap the user
  useEffect(() => {
    if (!embedUrl || locked || isResolving || !iframeLoading) return;
    window.clearTimeout(loadTimerRef.current);
    loadTimerRef.current = window.setTimeout(() => {
      setIframeLoading(false);
    }, 3_000);
    return () => window.clearTimeout(loadTimerRef.current);
  }, [embedUrl, iframeKey, iframeLoading, isResolving, locked]);

  // Cache Supabase access token for keepalive preview pause flush
  useEffect(() => {
    if (!preview) return;
    let active = true;
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) accessTokenRef.current = data.session?.access_token ?? null;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [preview]);

  // Server-enforced free-preview timer & heartbeat
  const shouldCountPreview = Boolean(preview && !locked && iframeLoaded);

  useEffect(() => {
    if (!preview || !shouldCountPreview || locked) return;
    let active = true;

    const sendBeat = (action: PreviewBeatAction) => {
      void preview
        .beat(action)
        .then((res) => {
          if (!active) return;
          if (res.unlimited) {
            setPreviewLeft(null);
            return;
          }
          setPreviewLeft(res.remaining);
          if (res.remaining <= 0) {
            lockPreview();
          }
        })
        .catch(() => {});
    };

    sendBeat("start");
    const beatTimer = window.setInterval(() => sendBeat("tick"), 5_000);
    const countdownTimer = window.setInterval(() => {
      setPreviewLeft((prev) => {
        if (prev === null) return null;
        const nextVal = Math.max(0, prev - 1);
        if (nextVal <= 0) {
          lockPreview();
        }
        return nextVal;
      });
    }, 1_000);

    const flushPauseKeepalive = () => {
      const token = accessTokenRef.current;
      if (!token) return;
      try {
        void fetch("/api/mobile/preview-heartbeat", {
          method: "POST",
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: "pause" }),
        });
      } catch {
        // Ignore unload network errors
      }
    };

    window.addEventListener("pagehide", flushPauseKeepalive);
    return () => {
      active = false;
      window.clearInterval(beatTimer);
      window.clearInterval(countdownTimer);
      window.removeEventListener("pagehide", flushPauseKeepalive);
      sendBeat("pause");
    };
  }, [lockPreview, locked, preview, shouldCountPreview]);

  const toggleFullscreen = useCallback(async () => {
    const el = wrapRef.current as FullscreenElement | null;
    const doc = document as FullscreenDocument;
    try {
      if (getNativeFullscreenElement()) {
        await (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
        setPseudoFullscreen(false);
        return;
      }
      if (el && (el.requestFullscreen || el.webkitRequestFullscreen)) {
        await (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.());
        return;
      }
    } catch {
      // Fallback to viewport fullscreen on restricted mobile browsers
    }
    setPseudoFullscreen((prev) => !prev);
  }, []);

  const handleBack = useCallback(() => {
    if (getNativeFullscreenElement()) {
      const doc = document as FullscreenDocument;
      void Promise.resolve(doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.()).catch(() => {});
    }
    void router.navigate({ to: backTo });
  }, [backTo, router]);

  const handleRetry = useCallback(() => {
    if (!embedUrl) return;
    setIframeError(null);
    setIframeLoaded(false);
    setIframeLoading(true);
    setIframeKey((k) => k + 1);
  }, [embedUrl]);

  const maxSeasons = Math.max(seasons?.length ?? seasonsCount ?? 5, season, 1);
  const currentSeasonMeta = seasons?.find((item) => item.season === season);
  const maxEpisodes = Math.max(currentSeasonMeta?.episodes ?? 30, episode, 1);

  const effectiveError =
    resolveError ||
    iframeError ||
    (!isResolving && !embedUrl
      ? "Unable to load this VidSrc title right now. Please tap Retry or choose another title."
      : null);

  const effectiveFullscreen = isFullscreen || pseudoFullscreen;

  return (
    <div
      ref={wrapRef}
      data-testid="vidsrc-player-shell"
      data-fullscreen={effectiveFullscreen ? "true" : "false"}
      className={cn(
        "fixed inset-0 z-40 flex h-[100dvh] w-full flex-col overflow-hidden bg-black text-white select-none",
        pseudoFullscreen && "z-50",
      )}
    >
      {/* Top MovieStream Header Bar (no source selector, no external links) */}
      <div className="z-20 flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black/95 px-3 py-2.5 sm:px-5 sm:py-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={handleBack}
            aria-label="Back to VidSrc"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20 sm:size-10"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0">
            <p className="truncate font-display text-base tracking-wide text-white sm:text-xl">
              {title}
            </p>
            {subtitle && <p className="truncate text-xs text-white/70">{subtitle}</p>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setShowShieldPanel((v) => !v)}
            data-testid="ad-shield-toggle-btn"
            title="Configure built-in AdBlock Shield"
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap transition-colors",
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
            <span className="hidden sm:inline">AdBlock Shield</span>
            {adShield.blockedCount > 0 && (
              <span
                data-testid="vidsrc-blocked-badge"
                className="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] tabular-nums"
              >
                {adShield.blockedCount}
              </span>
            )}
          </button>

          {previewLeft !== null && !locked && (
            <div
              className="hidden items-center gap-1.5 rounded-md border border-primary/40 bg-black/80 px-2.5 py-1.5 text-xs font-medium text-white sm:flex"
              data-testid="vidsrc-preview-countdown"
            >
              <span className="size-2 rounded-full bg-primary" />
              <span>Free preview {fmtDuration(previewLeft)}</span>
            </div>
          )}

          {mediaType === "tv" && (
            <div className="flex items-center gap-1 rounded-lg border border-white/15 bg-zinc-950/90 px-1.5 py-1 text-xs text-white">
              <label className="sr-only" htmlFor="vs-season-select">
                Season
              </label>
              <select
                id="vs-season-select"
                aria-label="Season"
                value={season}
                onChange={(e) => {
                  const nextSeason = Number(e.target.value) || 1;
                  changeEpisode(nextSeason, 1);
                }}
                className="h-7 rounded bg-zinc-900 px-1.5 text-xs font-medium text-white outline-none focus:ring-1 focus:ring-primary"
              >
                {Array.from({ length: Math.min(maxSeasons, 30) }, (_, i) => i + 1).map((sNum) => (
                  <option key={sNum} value={sNum}>
                    S{sNum}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="vs-episode-select">
                Episode
              </label>
              <select
                id="vs-episode-select"
                aria-label="Episode"
                value={episode}
                onChange={(e) => {
                  const nextEpisode = Number(e.target.value) || 1;
                  changeEpisode(season, nextEpisode);
                }}
                className="h-7 rounded bg-zinc-900 px-1.5 text-xs font-medium text-white outline-none focus:ring-1 focus:ring-primary"
              >
                {Array.from({ length: Math.min(maxEpisodes, 50) }, (_, i) => i + 1).map((eNum) => (
                  <option key={eNum} value={eNum}>
                    E{eNum}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => changeEpisode(season, Math.min(episode + 1, 500))}
                title={`Next: S${season} E${episode + 1}`}
                aria-label="Next episode"
                className="inline-flex h-7 items-center gap-0.5 rounded bg-primary/90 px-2 text-xs font-semibold text-white transition hover:bg-primary"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={effectiveFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            data-testid="vidsrc-fullscreen-btn"
            className="inline-flex size-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          >
            {effectiveFullscreen ? (
              <Minimize className="size-4" />
            ) : (
              <Maximize className="size-4" />
            )}
          </button>
        </div>
      </div>

      {/* Built-in Standard AdBlock Shield Control Panel */}
      {showShieldPanel && (
        <div className="z-30 max-h-[60vh] overflow-y-auto">
          <AdBlockerPanel onClose={() => setShowShieldPanel(false)} />
        </div>
      )}

      {/* Direct-Clicks Unlocked Auto-Relock Warning Strip */}
      {clicksUnlocked && adShield.enabled && adShield.categories.clickShield && (
        <div
          data-testid="click-shield-unlocked-banner"
          className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-950/65 px-4 py-1.5 text-xs text-amber-100"
        >
          <span className="flex items-center gap-2">
            <Unlock className="size-3.5 shrink-0 text-amber-400" />
            Direct player clicks unlocked — auto re-locks in{" "}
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

      {/* Sandboxed Preview Host Warning Banner */}
      {sandboxedHost && (
        <div
          role="alert"
          data-testid="vidsrc-sandboxed-host-banner"
          className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-950/75 px-4 py-2 text-xs text-amber-100"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-amber-400" />
            This preview pane wraps the app in an outer sandboxed iframe, which VidSrc blocks. Open
            MovieStream directly in a full browser tab to play.
          </span>
          <a
            href={typeof window !== "undefined" ? window.location.href : "/vidsrc"}
            target="_blank"
            rel="noopener noreferrer"
            data-ms-allow-new-tab="true"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-white transition hover:bg-primary/90"
          >
            <ExternalLink className="size-3.5" />
            Open in Full Tab
          </a>
        </div>
      )}

      {/* Main In-App VidSrc Iframe Stage */}
      <div className="relative flex-1 bg-black">
        {embedUrl && !locked && !resolveError ? (
          <>
            <iframe
              ref={iframeRef}
              key={`${embedUrl}-${iframeKey}`}
              src={embedUrl}
              title={title}
              data-testid="vidsrc-embed-iframe"
              {...(sandboxValue ? { sandbox: sandboxValue } : {})}
              referrerPolicy="origin"
              allowFullScreen
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media; airplay"
              onLoad={() => {
                setIframeLoaded(true);
                setIframeLoading(false);
                if (settings.autoplay) {
                  sendCommand("play");
                }
              }}
              onError={() => {
                setIframeLoading(false);
                setIframeError("Could not load the VidSrc player. Please tap Retry.");
              }}
              className="h-full w-full border-0 bg-black"
            />

            {/* Click-Shield Overlay: prevents clicks over VidSrc from opening new ad tabs */}
            {adShield.enabled && adShield.categories.clickShield && !clicksUnlocked && (
              <div
                data-testid="vidsrc-click-shield-overlay"
                data-ms-ui="click-shield"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const nextAction = statusRef.current === "playing" ? "pause" : "play";
                  sendCommand(nextAction);
                  setStatus(nextAction === "play" ? "playing" : "paused");
                  recordAdShieldBlock({
                    category: "clickShield",
                    method: "click-shield",
                    target: "Protected video click (kept inside MovieStream)",
                    rule: "VidSrc Click-Shield",
                  });
                }}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void toggleFullscreen();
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
                  status === "idle" && !iframeLoading
                    ? "bg-black/45 hover:bg-black/35"
                    : "bg-transparent",
                )}
              >
                {status === "idle" && !iframeLoading && (
                  <div className="flex flex-col items-center gap-3 px-4 text-center">
                    <button
                      type="button"
                      aria-label="Play with Click-Shield"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        sendCommand("play");
                        setStatus("playing");
                        recordAdShieldBlock({
                          category: "clickShield",
                          method: "click-shield",
                          target: "Protected play click (kept inside MovieStream)",
                          rule: "VidSrc Click-Shield",
                        });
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
          <div className="h-full w-full bg-black" />
        )}

        {/* Loading Overlay */}
        {(isResolving || iframeLoading) && !effectiveError && !locked && (
          <div
            data-testid="vidsrc-loading-overlay"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/90 px-6 text-center"
          >
            {poster && (
              <img
                src={poster}
                alt=""
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"
              />
            )}
            <div className="relative z-10 flex flex-col items-center gap-3">
              <div className="size-11 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
              <p className="text-sm font-medium text-white/90">
                {isResolving ? "Preparing VidSrc player…" : "Loading VidSrc stream…"}
              </p>
            </div>
          </div>
        )}

        {/* Error / Offline Overlay (stays strictly inside MovieStream) */}
        {(effectiveError || offline) && !locked && (
          <div
            data-testid="vidsrc-error-overlay"
            className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/92 px-6 text-center backdrop-blur-sm"
          >
            <div className="max-w-md space-y-4 rounded-2xl border border-white/10 bg-zinc-950/95 p-6 shadow-2xl">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
                {offline ? <WifiOff className="size-6" /> : <AlertTriangle className="size-6" />}
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-2xl text-white">
                  {offline ? "Connection lost" : "Stream unavailable"}
                </h2>
                <p className="text-sm text-white/75">
                  {offline
                    ? "Your device appears to be offline. Reconnect and tap Retry."
                    : effectiveError}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                {embedUrl && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white transition hover:bg-primary/90"
                  >
                    <RefreshCw className="size-4" />
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleBack}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 text-sm font-medium text-white transition hover:bg-white/10"
                >
                  Back to VidSrc
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Safe postMessage Transport Bar (controls playback without touching iframe ad traps) */}
      {embedUrl && !locked && !effectiveError && (
        <div
          data-testid="vidsrc-transport-bar"
          className="z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/95 px-3 py-2 sm:px-5"
        >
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

          <div className="flex items-center gap-2">
            {adShield.enabled && adShield.categories.clickShield && (
              <button
                type="button"
                data-testid="click-shield-lock-btn"
                onClick={() => setClicksUnlocked((u) => !u)}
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
          </div>
        </div>
      )}

      {/* Server-enforced free-preview gate modal */}
      {locked && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <SubscriptionRequiredModal title={title} backTo={backTo} />
        </div>
      )}
    </div>
  );
};
