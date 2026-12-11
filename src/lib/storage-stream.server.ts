// Server-side Supabase Storage streaming optimization & concurrent-viewer request coalescing:
// 1. Coalesces and caches Supabase Storage signed URLs into quantized TTL buckets so N concurrent
//    authorized users watching the same movie trigger 1 `createSignedUrl` API call (not N) AND
//    receive the identical signed CDN URL so Supabase Smart CDN / Cloudflare serves bytes from edge cache.
// 2. Supports optional safe CDN origin rewriting via server-only `SUPABASE_STORAGE_CDN_URL` without
//    ever exposing `SUPABASE_SERVICE_ROLE_KEY`, while automatically providing the direct Storage URL as fallback.
// 3. Caches immutable/slow-changing movie & episode `media_sources` metadata with in-flight deduplication
//    so simultaneous viewers do not trigger duplicate Postgres queries (per-user auth, subscription,
//    preview allowance, and watch_history STILL run live per user on every request).
// 4. Provides SSRF-hardened HTTP 206 Range + Cache-Control + MP4 Fast Start (`moov`-before-`mdat`) probing.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { ServerSwrCache, playUrlCache } from "./cache.server";
import { isSafePublicStreamUrl } from "./direct-cdn";
import { getServerEnv } from "./env.server";
import { inspectMp4BoxesFromBuffer, type Mp4FastStartInspection } from "./mp4-faststart";
import { FREE_PREVIEW_SECONDS } from "./subscription-rules";

export const PAID_STORAGE_SIGNED_TTL_SECONDS = 60 * 30; // 30 minutes
export const PAID_STORAGE_CACHE_MS = 1000 * 60 * 20; // Reuse shared signed URL for 20m (10m safety buffer)
export const PREVIEW_STORAGE_SIGNED_TTL_SECONDS = FREE_PREVIEW_SECONDS + 180; // 33 minutes (covers full 30m preview + buffer)
export const PREVIEW_STORAGE_CACHE_MS = 1000 * 60 * 15; // Reuse shared preview signed URL for 15m
export const MEDIA_SOURCE_META_TTL_MS = 60_000; // 60s shared metadata cache for hot movies

const globalStorageCaches = globalThis as unknown as {
  __msStorageSignedUrlCache?: ServerSwrCache;
};

/**
 * Server-only, non-distributed in-memory cache for quantized Supabase Storage signed URLs.
 * SECURITY: Never returned to clients without first passing per-request auth & entitlement verification.
 */
export const storageSignedUrlCache = (globalStorageCaches.__msStorageSignedUrlCache ??=
  new ServerSwrCache({
    maxEntries: 1000,
    maxBytes: 4 * 1024 * 1024,
    namespace: "ms:storage-signed",
    allowDistributed: false,
  }));

export type ResolvedStorageStreamUrl = {
  /** Primary direct playback URL (custom CDN if configured, otherwise direct Supabase Storage signed URL). */
  url: string;
  /** Direct Supabase Storage fallback URL when a custom CDN origin rewrite is active. */
  fallbackUrl: string | null;
  cdnDomain: string | null;
  expiresAt: string;
  cacheBucket: "premium" | "preview";
  ttlSeconds: number;
};

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|::1|\[::1\]|0\.0\.0\.0|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

/**
 * Validates optional server-only `SUPABASE_STORAGE_CDN_URL` (e.g. a Cloudflare Pull Zone or custom
 * CDN hostname fronting Supabase Storage `/storage/v1/object/*` with Byte-Range caching).
 */
export function normalizeStorageCdnOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, "").replace(/\/+$/, "");
  if (!cleaned) return null;
  const candidate = /^https:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".") || PRIVATE_OR_LOCAL_HOST_RE.test(host) || host.endsWith(".local")) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Rewrites a Supabase Storage `/storage/v1/object/(sign|public)/...` URL to an optional safe CDN origin
 * while keeping the exact path and `?token=` query string intact. Returns `{ primary, fallback }`.
 */
