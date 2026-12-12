import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";

export interface MiniPlayerSession {
  src: string;
  fallbackUrl?: string | null | undefined;
  fallbackUrls?: string[] | undefined;
  title: string;
  subtitle?: string | undefined;
  poster?: string | undefined;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  muted: boolean;
  volume: number;
  playbackRate: number;
  isLive?: boolean | undefined;
  /** Exact watch route URL (e.g. /watch/slug, /watch/episode/id, /watch/title/path?type=tv&season=1&episode=2). */
  returnTo: string;
  /** Optional free-preview remaining seconds so mini-player never bypasses preview limits. */
  previewRemaining?: number | null | undefined;
  onProgress?: ((position: number, duration: number) => void) | undefined;
}

type ResumeHandoffEntry = {
  time: number;
  savedAt: number;
};

type MiniPlayerContextValue = {
  session: MiniPlayerSession | null;
  enterMiniPlayer: (nextSession: MiniPlayerSession, browseTo?: string) => void;
  closeMiniPlayer: () => void;
  expandMiniPlayer: (liveTime?: number) => void;
  recordLivePosition: (returnTo: string, time: number, duration?: number) => void;
  consumeResumeHandoff: (returnTo: string) => number | null;
};

const MiniPlayerContext = createContext<MiniPlayerContextValue | null>(null);

const HANDOFF_TTL_MS = 10 * 60_000;

type SafariPipVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: "inline" | "fullscreen" | "picture-in-picture") => boolean;
  webkitSetPresentationMode?: (mode: "inline" | "fullscreen" | "picture-in-picture") => void;
  webkitPresentationMode?: "inline" | "fullscreen" | "picture-in-picture";
};

export function isNativePictureInPictureSupported(video?: HTMLVideoElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (
    "pictureInPictureEnabled" in document &&
    Boolean(document.pictureInPictureEnabled) &&
    (!video || !video.disablePictureInPicture)
  ) {
    return true;
  }
  const safariVideo = video as SafariPipVideo | null | undefined;
  if (
    safariVideo &&
    typeof safariVideo.webkitSupportsPresentationMode === "function" &&
    safariVideo.webkitSupportsPresentationMode("picture-in-picture")
  ) {
    return true;
  }
  return false;
}

export function isVideoInNativePictureInPicture(video?: HTMLVideoElement | null): boolean {
  if (typeof document === "undefined" || !video) return false;
  if (document.pictureInPictureElement === video) return true;
  const safariVideo = video as SafariPipVideo;
  return safariVideo.webkitPresentationMode === "picture-in-picture";
}

export async function toggleNativePictureInPicture(video: HTMLVideoElement | null): Promise<boolean> {
  if (typeof document === "undefined" || !video) return false;

  // Standard Picture-in-Picture API (Chrome, Edge, Firefox, Safari 13.1+, Android Chrome)
  if ("pictureInPictureEnabled" in document && document.pictureInPictureEnabled) {
    if (document.pictureInPictureElement === video) {
      await document.exitPictureInPicture();
      return false;
    }
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture().catch(() => null);
    }
    if (typeof video.requestPictureInPicture === "function") {
      await video.requestPictureInPicture();
      return true;
    }
  }

  // Safari WebKit fallback
  const safariVideo = video as SafariPipVideo;
  if (
    typeof safariVideo.webkitSupportsPresentationMode === "function" &&
    typeof safariVideo.webkitSetPresentationMode === "function" &&
    safariVideo.webkitSupportsPresentationMode("picture-in-picture")
  ) {
    const nextMode =
      safariVideo.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
    safariVideo.webkitSetPresentationMode(nextMode);
    return nextMode === "picture-in-picture";
  }

  return false;
}

function normalizeRouteKey(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed, "https://moviestream.local");
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return trimmed;
  }
}

