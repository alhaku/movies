import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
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
import { preconnectMediaOrigin, preloadHlsLibrary, warmEpisodeStream } from "@/lib/stream-warm";
import { cn } from "@/lib/utils";

type Level = { index: number; height: number };

export type PreviewBeatAction = "start" | "tick" | "pause";

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type WebKitVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSupportsFullscreen?: boolean;
};

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: "landscape" | "portrait" | "any" | "natural") => Promise<void>;
  unlock?: () => void;
};

function getNativeFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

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
  src, fallbackUrl, title, subtitle, poster, startAt = 0, subtitleUrl, subtitleLabel, onProgress, next, preview, backTo = "/", downloadTarget,
}: {
  /** Free-preview mode: seconds left, and a server heartbeat that returns the authoritative remaining time. */
  preview?: {
    remaining: number;
    beat: (action: PreviewBeatAction) => Promise<{ remaining: number; unlimited: boolean }>;
  } | undefined;
  src: string;
  /** Optional signed proxy fallback URL used automatically if a direct CDN URL stalls or errors. */
  fallbackUrl?: string | null | undefined;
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
  const stallTimer = useRef<number | undefined>(undefined);
  const lastSave = useRef(0);
  const lastSeekHintAt = useRef(0);
  const lastKnownTimeRef = useRef(0);
  const mp4RetryCountRef = useRef(0);
  const accessTokenRef = useRef<string | null>(null);
  const lastPointerTypeRef = useRef<string>("mouse");
  const menuOpenCountRef = useRef(0);
  const savedScrollYRef = useRef(0);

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
  const [nativeFull, setNativeFull] = useState(false);
  const [iosVideoFull, setIosVideoFull] = useState(false);
  const [pseudoFull, setPseudoFull] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number } | null>(null);
  const [showUi, setShowUi] = useState(true);
  const [loading, setLoading] = useState(true);
  const [hasFirstFrame, setHasFirstFrame] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [useFallback, setUseFallback] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [previewLeft, setPreviewLeft] = useState<number | null>(preview ? Math.max(0, preview.remaining) : null);

  const activeSrc = useFallback && fallbackUrl ? fallbackUrl : src;

  useEffect(() => {
    setUseFallback(false);
    setHasFirstFrame(false);
  }, [src]);

  const full = nativeFull || iosVideoFull || pseudoFull;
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
  const showUiRef = useRef(showUi);
  showUiRef.current = showUi;
  const lastUiTimeUpdateRef = useRef(0);
  const lastBufferedRef = useRef(0);

  // Sync displayed playback clock immediately whenever player controls are revealed
  useEffect(() => {
    if (!showUi) return;
    const v = video.current;
    if (!v) return;
    setTime(v.currentTime);
    if (v.buffered.length) {
      const end = v.buffered.end(v.buffered.length - 1);
      lastBufferedRef.current = end;
      setBuffered(end);
    }
  }, [showUi]);

  // Lock page scroll while the player is mounted or in fullscreen/pseudo-fullscreen so mobile pages never scroll behind it
  useEffect(() => {
    if (typeof document === "undefined") return;
    const html = document.documentElement;
    if (full) {
      savedScrollYRef.current = window.scrollY;
      html.setAttribute("data-player-fullscreen", "true");
    } else {
      html.removeAttribute("data-player-fullscreen");
    }
    return () => {
      html.removeAttribute("data-player-fullscreen");
    };
  }, [full]);

  // Omit Referer header on direct CDN <video> Range requests while VideoPlayer is active
  // (browsers ignore referrerpolicy on <video> and read the document's <meta name="referrer">).
  // Scoped strictly to VideoPlayer mount so BunnyStreamPlayer iframes and other routes stay unaffected.
  useEffect(() => {
    if (typeof document === "undefined" || !document.head) return;
    const existing = document.head.querySelector('meta[name="referrer"]') as HTMLMetaElement | null;
    const prevContent = existing?.getAttribute("content") ?? null;
    let created: HTMLMetaElement | null = null;
    if (existing) {
      existing.setAttribute("content", "no-referrer");
    } else {
      created = document.createElement("meta");
      created.name = "referrer";
      created.content = "no-referrer";
      document.head.appendChild(created);
    }
    return () => {
      if (created) {
        created.remove();
      } else if (existing) {
        if (prevContent !== null) existing.setAttribute("content", prevContent);
        else existing.removeAttribute("content");
      }
    };
  }, []);

  // Track visualViewport dimensions cleanly across portrait <-> landscape rotations without interrupting playback
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewport = () => {
      const vv = window.visualViewport;
      const w = Math.round(vv?.width ?? window.innerWidth);
      const h = Math.round(vv?.height ?? window.innerHeight);
      setViewportSize({ w, h });
    };
    syncViewport();
    const vv = window.visualViewport;
    window.addEventListener("resize", syncViewport, { passive: true });
    window.addEventListener("orientationchange", syncViewport, { passive: true });
    vv?.addEventListener("resize", syncViewport, { passive: true });
    return () => {
      window.removeEventListener("resize", syncViewport);
      window.removeEventListener("orientationchange", syncViewport);
      vv?.removeEventListener("resize", syncViewport);
    };
  }, []);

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

  const exitAllFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    const v = video.current as WebKitVideoElement | null;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Ignore native exit errors
    }
    try {
      if (v?.webkitDisplayingFullscreen && typeof v.webkitExitFullscreen === "function") {
        v.webkitExitFullscreen();
      }
    } catch {
      // Ignore iOS WebKit exit errors
    }
    try {
      const orientation = screen.orientation as LockableOrientation | undefined;
      orientation?.unlock?.();
    } catch {
      // Orientation unlock unsupported on this browser
    }
    setNativeFull(false);
    setIosVideoFull(false);
    setPseudoFull(false);
    if (savedScrollYRef.current > 0) {
      window.scrollTo({ top: savedScrollYRef.current, behavior: "instant" as ScrollBehavior });
      savedScrollYRef.current = 0;
    }
  }, []);

  // Immediately pause, exit fullscreen (standard + iOS WebKit + pseudo), and detach media once the 2-minute free limit is reached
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
    void exitAllFullscreen();
  }, [locked, exitAllFullscreen]);

  // Load source with preloaded hls.js, fast ABR startup, automatic fallbackUrl failover, and recoverable error retry
  useEffect(() => {
    if (locked) return;
    const v = video.current;
    if (!v) return;

    let cancelled = false;
    window.clearTimeout(retryTimer.current);
    window.clearTimeout(stallTimer.current);
    setError(null);
    setRetrying(false);
    setLoading(true);
    mp4RetryCountRef.current = 0;

    const isHls = /\.m3u8($|\?)/i.test(activeSrc);
    preconnectMediaOrigin(activeSrc, { cors: isHls });

    const resumeTarget = lastKnownTimeRef.current > 5 ? lastKnownTimeRef.current : clampedStartAt;
    maxWatchedRef.current = Math.max(maxWatchedRef.current, clampedStartAt);

    const nativeHlsSupported = isHls && Boolean(v.canPlayType("application/vnd.apple.mpegurl"));

    const seek = () => {
      window.clearTimeout(stallTimer.current);
      if (resumeTarget > 5 && (!isFreePreviewRef.current || resumeTarget <= maxWatchedRef.current + 1)) {
        try {
          v.currentTime = resumeTarget;
        } catch {
          // Ignore seek errors before media is seekable
        }
      }
    };

    // If a direct CDN URL stalls without even returning metadata for 4.5s, fail over seamlessly
    // to our signed server proxy URL (which automatically refreshes the CDN redirect).
    if (!useFallback && fallbackUrl && fallbackUrl !== activeSrc) {
      stallTimer.current = window.setTimeout(() => {
        if (!cancelled && video.current && video.current.readyState < 1) {
          setRetrying(true);
          setUseFallback(true);
        }
      }, 4_500);
    }

    if (isHls && !nativeHlsSupported) {
      let localHls: Hls | null = null;
      let networkRetries = 0;
      let mediaRetries = 0;

      void preloadHlsLibrary()
        .then((HlsLib) => {
          if (cancelled || !video.current) return;
          if (!HlsLib.isSupported()) {
            v.src = activeSrc;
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
            progressive: true,
            testBandwidth: true,
            // Start fast on a lower/medium rendition before ABR ramps up to HD so first frame renders quickly
            abrEwmaDefaultEstimate: constrained ? 350_000 : 1_200_000,
            maxBufferHole: 0.5,
            nudgeMaxRetry: 5,
            maxBufferLength: constrained ? 15 : 30,
            maxMaxBufferLength: constrained ? 30 : 60,
            backBufferLength: 20,
            manifestLoadingMaxRetry: 3,
            levelLoadingMaxRetry: 4,
            fragLoadingMaxRetry: 4,
          });
          localHls = hls;
          hlsRef.current = hls;
          hls.loadSource(activeSrc);
          hls.attachMedia(v);

          hls.on(HlsLib.Events.MANIFEST_PARSED, (_e, d) => {
            window.clearTimeout(stallTimer.current);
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
            if (!useFallback && fallbackUrl && fallbackUrl !== activeSrc) {
              setRetrying(true);
              setLoading(true);
              setUseFallback(true);
              return;
            }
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
        window.clearTimeout(stallTimer.current);
        if (localHls) localHls.destroy();
        if (hlsRef.current === localHls) hlsRef.current = null;
      };
    }

    // Native MP4 (HTTP Range streaming) or Safari native HLS — zero hls.js download!
    v.src = activeSrc;
    v.addEventListener("loadedmetadata", seek, { once: true });
    v.play().catch(() => {});
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer.current);
      window.clearTimeout(stallTimer.current);
      v.removeEventListener("loadedmetadata", seek);
      v.removeAttribute("src");
      v.load();
    };
  }, [activeSrc, fallbackUrl, useFallback, clampedStartAt, locked, reloadNonce]);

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
    window.clearTimeout(stallTimer.current);
    window.clearTimeout(hideTimer.current);
    document.documentElement.removeAttribute("data-player-fullscreen");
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
    await exitAllFullscreen();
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
  }, [backTo, exitAllFullscreen, router, save]);

  const scheduleAutoHide = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!video.current?.paused && menuOpenCountRef.current === 0) {
        setShowUi(false);
      }
    }, 3500);
  }, []);

  const poke = useCallback(() => {
    setShowUi(true);
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v || locked) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    poke();
  }, [locked, poke]);

  const skip = useCallback((s: number) => {
    const v = video.current;
    if (!v || locked) return;
    seekTo(v.currentTime + s);
    poke();
  }, [locked, seekTo, poke]);

  /**
   * Cross-browser true fullscreen toggle:
   * 1. Android Chrome, Samsung Internet, iPadOS Safari, Desktop: standard/webkit Fullscreen API on player container
   *    (+ optional landscape orientation lock on mobile touch screens).
   * 2. iPhone Safari (where container Fullscreen API is unavailable):
   *    - Premium streams use native iOS `<video>.webkitEnterFullscreen()` so Safari's bars vanish completely.
   *    - Free preview or embedded webviews fall back cleanly to full-viewport pseudo-fullscreen (`fixed inset-0 z-[9999]`)
   *      so custom overlays, countdown badge, and paywall remain functional.
   */
  const toggleFull = useCallback(async () => {
    if (locked) return;
    const container = wrap.current as FullscreenElement | null;
    const v = video.current as WebKitVideoElement | null;

    if (full) {
      await exitAllFullscreen();
      poke();
      return;
    }

    // 1. Try native container Fullscreen API (Android Chrome, Samsung Internet, Desktop, iPadOS)
    const requestContainerFs =
      container?.requestFullscreen?.bind(container) ??
      container?.webkitRequestFullscreen?.bind(container);

    if (requestContainerFs) {
      try {
        await requestContainerFs();
        setNativeFull(true);
        // Best-effort landscape lock on touch smartphones (ignored silently on desktop or when disallowed)
        if (lastPointerTypeRef.current === "touch" && window.innerWidth < 1024) {
          const orientation = screen.orientation as LockableOrientation | undefined;
          await orientation?.lock?.("landscape").catch(() => {});
        }
        poke();
        return;
      } catch {
        // Fall through to iOS WebKit / full-viewport fallback
      }
    }

    // 2. iOS Safari native video fullscreen (for full playback when container FS is unsupported)
    if (
      !isFreePreviewRef.current &&
      v &&
      typeof v.webkitEnterFullscreen === "function" &&
      v.webkitSupportsFullscreen !== false
    ) {
      try {
        v.webkitEnterFullscreen();
        setIosVideoFull(true);
        return;
      } catch {
        // Fall through to full-viewport pseudo-fullscreen
      }
    }

    // 3. Full-viewport immersive pseudo-fullscreen fallback (iOS Safari free preview, webviews, iframes)
    setPseudoFull(true);
    window.scrollTo(0, 1);
    poke();
  }, [exitAllFullscreen, full, locked, poke]);

  // Listen to native fullscreen changes (standard + webkit) and iOS Safari video fullscreen events
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(getNativeFullscreenElement());
      setNativeFull(active);
      if (!active) {
        try {
          const orientation = screen.orientation as LockableOrientation | undefined;
          orientation?.unlock?.();
        } catch {
          // Ignore unlock errors
        }
      }
      setShowUi(true);
      scheduleAutoHide();
    };

    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);

    const v = video.current;
    const onWebkitBegin = () => setIosVideoFull(true);
    const onWebkitEnd = () => {
      setIosVideoFull(false);
      setShowUi(true);
      scheduleAutoHide();
    };
    v?.addEventListener("webkitbeginfullscreen", onWebkitBegin);
    v?.addEventListener("webkitendfullscreen", onWebkitEnd);

    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
      v?.removeEventListener("webkitbeginfullscreen", onWebkitBegin);
      v?.removeEventListener("webkitendfullscreen", onWebkitEnd);
    };
  }, [scheduleAutoHide]);

  // Properly memoized keyboard listener (Escape exits pseudo-fullscreen too)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (locked) return;
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "Escape" && pseudoFull) {
        e.preventDefault();
        void exitAllFullscreen();
        return;
      }
      if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowRight") skip(10);
      else if (e.key === "ArrowLeft") skip(-10);
      else if (e.key === "f") void toggleFull();
      else if (e.key === "m") setMuted((m) => !m);
      poke();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [locked, pseudoFull, exitAllFullscreen, toggle, skip, toggleFull, poke]);

  // Touch-friendly video surface interaction:
  // - Touch: tapping reveals hidden controls (without pausing); tapping again hides them when playing.
  // - Mouse: clicking toggles play/pause; double-clicking toggles fullscreen (standard desktop UX).
  const handleVideoPointerDown = (e: PointerEvent<HTMLVideoElement>) => {
    lastPointerTypeRef.current = e.pointerType || "mouse";
  };

  const handleVideoClick = () => {
    if (locked) return;
    if (lastPointerTypeRef.current === "touch") {
      if (!showUi) {
        poke();
      } else if (playing) {
        window.clearTimeout(hideTimer.current);
        setShowUi(false);
      } else {
        poke();
      }
      return;
    }
    toggle();
  };

  const handleMenuOpenChange = (open: boolean) => {
    menuOpenCountRef.current = Math.max(0, menuOpenCountRef.current + (open ? 1 : -1));
    if (open) {
      window.clearTimeout(hideTimer.current);
      setShowUi(true);
    } else {
      scheduleAutoHide();
    }
  };

  const containerDimensions =
    pseudoFull && viewportSize
      ? { width: `${viewportSize.w}px`, height: `${viewportSize.h}px` }
      : undefined;

  return (
    <div
      ref={wrap}
      style={containerDimensions}
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType || "mouse";
      }}
      onMouseMove={() => {
        if (lastPointerTypeRef.current !== "touch") poke();
      }}
      className={cn(
        "ms-player-root overflow-hidden bg-black select-none touch-manipulation",
        pseudoFull
          ? "fixed inset-0 z-[9999] h-[100dvh] w-[100vw] max-w-none rounded-none"
          : "relative h-[100dvh] w-full max-w-full rounded-none",
        !showUi && !locked && "cursor-none",
      )}
    >
      <video
        ref={video}
        poster={poster}
        preload="auto"
        playsInline
        // Legacy iOS Safari inline playback attribute
        {...({ "webkit-playsinline": "true" } as Record<string, string>)}
        crossOrigin={subtitleUrl ? "anonymous" : undefined}
        className="h-full w-full object-contain"
        onPointerDown={handleVideoPointerDown}
        onClick={handleVideoClick}
        onDoubleClick={() => {
          if (lastPointerTypeRef.current !== "touch") void toggleFull();
        }}
        onPlay={(e) => {
          if (locked) {
            e.currentTarget.pause();
            return;
          }
          setPlaying(true);
          setEnded(false);
          setRetrying(false);
          scheduleAutoHide();
        }}
        onPause={() => { setPlaying(false); setShowUi(true); window.clearTimeout(hideTimer.current); save(true); }}
        onWaiting={() => setLoading(true)}
        onPlaying={() => { window.clearTimeout(stallTimer.current); setHasFirstFrame(true); setLoading(false); setRetrying(false); }}
        onCanPlay={() => { window.clearTimeout(stallTimer.current); setLoading(false); setRetrying(false); }}
        onLoadedData={(e) => {
          window.clearTimeout(stallTimer.current);
          if (e.currentTarget.readyState >= 2) {
            setHasFirstFrame(true);
            setLoading(false);
            setRetrying(false);
          }
        }}
        onEnded={() => {
          setEnded(true);
          setShowUi(true);
          save(true);
          if (next?.episodeId) warmEpisodeStream(next.episodeId);
        }}
        onLoadedMetadata={(e) => {
          window.clearTimeout(stallTimer.current);
          setDuration(e.currentTarget.duration);
        }}
        onError={() => {
          if (locked || hlsRef.current) return;
          window.clearTimeout(stallTimer.current);
          if (!useFallback && fallbackUrl && fallbackUrl !== activeSrc) {
            setRetrying(true);
            setLoading(true);
            setUseFallback(true);
            return;
          }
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
          const now = Date.now();
          const minIntervalMs = showUiRef.current ? 400 : 1000;
          if (now - lastUiTimeUpdateRef.current >= minIntervalMs) {
            lastUiTimeUpdateRef.current = now;
            setTime(v.currentTime);
            if (v.buffered.length) {
              const end = v.buffered.end(v.buffered.length - 1);
              if (Math.abs(end - lastBufferedRef.current) >= 1) {
                lastBufferedRef.current = end;
                setBuffered(end);
              }
            }
          }
          if (next?.episodeId && Number.isFinite(v.duration) && v.duration > 0 && v.duration - v.currentTime <= 90) {
            warmEpisodeStream(next.episodeId);
          }
          save();
        }}
      >
        {subtitleUrl && <track kind="subtitles" src={subtitleUrl} label={subtitleLabel || "Subtitles"} srcLang="en" />}
      </video>

      {/* Initial loading skeleton screen (before first frame renders) & mid-playback buffering overlay */}
      {loading && !error && !locked && (
        !hasFirstFrame ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="player-loading-skeleton"
            className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center overflow-hidden bg-black/90 px-6 text-center"
          >
            {poster && (
              <img
                src={poster}
                alt=""
                referrerPolicy="no-referrer"
                className="absolute inset-0 size-full scale-105 object-cover opacity-25 blur-md"
              />
            )}
            <div aria-hidden="true" className="absolute inset-0 shimmer opacity-25" />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/40 to-black/85"
            />
            <div className="relative flex flex-col items-center">
              <div className="relative flex size-16 items-center justify-center sm:size-20">
                <div aria-hidden="true" className="absolute inset-0 rounded-full bg-primary/20 blur-xl" />
                <div className="absolute inset-0 rounded-full border-[3px] border-white/15" />
                <div className="size-full animate-spin rounded-full border-[3px] border-transparent border-t-primary border-r-primary/60" />
              </div>
              <span className="mt-5 text-sm font-semibold tracking-wide text-white sm:text-base">
                {retrying
                  ? useFallback
                    ? "Switching to backup server…"
                    : "Reconnecting stream…"
                  : "Connecting to video stream…"}
              </span>
              <span className="mt-1 text-xs text-white/60">
                {useFallback ? "Optimizing playback route" : "Buffering initial frames"}
              </span>
              <div
                aria-hidden="true"
                className="mt-4 h-1.5 w-44 overflow-hidden rounded-full bg-white/15 sm:w-56"
              >
                <div className="h-full w-full rounded-full shimmer bg-primary/60" />
              </div>
            </div>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="player-buffering-indicator"
            className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/40"
          >
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-black/85 px-6 py-4 shadow-lg">
              <div className="relative flex size-11 items-center justify-center">
                <div className="absolute inset-0 rounded-full border-[3px] border-white/15" />
                <div className="size-full animate-spin rounded-full border-[3px] border-transparent border-t-primary border-r-primary/60" />
              </div>
              <span className="text-xs font-semibold tracking-wide text-white/95 sm:text-sm">
                {retrying
                  ? useFallback
                    ? "Switching to backup server…"
                    : "Reconnecting stream…"
                  : "Buffering…"}
              </span>
              <div aria-hidden="true" className="h-1 w-28 overflow-hidden rounded-full bg-white/15">
                <div className="h-full w-full rounded-full shimmer bg-primary/60" />
              </div>
            </div>
          </div>
        )
      )}

      {/* Center touch controls overlay (mobile-friendly quick Play/Pause and ±10s when UI is revealed) */}
      {!loading && !error && !locked && (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-7 transition-opacity duration-200 sm:hidden",
            showUi ? "opacity-100" : "opacity-0",
          )}
        >
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); skip(-10); }}
            aria-label="Back 10 seconds"
            className={cn(
              "flex size-12 items-center justify-center rounded-full bg-black/60 text-white active:scale-95",
              showUi ? "pointer-events-auto" : "pointer-events-none",
            )}
          >
            <RotateCcw className="size-6" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); toggle(); }}
            aria-label={playing ? "Pause" : "Play"}
            className={cn(
              "flex size-16 items-center justify-center rounded-full bg-primary/90 text-white shadow-lg active:scale-95",
              showUi ? "pointer-events-auto" : "pointer-events-none",
            )}
          >
            {playing ? <Pause className="size-8 fill-current" /> : <Play className="ml-0.5 size-8 fill-current" />}
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); skip(10); }}
            aria-label="Forward 10 seconds"
            className={cn(
              "flex size-12 items-center justify-center rounded-full bg-black/60 text-white active:scale-95",
              showUi ? "pointer-events-auto" : "pointer-events-none",
              isFreePreview && "opacity-60",
            )}
          >
            <RotateCw className="size-6" />
          </button>
        </div>
      )}

      {error && !locked && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-black/85 p-6 text-center">
          <p className="max-w-md text-sm text-white/90 sm:text-base">{error}</p>
          <button
            type="button"
            onClick={handleRetryPlayback}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <RefreshCw className="size-4" /> Retry playback
          </button>
        </div>
      )}

      {previewLeft !== null && !locked && (
        <div
          style={{ top: "max(4rem, calc(env(safe-area-inset-top) + 3.5rem))", right: "max(0.75rem, env(safe-area-inset-right))" }}
          className="absolute z-20 max-w-[calc(100vw-1.5rem)] truncate rounded-full border border-border/80 bg-surface/90 px-2.5 py-1 text-[11px] shadow-card sm:px-3 sm:py-1.5 sm:text-xs"
        >
          Free preview · <span className="tabular-nums font-medium">{fmt(previewLeft)}</span> left ·{" "}
          <Link to="/plans" className="font-semibold text-primary hover:underline">Subscribe</Link>
        </div>
      )}

      {locked && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-background/92 p-4 sm:p-6">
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

      {/* Top bar (respects iPhone notch / Dynamic Island / landscape safe-area insets) */}
      <div
        className={cn(
          "ms-player-safe-top absolute inset-x-0 top-0 z-20 flex items-center gap-2 bg-gradient-to-b from-black/90 via-black/45 to-transparent pb-6 transition-opacity duration-200 sm:gap-4",
          showUi ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <button
          type="button"
          onClick={handleBack}
          aria-label="Back"
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15 active:bg-white/20"
        >
          <ArrowLeft className="size-5 sm:size-6" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-xl leading-none text-white sm:text-2xl md:text-3xl">{title}</p>
          {subtitle && <p className="truncate text-xs text-white/75 sm:text-sm">{subtitle}</p>}
        </div>
        {downloadTarget && !preview && (
          <DownloadButton {...downloadTarget} compact />
        )}
      </div>

      {/* Bottom controls (respects home indicator & landscape safe-area insets, 44px touch targets) */}
      <div
        className={cn(
          "ms-player-safe-bottom absolute inset-x-0 bottom-0 z-20 space-y-2 bg-gradient-to-t from-black/95 via-black/60 to-transparent pt-10 transition-opacity duration-200 sm:space-y-3 sm:pt-14",
          showUi && !locked ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div className="relative py-1">
          {loading && !hasFirstFrame ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 my-auto h-1 w-full overflow-hidden rounded-full bg-white/20"
            >
              <div className="h-full w-full shimmer bg-primary/50" />
            </div>
          ) : (
            <div
              className={cn(
                "pointer-events-none absolute inset-y-0 left-0 my-auto h-1 rounded-full bg-white/30",
                loading && "animate-pulse",
              )}
              style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }}
            />
          )}
          <Slider
            value={[time]}
            max={duration || 1}
            step={1}
            onValueChange={([v = 0]) => {
              seekTo(v);
              poke();
            }}
            aria-label="Playback progress"
          />
        </div>
        <div className="flex min-w-0 items-center gap-0.5 text-white sm:gap-1.5 md:gap-3">
          <button
            type="button"
            onClick={toggle}
            aria-label={playing ? "Pause" : "Play"}
            className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-white/15 active:bg-white/20"
          >
            {playing ? <Pause className="size-5 fill-current sm:size-6" /> : <Play className="size-5 fill-current sm:size-6" />}
          </button>
          <button
            type="button"
            onClick={() => skip(-10)}
            aria-label="Back 10 seconds"
            className="hidden size-9 shrink-0 items-center justify-center rounded-full hover:bg-white/15 sm:flex"
          >
            <RotateCcw className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => skip(10)}
            aria-label="Forward 10 seconds"
            className={cn("hidden size-9 shrink-0 items-center justify-center rounded-full hover:bg-white/15 sm:flex", isFreePreview && "opacity-60")}
          >
            <RotateCw className="size-5" />
          </button>
          <div className="group/vol flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => { setMuted((m) => !m); poke(); }}
              aria-label={muted ? "Unmute" : "Mute"}
              className="flex size-10 items-center justify-center rounded-full hover:bg-white/15 active:bg-white/20 sm:size-9"
            >
              {muted || volume === 0 ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </button>
            <div className="hidden overflow-hidden transition-all md:block md:w-24">
              <Slider value={[muted ? 0 : volume]} max={1} step={0.05} onValueChange={([v = 0]) => { setVolume(v); setMuted(v === 0); }} aria-label="Volume" className="w-20" />
            </div>
          </div>
          <span className="ml-1 min-w-0 truncate text-xs tabular-nums text-white/80 md:text-sm">
            {fmt(time)} / {fmt(duration)}
          </span>

          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            {next && !isFreePreview && (
              <Link
                to="/watch/episode/$id"
                params={{ id: next.episodeId }}
                aria-label="Next episode"
                className="flex size-10 items-center justify-center rounded-full hover:bg-white/15 sm:size-9"
              >
                <SkipForward className="size-5" />
              </Link>
            )}
            {subs.length > 0 && (
              <DropdownMenu onOpenChange={handleMenuOpenChange}>
                <DropdownMenuTrigger
                  aria-label="Subtitles"
                  className={cn("flex size-10 items-center justify-center rounded-full hover:bg-white/15 sm:size-9", sub !== "off" && "text-primary")}
                >
                  <Captions className="size-5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent container={wrap.current} align="end">
                  <DropdownMenuLabel>Subtitles</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={sub} onValueChange={setSub}>
                    <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
                    {subs.map((s) => <DropdownMenuRadioItem key={s.id} value={s.id}>{s.label}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <DropdownMenu onOpenChange={handleMenuOpenChange}>
              <DropdownMenuTrigger
                aria-label="Settings"
                className="flex size-10 items-center justify-center rounded-full hover:bg-white/15 sm:size-9"
              >
                <Settings className="size-5" />
              </DropdownMenuTrigger>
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
            <button
              type="button"
              onClick={() => void toggleFull()}
              aria-label={full ? "Exit fullscreen" : "Enter fullscreen"}
              title={full ? "Exit fullscreen" : "Fullscreen"}
              className="flex size-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:bg-white/25 sm:size-9 sm:bg-transparent sm:hover:bg-white/15"
            >
              {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