export function applySafeStorageCdnOrigin(
  directStorageUrl: string,
  cdnOriginOverride?: string | null,
): { primary: string; fallback: string | null; cdnDomain: string | null } {
  const cdnOrigin =
    cdnOriginOverride !== undefined
      ? normalizeStorageCdnOrigin(cdnOriginOverride)
      : normalizeStorageCdnOrigin(getServerEnv("SUPABASE_STORAGE_CDN_URL"));

  let directDomain: string | null = null;
  try {
    const parsed = new URL(directStorageUrl);
    directDomain = parsed.hostname.toLowerCase();

    if (
      cdnOrigin &&
      parsed.origin !== cdnOrigin &&
      /^\/storage\/v1\/object\/(?:sign|public)\//.test(parsed.pathname)
    ) {
      const cdnUrl = `${cdnOrigin}${parsed.pathname}${parsed.search}`;
      return {
        primary: cdnUrl,
        fallback: directStorageUrl,
        cdnDomain: new URL(cdnOrigin).hostname.toLowerCase(),
      };
    }
  } catch {
    return { primary: directStorageUrl, fallback: null, cdnDomain: null };
  }

  return { primary: directStorageUrl, fallback: null, cdnDomain: directDomain };
}

/**
 * Resolves a direct Supabase Storage streaming URL for an already-authorized viewer.
 *
 * Concurrency & CDN optimization:
 * - Multiple concurrent premium viewers watching the same `videoPath` share a single cached signed URL
 *   within a 20-minute window (signed for 30m), eliminating duplicate `createSignedUrl` API calls AND
 *   maximizing Supabase Smart CDN / Cloudflare Byte-Range edge cache hits.
 * - Free-preview viewers use a separate short-lived shared bucket (5m signed / 2m cached); the 2-minute
 *   viewing cap remains strictly enforced by server-verified `previewHeartbeat` and `VideoPlayer`.
 */
export async function resolveSupabaseStorageStreamUrl(params: {
  videoPath: string;
  isPremium: boolean;
  previewRemainingSeconds?: number | null;
  forceRefresh?: boolean;
  bucket?: string;
}): Promise<ResolvedStorageStreamUrl | null> {
  const cleanPath = params.videoPath.trim();
  if (!cleanPath) return null;

  const bucket = params.bucket ?? "videos";
  const cacheBucket: "premium" | "preview" = params.isPremium ? "premium" : "preview";
  const ttlSeconds = params.isPremium
    ? PAID_STORAGE_SIGNED_TTL_SECONDS
    : Math.max(
        60,
        Math.min(
          PREVIEW_STORAGE_SIGNED_TTL_SECONDS,
          (params.previewRemainingSeconds ?? FREE_PREVIEW_SECONDS) + 180,
        ),
      );
  const cacheTtlMs = params.isPremium ? PAID_STORAGE_CACHE_MS : PREVIEW_STORAGE_CACHE_MS;
  const cacheKey = `storage:${bucket}:${cacheBucket}:${cleanPath}`;

  if (params.forceRefresh) {
    storageSignedUrlCache.invalidate(cacheKey);
  }

  type CachedSigned = {
    signedUrl: string;
    expiresAt: string;
    ttlSeconds: number;
  };

  const entry = await storageSignedUrlCache.getOrLoad<CachedSigned | null>(
    cacheKey,
    async () => {
      const { data, error } = await supabaseAdmin.storage
        .from(bucket)
        .createSignedUrl(cleanPath, ttlSeconds);
      if (error || !data?.signedUrl) {
        return null;
      }
      return {
        signedUrl: data.signedUrl,
        expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
        ttlSeconds,
      };
    },
    {
      ttlMs: cacheTtlMs,
      // Zero stale window so an expiring signed URL is never served past its fresh safety margin
      staleTtlMs: 0,
      allowDistributed: false,
    },
  );

  if (!entry?.signedUrl) {
    // Do not retain negative misses in cache
    storageSignedUrlCache.invalidate(cacheKey);
    return null;
  }

  const routed = applySafeStorageCdnOrigin(entry.signedUrl);
  return {
    url: routed.primary,
    fallbackUrl: routed.fallback,
    cdnDomain: routed.cdnDomain,
    expiresAt: entry.expiresAt,
    cacheBucket,
    ttlSeconds: entry.ttlSeconds,
  };
}

export type CachedMediaSourceRow = Database["public"]["Tables"]["media_sources"]["Row"] & {
  munowatch_movie_id?: string | null;
  munowatch_series_code?: string | null;
};

export type CachedMovieStreamBundle = {
  movie: {
    id: string;
    published: boolean | null;
    slug: string | null;
    yocinema_id: string | null;
    munowatch_id?: string | null;
    munowatch_series_code?: string | null;
    title?: string | null;
    vj_name?: string | null;
    playback_url?: string | null;
    external_movie_id?: string | null;
  } | null;
  mediaSource: CachedMediaSourceRow | null;
};

