// Client-side playback startup accelerator:
// 1. Pre-warms server-side YoCinema Hop-1 CDN redirect cache while users view detail pages or hover Watch.
// 2. Injects `<link rel="preconnect">` for the resolved public HTTPS CDN origin (DNS + TCP + TLS ready before click).
// 3. Eagerly loads the `hls.js` module when HLS playback is detected so it doesn't stall first frame.
//
// Never starts the 2-minute free-preview timer and never receives or exposes playable URLs before auth.
import type Hls from "hls.js";
import { warmStreamSource } from "./stream.functions";
import { warmAxisStreamFn } from "./yocinema-axis.functions";

const WARM_TTL_MS = 1000 * 60 * 20; // 20 min (strictly within 30m fresh / 90m SWR server playUrlCache TTL)
const MAX_WARMED_KEYS = 100;
const KNOWN_VIDEO_CDN_ORIGIN = "https://cdn.jeliostarrdev.qzz.io";

const warmedTargets = new Map<string, number>();
const preconnectedOrigins = new Set<string>();
let hlsModulePromise: Promise<typeof Hls> | null = null;

/** Eagerly loads and caches the `hls.js` module so VideoPlayer can attach immediately on mount. */
export function preloadHlsLibrary(): Promise<typeof Hls> {
  if (!hlsModulePromise) {
    hlsModulePromise = import("hls.js")
      .then((mod) => mod.default)
      .catch((err) => {
        hlsModulePromise = null;
        throw err;
      });
  }
  return hlsModulePromise;
}

/** Opens DNS + TCP + TLS early to a safe public HTTPS media CDN origin. */
export function preconnectMediaOrigin(
  originOrUrl: string | null | undefined,
  options?: { cors?: boolean },
): void {
  if (typeof document === "undefined" || !originOrUrl) return;
  let origin: string;
  try {
    const parsed = new URL(originOrUrl);
    if (parsed.protocol !== "https:") return;
    origin = parsed.origin;
  } catch {
    return;
  }

  if (preconnectedOrigins.has(origin)) return;
  preconnectedOrigins.add(origin);

  try {
    const head = document.head;
    if (!head) return;

    const preconnect = document.createElement("link");
    preconnect.rel = "preconnect";
    preconnect.href = origin;
    // Match the browser's connection pool: non-CORS for standard <video> MP4s, anonymous CORS for HLS/fetch
    if (options?.cors) {
      preconnect.crossOrigin = "anonymous";
    }
    head.appendChild(preconnect);

    const dnsPrefetch = document.createElement("link");
    dnsPrefetch.rel = "dns-prefetch";
    dnsPrefetch.href = origin;
    head.appendChild(dnsPrefetch);
  } catch {
    // Ignore DOM insertion errors in non-standard environments
  }
}

/** Pre-opens DNS + TCP + TLS to the primary YoCinema video CDN before stream resolution completes. */
export function preconnectKnownVideoCdn(): void {
  preconnectMediaOrigin(KNOWN_VIDEO_CDN_ORIGIN);
}

function shouldWarm(key: string): boolean {
  const now = Date.now();
  const expiresAt = warmedTargets.get(key);
  if (expiresAt && now < expiresAt) return false;
  if (warmedTargets.size >= MAX_WARMED_KEYS) {
    const oldest = warmedTargets.keys().next().value;
    if (oldest !== undefined) warmedTargets.delete(oldest);
  }
  warmedTargets.set(key, now + WARM_TTL_MS);
  return true;
}

function runWarm(
  key: string,
  payload: { movieId: string } | { episodeId: string },
): void {
  if (typeof window === "undefined") return;
  preconnectKnownVideoCdn();
  if (!shouldWarm(key)) return;

  void warmStreamSource({ data: payload })
    .then((res) => {
      if (res?.preconnectOrigin) {
        preconnectMediaOrigin(res.preconnectOrigin, { cors: Boolean(res.isHls) });
      }
      if (res?.isHls) {
        void preloadHlsLibrary().catch(() => {});
      }
    })
    .catch(() => {
      // Allow retry on next hover/view if warming failed transiently
      warmedTargets.delete(key);
    });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function warmMovieStream(movieId: string | null | undefined): void {
  if (!movieId || !UUID_RE.test(movieId)) return;
  runWarm(`movie:${movieId}`, { movieId });
}

export function warmEpisodeStream(episodeId: string | null | undefined): void {
  if (!episodeId || !UUID_RE.test(episodeId)) return;
  runWarm(`episode:${episodeId}`, { episodeId });
}

/** Pre-warms a Non-Translated / Nollywood (Axis) stream on detail view so clicking Watch starts immediately. */
export function warmAxisStream(params: {
  detailPath: string | null | undefined;
  type: "movie" | "tv";
  season?: number | undefined;
  episode?: number | undefined;
}): void {
  if (typeof window === "undefined") return;
  const cleanPath = params.detailPath?.trim();
  if (!cleanPath) return;
  preconnectKnownVideoCdn();
  const key =
    params.type === "tv"
      ? `axis:tv:${cleanPath}:s${params.season ?? 1}e${params.episode ?? 1}`
      : `axis:movie:${cleanPath}`;
  if (!shouldWarm(key)) return;

  void warmAxisStreamFn({
    data: {
      detailPath: cleanPath,
      type: params.type,
      ...(params.type === "tv"
        ? { season: params.season ?? 1, episode: params.episode ?? 1 }
        : {}),
    },
  })
    .then((res) => {
      if (res?.preconnectOrigin) {
        preconnectMediaOrigin(res.preconnectOrigin);
      }
    })
    .catch(() => {
      warmedTargets.delete(key);
    });
}

/** Exposed for unit tests to reset in-memory client warm tracking cleanly. */
export function resetStreamWarmState(): void {
  warmedTargets.clear();
  preconnectedOrigins.clear();
}