export function MiniPlayerProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = useRouterState({
    select: (s) => (s.resolvedLocation ?? s.location).pathname,
  });
  const [session, setSession] = useState<MiniPlayerSession | null>(null);
  const handoffMapRef = useRef<Map<string, ResumeHandoffEntry>>(new Map());
  const sessionRef = useRef<MiniPlayerSession | null>(null);
  sessionRef.current = session;

  // Automatically dismiss the floating mini-player whenever the user navigates to any full watch page
  // so two players never produce overlapping audio.
  useEffect(() => {
    if (pathname.startsWith("/watch") && sessionRef.current) {
      setSession(null);
    }
  }, [pathname]);

  const recordLivePosition = useCallback((returnTo: string, time: number, duration?: number) => {
    const key = normalizeRouteKey(returnTo);
    if (!key || !Number.isFinite(time) || time < 0) return;
    handoffMapRef.current.set(key, { time, savedAt: Date.now() });
    setSession((prev) => {
      if (!prev || normalizeRouteKey(prev.returnTo) !== key) return prev;
      const nextDuration =
        typeof duration === "number" && Number.isFinite(duration) && duration > 0
          ? duration
          : prev.duration;
      if (Math.abs(prev.currentTime - time) < 0.75 && prev.duration === nextDuration) return prev;
      return { ...prev, currentTime: time, duration: nextDuration };
    });
  }, []);

  const consumeResumeHandoff = useCallback((returnTo: string): number | null => {
    const key = normalizeRouteKey(returnTo);
    if (!key) return null;
    const entry = handoffMapRef.current.get(key);
    if (!entry) return null;
    handoffMapRef.current.delete(key);
    if (Date.now() - entry.savedAt > HANDOFF_TTL_MS) return null;
    return entry.time > 0 ? entry.time : null;
  }, []);

  const enterMiniPlayer = useCallback(
    (nextSession: MiniPlayerSession, browseTo?: string) => {
      const normalizedReturn = normalizeRouteKey(nextSession.returnTo);
      if (normalizedReturn && Number.isFinite(nextSession.currentTime) && nextSession.currentTime > 0) {
        handoffMapRef.current.set(normalizedReturn, {
          time: nextSession.currentTime,
          savedAt: Date.now(),
        });
      }
      setSession({
        ...nextSession,
        returnTo: normalizedReturn || nextSession.returnTo,
      });

      // Navigate away from /watch/... so the user can browse the app immediately
      const safeTarget =
        browseTo && browseTo.startsWith("/") && !browseTo.startsWith("/watch")
          ? browseTo
          : "/";
      if (typeof window !== "undefined" && window.location.pathname.startsWith("/watch")) {
        void router.navigate({ to: safeTarget });
      }
    },
    [router],
  );

  const closeMiniPlayer = useCallback(() => {
    setSession(null);
  }, []);

  const expandMiniPlayer = useCallback(
    (liveTime?: number) => {
      const active = sessionRef.current;
      if (!active) return;
      const key = normalizeRouteKey(active.returnTo);
      const resumeAt =
        typeof liveTime === "number" && Number.isFinite(liveTime) && liveTime > 0
          ? liveTime
          : active.currentTime;
      if (key && resumeAt > 0) {
        handoffMapRef.current.set(key, { time: resumeAt, savedAt: Date.now() });
      }
      const target = active.returnTo || "/";
      setSession(null);
      void router.navigate({ to: target });
    },
    [router],
  );

  const value = useMemo<MiniPlayerContextValue>(
    () => ({
      session,
      enterMiniPlayer,
      closeMiniPlayer,
      expandMiniPlayer,
      recordLivePosition,
      consumeResumeHandoff,
    }),
    [session, enterMiniPlayer, closeMiniPlayer, expandMiniPlayer, recordLivePosition, consumeResumeHandoff],
  );

  return <MiniPlayerContext.Provider value={value}>{children}</MiniPlayerContext.Provider>;
}

const NOOP_MINI_PLAYER: MiniPlayerContextValue = {
  session: null,
  enterMiniPlayer: () => {},
  closeMiniPlayer: () => {},
  expandMiniPlayer: () => {},
  recordLivePosition: () => {},
  consumeResumeHandoff: () => null,
};

export function useMiniPlayer(): MiniPlayerContextValue {
  return useContext(MiniPlayerContext) ?? NOOP_MINI_PLAYER;
}