export type CachedEpisodeStreamBundle = {
  episode: {
    id: string;
    season_number: number | null;
    episode_number: number | null;
    munowatch_episode_id?: string | null;
    munowatch_series_code?: string | null;
    series: {
      published?: boolean | null;
      yocinema_id?: string | null;
      munowatch_series_code?: string | null;
    } | null;
  } | null;
  mediaSource: CachedMediaSourceRow | null;
};

/**
 * Coalesces `movies` + `media_sources` DB lookups across concurrent users watching the same movie.
 * Reduces 100 simultaneous Play requests from 200 Postgres reads down to 2 reads per 60 seconds.
 */
export async function loadCachedMovieStreamBundleById(
  movieId: string,
  forceRefresh = false,
): Promise<CachedMovieStreamBundle> {
  const key = `stream-meta:v2:movie:id:${movieId}`;
  if (forceRefresh) playUrlCache.invalidate(key);

  return playUrlCache.getOrLoad(
    key,
    async () => {
      const [movieRes, mediaRes] = await Promise.all([
        supabaseAdmin
          .from("movies")
          .select("id, published, slug, yocinema_id, title, vj_name")
          .eq("id", movieId)
          .maybeSingle(),
        supabaseAdmin.from("media_sources").select("*").eq("movie_id", movieId).maybeSingle(),
      ]);
      return {
        movie: (movieRes.data as CachedMovieStreamBundle["movie"]) ?? null,
        mediaSource: (mediaRes.data as CachedMediaSourceRow | null) ?? null,
      };
    },
    { ttlMs: MEDIA_SOURCE_META_TTL_MS, staleTtlMs: 30_000, allowDistributed: false },
  );
}

/**
 * Coalesces `movies` (by slug) + `media_sources` DB lookups across concurrent users.
 */
export async function loadCachedMovieStreamBundleBySlug(
  slug: string,
  forceRefresh = false,
): Promise<CachedMovieStreamBundle> {
  const key = `stream-meta:v2:movie:slug:${slug}`;
  if (forceRefresh) playUrlCache.invalidate(key);

  return playUrlCache.getOrLoad(
    key,
    async () => {
      const { data: slugMovie } = await supabaseAdmin
        .from("movies")
        .select("id, published, slug, yocinema_id, title, vj_name")
        .eq("slug", slug)
        .maybeSingle();
      if (!slugMovie) {
        return { movie: null, mediaSource: null };
      }
      const { data: mediaRow } = await supabaseAdmin
        .from("media_sources")
        .select("*")
        .eq("movie_id", slugMovie.id)
        .maybeSingle();
      return {
        movie: slugMovie as CachedMovieStreamBundle["movie"],
        mediaSource: (mediaRow as CachedMediaSourceRow | null) ?? null,
      };
    },
    { ttlMs: MEDIA_SOURCE_META_TTL_MS, staleTtlMs: 30_000, allowDistributed: false },
  );
}

/**
 * Coalesces `episodes` + `series` + `media_sources` DB lookups across concurrent viewers.
 */
export async function loadCachedEpisodeStreamBundle(
  episodeId: string,
  forceRefresh = false,
): Promise<CachedEpisodeStreamBundle> {
  const key = `stream-meta:episode:id:${episodeId}`;
  if (forceRefresh) playUrlCache.invalidate(key);

  return playUrlCache.getOrLoad(
    key,
    async () => {
      const [epRes, mediaRes] = await Promise.all([
        supabaseAdmin
          .from("episodes")
          .select("id, season_number, episode_number, series(published, yocinema_id)")
          .eq("id", episodeId)
          .maybeSingle(),
        supabaseAdmin.from("media_sources").select("*").eq("episode_id", episodeId).maybeSingle(),
      ]);
      return {
        episode: (epRes.data as CachedEpisodeStreamBundle["episode"]) ?? null,
        mediaSource: (mediaRes.data as CachedMediaSourceRow | null) ?? null,
      };
    },
    { ttlMs: MEDIA_SOURCE_META_TTL_MS, staleTtlMs: 30_000, allowDistributed: false },
  );
}

