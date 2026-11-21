import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import type Hls from "hls.js";
import { Link, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft, Captions, Maximize, Minimize, Pause, Play, RefreshCw, Settings, SkipForward, Volume2, VolumeX, RotateCcw, RotateCw,
} from "lucide-react";
import { toast } from "sonner";
import { Slider } from "@/components/ui/slider";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SubscriptionRequiredModal } from "@/components/ms/WatchGate";
import { DownloadButton } from "@/components/ms/Premium";
import { supabase } from "@/integrations/supabase/client";
import { FREE_PREVIEW_SECONDS } from "@/lib/subscription-rules";
import { cn } from "@/lib/utils";

type Level = { index: number; height: number };

export type PreviewBeatAction = "start" | "tick" | "pause";

function isConstrainedConnection(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (!conn) return false;
  return Boolean(conn.saveData || conn.effectiveType === "2g" || conn.effectiveType === "slow-2g" || conn.effectiveType === "3g");
}

function fmt(t: number) {
  if (!Number.isFinite(t)) return "0:00";
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoPlayer({
  src, title, subtitle, poster, startAt = 0, subtitleUrl, subtitleLabel, onProgress, next, preview, backTo = "/", downloadTarget,
}: {
  /** Free-preview mode: seconds left, and a server heartbeat that returns the authoritative remaining time. */
  preview?: {
    remaining: number;
    beat: (action: PreviewBeatAction) => Promise<{ remaining: number; unlimited: boolean }>;
  } | undefined;
  src: string;
  title: string;
  subtitle?: string | undefined;
  poster?: string | undefined;
  startAt?: number | undefined;
  subtitleUrl?: string | null;
  subtitleLabel?: string | null;
  onProgress?: (position: number, duration: number) => void;
  next?: { label: string; episodeId: string } | undefined;
  backTo?: string | undefined;
  downloadTarget?: { movieId: string } | { episodeId: string } | undefined;
}) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const backFallbackTimer = useRef<number | undefined>(undefined);
  const retryTimer = useRef<number | undefined>(undefined);
  const lastSave = useRef(0);
  const lastSeekHintAt = useRef(0);
  const lastKnownTimeRef = useRef(0);
  const mp4RetryCountRef = useRef(0);
  const accessTokenRef = useRef<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState("1");
  const [levels, setLevels] = useState<Level[]>([]);
  const [quality, setQuality] = useState("-1");
  const [subs, setSubs] = useState<{ id: string; label: string }[]>([]);
  const [sub, setSub] = useState("off");
  const [full, setFull] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [previewLeft, setPreviewLeft] = useState<number | null>(preview ? Math.max(0, preview.remaining) : null);

  const isFreePreview = previewLeft !== null;
  const locked = previewLeft !== null && previewLeft <= 0;
  const actuallyPlaying = playing && !loading && !ended && !locked;

  // Track the furthest position naturally reached so free users cannot seek forward past unwatched content
  const clampedStartAt = isFreePreview
    ? Math.max(0, Math.min(startAt, Math.max(0, FREE_PREVIEW_SECONDS - (preview?.remaining ?? FREE_PREVIEW_SECONDS))))
    : startAt;
  const maxWatchedRef = useRef(clampedStartAt);

  const beatRef = useRef(preview?.beat);
  beatRef.current = preview?.beat;
  const isActuallyPlayingRef = useRef(false);
  isActuallyPlayingRef.current = actuallyPlaying;
  const isFreePreviewRef = useRef(isFreePreview);
  isFreePreviewRef.current = isFreePreview;

  // Keep Supabase access token available synchronously for keepalive pagehide/unload flushes
  useEffect(() => {
    if (!isFreePreview) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) accessTokenRef.current = data.session?.access_token ?? null;
    });
    const { data: subListener } = supabase.auth.onAuthStateChange((_ev, session) => {
      accessTokenRef.current = session?.access_token ?? null;
    });
    return () => {
      active = false;
      subListener.subscription.unsubscribe();
    };
  }, [isFreePreview]);

  const applyServerBeat = useCallback((res: { remaining: number; unlimited: boolean }) => {
    if (res.unlimited) {
      setPreviewLeft(null);
      return;
    }
    const serverRemaining = Math.max(0, Math.floor(res.remaining));
    setPreviewLeft((prev) => {
      if (prev === null) return null;
      if (serverRemaining <= 0) return 0;
      return Math.min(prev, serverRemaining);
    });
  }, []);

  // Free preview: countdown starts ONLY when actual video playback begins (not while buffering),
  // ticks locally each second, and syncs with the server every 5 seconds.
  useEffect(() => {
    if (!isFreePreview || !actuallyPlaying) return;
    beatRef.current?.("start").then(applyServerBeat).catch(() => {});

    const tick = window.setInterval(() => {
      setPreviewLeft((l) => (l === null ? null : Math.max(0, l - 1)));
    }, 1000);

    const sync = window.setInterval(() => {
      beatRef.current?.("tick").then(applyServerBeat).catch(() => {});
    }, 5000);

    return () => {
      window.clearInterval(tick);
      window.clearInterval(sync);
      beatRef.current?.("pause").then(applyServerBeat).catch(() => {});
    };
  }, [actuallyPlaying, isFreePreview, applyServerBeat]);

  // Persist elapsed preview seconds immediately if the user refreshes, switches tabs, or closes the browser
  useEffect(() => {
    if (!isFreePreview) return;
    const flushKeepalive = () => {
      if (!isFreePreviewRef.current || !isActuallyPlayingRef.current) return;
      const token = accessTokenRef.current;
      if (!token) return;
      void fetch("/api/preview/beat", {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "pause" }),
      }).catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushKeepalive();
    };

    window.addEventListener("pagehide", flushKeepalive);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flushKeepalive);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isFreePreview]);

  // Immediately pause, exit fullscreen, and detach media once the 2-minute free limit is reached
  useEffect(() => {
    if (!locked) return;
    const v = video.current;
    if (v) {
      v.pause();
      v.removeAttribute("src");
      v.load();
    }
    if (hlsRef.current) {
      hlsRef.current.stopLoad();
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setPlaying(false);
    setLoading(false);
    setRetrying(false);
    setShowUi(true);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [locked]);

  // Load source with lazy hls.js import, adaptive buffering, and automatic recoverable error retry
  useEffect(() => {
    if (locked) return;
    const v = video.current;
    if (!v) return;

    let cancelled = false;
    window.clearTimeout(retryTimer.current);
    setError(null);
    setRetrying(false);
    setLoading(true);
    mp4RetryCountRef.current = 0;

    const resumeTarget = lastKnownTimeRef.current > 5 ? lastKnownTimeRef.current : clampedStartAt;
    maxWatchedRef.current = Math.max(maxWatchedRef.current, clampedStartAt);

    const isHls = /\.m3u8($|\?)/i.test(src);
    const nativeHlsSupported = isHls && Boolean(v.canPlayType("application/vnd.apple.mpegurl"));

    const seek = () => {
      if (resumeTarget > 5 && (!isFreePreviewRef.current || resumeTarget <= maxWatchedRef.current + 1)) {
        try {
          v.currentTime = resumeTarget;
        } catch {
          // Ignore seek errors before media is seekable
        }
      }
    };

    if (isHls && !nativeHlsSupported) {
      let localHls: Hls | null = null;
      let networkRetries = 0;
      let mediaRetries = 0;

      void import("hls.js")
        .then(({ default: HlsLib }) => {
          if (cancelled || !video.current) return;
          if (!HlsLib.isSupported()) {
            v.src = src;
            v.addEventListener("loadedmetadata", seek, { once: true });
            v.play().catch(() => {});
            return;
          }

          const constrained = isConstrainedConnection();
          const hls = new HlsLib({
            enableWorker: true,
            lowLatencyMode: false,
            capLevelToPlayerSize: true,
            startFragPrefetch: true,
            maxBufferLength: constrained ? 15 : 30,
            maxMaxBufferLength: constrained ? 30 : 60,
            backBufferLength: 20,
            manifestLoadingMaxRetry: 3,
            levelLoadingMaxRetry: 4,
            fragLoadingMaxRetry: 4,
          });
          localHls = hls;
          hlsRef.current = hls;
          hls.loadSource(src);
          hls.attachMedia(v);

          hls.on(HlsLib.Events.MANIFEST_PARSED, (_e, d) => {
            const lv = d.levels
              .map((l, i) => ({ index: i, height: l.height }))
              .filter((l) => l.height > 0)
              .sort((a, b) => b.height - a.height);
            const seen = new Set<number>();
            setLevels(lv.filter((l) => (seen.has(l.height) ? false : (seen.add(l.height), true))));
            seek();
            v.play().catch(() => {});
          });

          hls.on(HlsLib.Events.SUBTITLE_TRACKS_UPDATED, (_e, d) => {
            setSubs((prev) => [
              ...prev.filter((s) => s.id.startsWith("vtt")),
              ...d.subtitleTracks.map((t, i) => ({ id: `hls-${i}`, label: t.name || t.lang || `Track ${i + 1}` })),
            ]);
          });

          hls.on(HlsLib.Events.ERROR, (_e, d) => {
            if (!d.fatal) return;
            if (d.type === HlsLib.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
              networkRetries++;
              setRetrying(true);
              setLoading(true);
              retryTimer.current = window.setTimeout(() => {
                if (!cancelled) hls.startLoad();
              }, 800 * networkRetries);
              return;
            }
            if (d.type === HlsLib.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
              mediaRetries++;
              setRetrying(true);
              setLoading(true);
              hls.recoverMediaError();
              return;
            }
            setRetrying(false);
            setLoading(false);
            setError("Playback was interrupted. Check your connection and try again.");
          });
        })
        .catch(() => {
          if (!cancelled) {
            setLoading(false);
            setError("This video couldn't be loaded. Please try again.");
          }
        });

      return () => {
        cancelled = true;
        window.clearTimeout(retryTimer.current);
        if (localHls) localHls.destroy();
        if (hlsRef.current === localHls) hlsRef.current = null;
      };
    }

    // Native MP4 (HTTP Range streaming) or Safari native HLS — zero hls.js download!
    v.src = src;
    v.addEventListener("loadedmetadata", seek, { once: true });
    v.play().catch(() => {});
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer.current);
      v.removeEventListener("loadedmetadata", seek);
      v.removeAttribute("src");
      v.load();
    };
  }, [src, clampedStartAt, locked, reloadNonce]);

  useEffect(() => {
    if (subtitleUrl) setSubs((prev) => [{ id: "vtt-0", label: subtitleLabel || "Subtitles" }, ...prev.filter((s) => s.id !== "vtt-0")]);
  }, [subtitleUrl, subtitleLabel]);

  // Apply subtitle selection
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    for (const t of Array.from(v.textTracks)) if (t.kind !== "metadata") t.mode = sub === "vtt-0" && t.label === (subtitleLabel || "Subtitles") ? "showing" : "disabled";
    if (hlsRef.current) {
      hlsRef.current.subtitleTrack = sub.startsWith("hls-") ? Number(sub.slice(4)) : -1;
      hlsRef.current.subtitleDisplay = sub.startsWith("hls-");
    }
  }, [sub, subtitleLabel]);

  useEffect(() => { if (hlsRef.current) hlsRef.current.currentLevel = Number(quality); }, [quality]);
  // Prevent free-preview speed-running (>1x playback rate)
  useEffect(() => {
    if (video.current) {
      video.current.playbackRate = isFreePreview ? Math.min(1, Number(rate)) : Number(rate);
    }
  }, [rate, isFreePreview]);
  useEffect(() => { if (video.current) { video.current.volume = volume; video.current.muted = muted; } }, [volume, muted]);

  const save = useCallback((force = false) => {
    const v = video.current;
    if (!v || !onProgress || !Number.isFinite(v.duration)) return;
    const now = Date.now();
    if (!force && now - lastSave.current < 10000) return;
    lastSave.current = now;
    onProgress(Math.floor(v.currentTime), Math.floor(v.duration));
  }, [onProgress]);

  useEffect(() => () => {
    window.clearTimeout(backFallbackTimer.current);
    window.clearTimeout(retryTimer.current);
    window.clearTimeout(hideTimer.current);
    save(true);
  }, [save]);

  const notifySeekBlocked = useCallback(() => {
    const now = Date.now();
    if (now - lastSeekHintAt.current < 3500) return;
    lastSeekHintAt.current = now;
    toast.info("Subscribe to seek ahead and unlock full playback.");
  }, []);

  const seekTo = useCallback((targetSeconds: number) => {
    const v = video.current;
    if (!v || locked) return;
    const maxDuration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration || 0;
    let nextTime = Math.max(0, Math.min(maxDuration, targetSeconds));
    if (isFreePreview) {
      const ceiling = Math.min(FREE_PREVIEW_SECONDS, maxWatchedRef.current);
      if (nextTime > ceiling + 0.5) {
        nextTime = ceiling;
        notifySeekBlocked();
      }
    }
    v.currentTime = nextTime;
    lastKnownTimeRef.current = nextTime;
    setTime(nextTime);
  }, [duration, isFreePreview, locked, notifySeekBlocked]);

  const handleRetryPlayback = useCallback(() => {
    setError(null);
    setRetrying(false);
    setLoading(true);
    setReloadNonce((n) => n + 1);
  }, []);

  const handleBack = useCallback(async (e?: MouseEvent<HTMLButtonElement>) => {
    e?.stopPropagation();
    save(true);
    video.current?.pause();
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    const beforePath = window.location.pathname + window.location.search;
    if (router.history.canGoBack()) {
      router.history.back();
      window.clearTimeout(backFallbackTimer.current);
      backFallbackTimer.current = window.setTimeout(() => {
        const currentPath = window.location.pathname + window.location.search;
        if (currentPath === beforePath) {
          void router.navigate({ to: backTo, replace: true });
        }
      }, 150);
    } else {
      void router.navigate({ to: backTo, replace: true });
    }
  }, [backTo, router, save]);

  const poke = useCallback(() => {
    setShowUi(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { if (!video.current?.paused) setShowUi(false); }, 3000);
  }, []);

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v || locked) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, [locked]);

  const skip = useCallback((s: number) => {
    const v = video.current;
    if (!v || locked) return;
    seekTo(v.currentTime + s);
  }, [locked, seekTo]);

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void wrap.current?.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // Properly memoized keyboard listener (fixes re-binding on every timeupdate render)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (locked) return;
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowRight") skip(10);
      else if (e.key === "ArrowLeft") skip(-10);
      else if (e.key === "f") toggleFull();
      else if (e.key === "m") setMuted((m) => !m);
      poke();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [locked, toggle, skip, toggleFull, poke]);

  return (
    <div
      ref={wrap}
      onMouseMove={poke}
      onTouchStart={poke}
      className={cn("relative h-[100dvh] w-full max-w-full overflow-hidden bg-background select-none", !showUi && !locked && "cursor-none")}
    >
      <video
        ref={video}
        poster={poster}
        preload="metadata"
        playsInline
        crossOrigin={subtitleUrl ? "anonymous" : undefined}
        className="size-full object-contain"
        onClick={toggle}
        onDoubleClick={toggleFull}
        onPlay={(e) => {
          if (locked) {
            e.currentTarget.pause();
            return;
          }
          setPlaying(true);
          setEnded(false);
          setRetrying(false);
          poke();
        }}
        onPause={() => { setPlaying(false); setShowUi(true); save(true); }}
        onWaiting={() => setLoading(true)}
        onPlaying={() => { setLoading(false); setRetrying(false); }}
        onCanPlay={() => { setLoading(false); setRetrying(false); }}
        onEnded={() => { setEnded(true); save(true); }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onError={() => {
          if (locked || hlsRef.current) return;
          if (mp4RetryCountRef.current < 2) {
            mp4RetryCountRef.current++;
            setRetrying(true);
            setLoading(true);
            window.clearTimeout(retryTimer.current);
            retryTimer.current = window.setTimeout(() => {
              setReloadNonce((n) => n + 1);
            }, 900 * mp4RetryCountRef.current);
            return;
          }
          setLoading(false);
          setRetrying(false);
          setError("This video couldn't be loaded right now. Check your connection and retry.");
        }}
        onSeeking={(e) => {
          if (!isFreePreview) return;
          const v = e.currentTarget;
          const ceiling = Math.min(FREE_PREVIEW_SECONDS, maxWatchedRef.current);
          if (v.currentTime > ceiling + 0.75) {
            v.currentTime = ceiling;
            setTime(ceiling);
            notifySeekBlocked();
          }
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (isFreePreview) {
            const ceiling = Math.min(FREE_PREVIEW_SECONDS, maxWatchedRef.current + 2.5);
            if (v.currentTime > ceiling) {
              v.currentTime = Math.min(FREE_PREVIEW_SECONDS, maxWatchedRef.current);
              notifySeekBlocked();
              return;
            }
            if (v.currentTime > maxWatchedRef.current && v.currentTime <= FREE_PREVIEW_SECONDS) {
              maxWatchedRef.current = v.currentTime;
            }
          }
          lastKnownTimeRef.current = v.currentTime;
          setTime(v.currentTime);
          if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
          save();
        }}
      >
        {subtitleUrl && <track kind="subtitles" src={subtitleUrl} label={subtitleLabel || "Subtitles"} srcLang="en" />}
      </video>

      {loading && !error && !locked && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
          <div className="size-14 animate-spin rounded-full border-4 border-foreground/20 border-t-primary" />
          <span className="rounded-full bg-background/75 px-3 py-1 text-xs font-medium text-foreground/90">
            {retrying ? "Reconnecting stream…" : "Buffering…"}
          </span>
        </div>
      )}
      {error && !locked && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-background/85 p-6 text-center">
          <p className="max-w-md text-sm text-foreground/90 sm:text-base">{error}</p>
          <button
            type="button"
            onClick={handleRetryPlayback}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <RefreshCw className="size-4" /> Retry playback
          </button>
        </div>
      )}

      {previewLeft !== null && !locked && (
        <div className="absolute right-3 top-16 z-20 max-w-[calc(100vw-1.5rem)] truncate rounded-full border border-border/80 bg-surface/90 px-2.5 py-1 text-[11px] shadow-card backdrop-blur sm:right-6 sm:top-20 sm:px-3 sm:py-1.5 sm:text-xs">
          Free preview · <span className="tabular-nums font-medium">{fmt(previewLeft)}</span> left ·{" "}
          <Link to="/plans" className="font-semibold text-primary hover:underline">Subscribe</Link>
        </div>
      )}

      {locked && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-background/85 p-4 backdrop-blur-md sm:p-6">
          <SubscriptionRequiredModal
            title={title}
            backTo={backTo}
            onMaybeLater={() => void handleBack()}
          />
        </div>
      )}

      {ended && next && !locked && (
        <div className="absolute bottom-24 left-3 right-3 z-20 animate-fade-up rounded-xl bg-surface/95 p-4 shadow-card sm:bottom-28 sm:left-auto sm:right-6 sm:max-w-xs">
          <p className="text-xs text-muted-foreground">Up next</p>
          <p className="mb-3 truncate font-display text-xl sm:text-2xl">{next.label}</p>
          <Link to="/watch/episode/$id" params={{ id: next.episodeId }} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground sm:w-auto">
            <SkipForward className="size-4" /> Play next episode
          </Link>
        </div>
      )}

      {/* Top bar */}
      <div className={cn("absolute inset-x-0 top-0 z-20 flex items-center gap-2 bg-gradient-to-b from-background/90 to-transparent px-3 py-3 transition-opacity sm:gap-4 sm:p-4 md:p-6", showUi ? "opacity-100" : "opacity-0")}>
        <button type="button" onClick={handleBack} aria-label="Back" className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10"><ArrowLeft className="size-5 sm:size-6" /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-xl leading-none sm:text-2xl md:text-3xl">{title}</p>
          {subtitle && <p className="truncate text-xs text-muted-foreground sm:text-sm">{subtitle}</p>}
        </div>
        {downloadTarget && !preview && (
          <DownloadButton {...downloadTarget} compact />
        )}
      </div>

      {/* Bottom controls */}
      <div className={cn("absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-background/95 to-transparent px-3 pb-3 pt-12 transition-opacity sm:space-y-3 sm:px-4 sm:pb-4 sm:pt-16 md:px-6", showUi && !locked ? "opacity-100" : "pointer-events-none opacity-0")}>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 my-auto h-1 rounded-full bg-foreground/30" style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }} />
          <Slider
            value={[time]}
            max={duration || 1}
            step={1}
            onValueChange={([v = 0]) => seekTo(v)}
            aria-label="Playback progress"
          />
        </div>
        <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5 md:gap-3">
          <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"} className="flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-10">
            {playing ? <Pause className="size-5 fill-current sm:size-7" /> : <Play className="size-5 fill-current sm:size-7" />}
          </button>
          <button type="button" onClick={() => skip(-10)} aria-label="Back 10 seconds" className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9"><RotateCcw className="size-4 sm:size-5" /></button>
          <button
            type="button"
            onClick={() => skip(10)}
            aria-label="Forward 10 seconds"
            className={cn("flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9", isFreePreview && "opacity-60")}
          >
            <RotateCw className="size-4 sm:size-5" />
          </button>
          <div className="group/vol flex shrink-0 items-center">
            <button type="button" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"} className="flex size-8 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9">
              {muted || volume === 0 ? <VolumeX className="size-4 sm:size-5" /> : <Volume2 className="size-4 sm:size-5" />}
            </button>
            <div className="hidden overflow-hidden transition-all md:block md:w-24">
              <Slider value={[muted ? 0 : volume]} max={1} step={0.05} onValueChange={([v = 0]) => { setVolume(v); setMuted(v === 0); }} aria-label="Volume" className="w-20" />
            </div>
          </div>
          <span className="ml-1 min-w-0 truncate text-[11px] tabular-nums text-muted-foreground sm:text-xs md:text-sm">{fmt(time)} / {fmt(duration)}</span>

          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            {next && !isFreePreview && (
              <Link to="/watch/episode/$id" params={{ id: next.episodeId }} aria-label="Next episode" className="flex size-8 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9"><SkipForward className="size-4 sm:size-5" /></Link>
            )}
            {subs.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="Subtitles" className={cn("flex size-8 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9", sub !== "off" && "text-primary")}><Captions className="size-4 sm:size-5" /></DropdownMenuTrigger>
                <DropdownMenuContent container={wrap.current} align="end">
                  <DropdownMenuLabel>Subtitles</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={sub} onValueChange={setSub}>
                    <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
                    {subs.map((s) => <DropdownMenuRadioItem key={s.id} value={s.id}>{s.label}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="Settings" className="flex size-8 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9"><Settings className="size-4 sm:size-5" /></DropdownMenuTrigger>
              <DropdownMenuContent container={wrap.current} align="end" className="w-48">
                <DropdownMenuLabel>Quality</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={quality} onValueChange={setQuality}>
                  <DropdownMenuRadioItem value="-1">Auto</DropdownMenuRadioItem>
                  {levels.map((l) => (
                    <DropdownMenuRadioItem key={l.index} value={String(l.index)}>
                      {l.height}p {l.height >= 720 ? "HD" : ""}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Speed</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={isFreePreview && Number(rate) > 1 ? "1" : rate} onValueChange={setRate}>
                  {(isFreePreview ? ["0.5", "0.75", "1"] : ["0.5", "0.75", "1", "1.25", "1.5", "2"]).map((r) => (
                    <DropdownMenuRadioItem key={r} value={r}>{r === "1" ? "Normal" : `${r}×`}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button" onClick={toggleFull} aria-label={full ? "Exit fullscreen" : "Fullscreen"} className="flex size-8 items-center justify-center rounded-full hover:bg-foreground/10 sm:size-9">
              {full ? <Minimize className="size-4 sm:size-5" /> : <Maximize className="size-4 sm:size-5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