/** Invalidates cached stream metadata & signed Storage URLs after admin edits. */
export function invalidateStreamMediaCaches(opts?: {
  movieId?: string;
  slug?: string;
  episodeId?: string;
  videoPath?: string;
}): void {
  if (!opts) {
    playUrlCache.invalidatePrefix("stream-meta:");
    storageSignedUrlCache.clear();
    return;
  }
  if (opts.movieId) playUrlCache.invalidate(`stream-meta:movie:id:${opts.movieId}`);
  if (opts.slug) playUrlCache.invalidate(`stream-meta:movie:slug:${opts.slug}`);
  if (opts.episodeId) playUrlCache.invalidate(`stream-meta:episode:id:${opts.episodeId}`);
  if (opts.videoPath) {
    storageSignedUrlCache.invalidate(`storage:videos:premium:${opts.videoPath}`);
    storageSignedUrlCache.invalidate(`storage:videos:preview:${opts.videoPath}`);
  }
}

export type RemoteMp4StreamingProbe = {
  ok: boolean;
  status: number;
  ttfbMs: number;
  supportsRangeRequests: boolean;
  acceptRanges: string | null;
  contentRange: string | null;
  contentType: string | null;
  cacheControl: string | null;
  totalBytes: number | null;
  bytesRead: number;
  mp4: Mp4FastStartInspection | null;
  error?: string;
};

/**
 * Probes a direct MP4 URL with a lightweight 64 KB Byte-Range request (`Range: bytes=0-65535`)
 * to verify HTTP 206 Partial Content, Cache-Control, TTFB, and MP4 Fast Start (`moov` before `mdat`).
 */
function isStrictPublicHttpsProbeUrl(raw: string): boolean {
  if (!isSafePublicStreamUrl(raw)) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".") || PRIVATE_OR_LOCAL_HOST_RE.test(host) || host.endsWith(".local")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function probeRemoteMp4StreamingHealth(
  url: string,
  timeoutMs = 8000,
): Promise<RemoteMp4StreamingProbe> {
  if (!isStrictPublicHttpsProbeUrl(url)) {
    return {
      ok: false,
      status: 0,
      ttfbMs: 0,
      supportsRangeRequests: false,
      acceptRanges: null,
      contentRange: null,
      contentType: null,
      cacheControl: null,
      totalBytes: null,
      bytesRead: 0,
      mp4: null,
      error: "URL is not a safe public HTTPS stream URL.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Range: "bytes=0-65535",
        Accept: "*/*",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    const ttfbMs = Math.max(0, Date.now() - startedAt);
    const acceptRanges = res.headers.get("accept-ranges");
    const contentRange = res.headers.get("content-range");
    const contentType = res.headers.get("content-type");
    const cacheControl = res.headers.get("cache-control");

    let totalBytes: number | null = null;
    if (contentRange) {
      const m = /\/(\d+)$/.exec(contentRange);
      if (m?.[1]) totalBytes = Number(m[1]);
    } else {
      const cl = res.headers.get("content-length");
      if (cl && /^\d+$/.test(cl)) totalBytes = Number(cl);
    }

    const supportsRangeRequests =
      res.status === 206 ||
      Boolean(acceptRanges && acceptRanges.toLowerCase().includes("bytes"));

    // Read at most 64 KB so a server that ignores Range headers (HTTP 200) never downloads the full movie
    let bytesRead = 0;
    const chunks: Uint8Array[] = [];
    const reader = res.body?.getReader();
    if (reader) {
      try {
        while (bytesRead < 65_536) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = 65_536 - bytesRead;
          const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          chunks.push(slice);
          bytesRead += slice.byteLength;
          if (bytesRead >= 65_536) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      } catch {
        // Ignore stream cancellation error
      }
    }

    const combined = new Uint8Array(bytesRead);
    let pos = 0;
    for (const c of chunks) {
      combined.set(c, pos);
      pos += c.byteLength;
    }

    const mp4 = bytesRead >= 16 ? inspectMp4BoxesFromBuffer(combined, totalBytes ?? undefined) : null;

    return {
      ok: res.status === 206 || res.status === 200,
      status: res.status,
      ttfbMs,
      supportsRangeRequests,
      acceptRanges,
      contentRange,
      contentType,
      cacheControl,
      totalBytes,
      bytesRead,
      mp4,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ttfbMs: Math.max(0, Date.now() - startedAt),
      supportsRangeRequests: false,
      acceptRanges: null,
      contentRange: null,
      contentType: null,
      cacheControl: null,
      totalBytes: null,
      bytesRead: 0,
      mp4: null,
      error: err instanceof Error ? err.message : "Probe request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}
