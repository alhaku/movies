// Server-only Cloudflare Image Resizing helper utility, Worker IMAGES binding bridge,
// and bounded LRU+TTL caching wrapper for fast, low-bandwidth mobile & web catalog rendering.
// Never import this module into browser bundles.

import {
  isCdnEligiblePath,
  isCloudflareResizableImageUrl,
  stripCloudflareImagePrefix,
} from "./cdn";
import {
  getBunnyCdnOriginServer,
  getServerEnv,
  isCloudflareImageResizingEnabledServer,
} from "./env.server";
import { getMobileRequestOrigin, resolveMobileAssetUrl } from "./mobile-auth.server";

export type CloudflareImageVariant =
  | "poster"
  | "poster_lg"
  | "banner"
  | "backdrop"
  | "thumbnail"
  | "avatar";

export type CloudflareImagePresetConfig = {
  width: number;
  height?: number;
  quality: number;
  fit: "cover" | "scale-down" | "contain";
  format: "auto" | "avif" | "webp";
};

/**
 * Curated mobile & web image optimization presets tuned to minimize mobile catalog bandwidth
 * while preserving crisp poster/banner detail on high-DPI phones and Android TV screens.
 */
export const CLOUDFLARE_IMAGE_PRESETS: Record<CloudflareImageVariant, CloudflareImagePresetConfig> =
  {
    poster: { width: 360, quality: 78, fit: "cover", format: "auto" },
    poster_lg: { width: 540, quality: 80, fit: "cover", format: "auto" },
    banner: { width: 960, quality: 80, fit: "cover", format: "auto" },
    backdrop: { width: 960, quality: 80, fit: "cover", format: "auto" },
    thumbnail: { width: 420, quality: 78, fit: "cover", format: "auto" },
    avatar: { width: 160, quality: 80, fit: "cover", format: "auto" },
  };

/** Minimal structural type for the Cloudflare Workers `IMAGES` binding (`wrangler.jsonc`). */
export type CloudflareImagesTransformInput = {
  width?: number;
  height?: number;
  fit?: "scale-down" | "contain" | "cover" | "crop" | "pad";
  quality?: number;
};

export type CloudflareImagesOutputOptions = {
  format: "image/avif" | "image/webp" | "image/jpeg" | "image/png";
  quality?: number;
};

export type CloudflareImagesTransformBuilder = {
  transform: (options: CloudflareImagesTransformInput) => CloudflareImagesTransformBuilder;
  output: (options: CloudflareImagesOutputOptions) => Promise<{
    response: () => Response;
    image: () => ReadableStream<Uint8Array>;
    contentType: () => string;
  }>;
};

export type CloudflareImagesBinding = {
  input: (stream: ReadableStream<Uint8Array>) => CloudflareImagesTransformBuilder;
  info?: (stream: ReadableStream<Uint8Array>) => Promise<Record<string, unknown>>;
};

export type CloudflareImageCacheStats = {
  hits: number;
  misses: number;
  size: number;
  maxEntries: number;
  hitRate: number;
};

type CachedUrlEntry = {
  value: string;
  expiresAtMs: number;
};

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|::1|\[::1\]|0\.0\.0\.0|10\.0\.2\.2|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

const CF_IMAGE_CACHE_MAX_ENTRIES = 4_000;
const CF_IMAGE_CACHE_TTL_MS = 15 * 60_000;

const globalCfImageState = globalThis as unknown as {
  __msCloudflareImagesBinding?: CloudflareImagesBinding | null;
  __msCloudflareImageUrlCache?: CloudflareImageUrlCache;
};

function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return !host || !host.includes(".") || PRIVATE_OR_LOCAL_HOST_RE.test(host) || host.endsWith(".local");
}

function normalizePublicHttpsOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, "").replace(/\/+$/, "");
  if (!cleaned) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned) && !/^https:\/\//i.test(cleaned)) {
    return null;
  }
  const candidate = /^https:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (isLocalOrPrivateHost(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Captures the Cloudflare Workers `IMAGES` binding (`wrangler.jsonc` -> `"images": { "binding": "IMAGES" }`)
 * from the Worker `env` object once per request lifecycle.
 */
export function hydrateCloudflareImagesBinding(env: unknown): CloudflareImagesBinding | null {
  if (!env || typeof env !== "object") return globalCfImageState.__msCloudflareImagesBinding ?? null;
  const candidate = (env as Record<string, unknown>)["IMAGES"];
  if (
    candidate &&
    typeof candidate === "object" &&
    typeof (candidate as { input?: unknown }).input === "function"
  ) {
    globalCfImageState.__msCloudflareImagesBinding = candidate as CloudflareImagesBinding;
    return globalCfImageState.__msCloudflareImagesBinding;
  }
  return globalCfImageState.__msCloudflareImagesBinding ?? null;
}

/** Returns the active Cloudflare Workers `IMAGES` binding if running on Cloudflare Workers. */
export function getCloudflareImagesBinding(): CloudflareImagesBinding | null {
  return globalCfImageState.__msCloudflareImagesBinding ?? null;
}

/** Test-only helper to inject or clear a mock Cloudflare Workers `IMAGES` binding. */
export function setCloudflareImagesBindingForTests(binding: CloudflareImagesBinding | null): void {
  globalCfImageState.__msCloudflareImagesBinding = binding;
}

/**
 * Uses the Cloudflare Workers `IMAGES` binding (when available) to optimize an image stream
 * into WebP/AVIF at the edge. Returns `null` when the binding is unavailable or transform fails,
 * allowing callers to fall back cleanly to the origin image stream.
 */
export async function optimizeImageStreamWithBinding(
  source: ReadableStream<Uint8Array>,
  variant: CloudflareImageVariant,
  options?: {
    acceptHeader?: string | null;
    width?: number;
    quality?: number;
  },
): Promise<Response | null> {
  const binding = getCloudflareImagesBinding();
  if (!binding) return null;

  const preset = CLOUDFLARE_IMAGE_PRESETS[variant];
  const width = Math.max(64, Math.min(2400, Math.round(options?.width ?? preset.width)));
  const quality = Math.max(40, Math.min(95, Math.round(options?.quality ?? preset.quality)));
  const accept = (options?.acceptHeader ?? "").toLowerCase();
  const format: CloudflareImagesOutputOptions["format"] = accept.includes("image/avif")
    ? "image/avif"
    : "image/webp";

  try {
    const result = await binding
      .input(source)
      .transform({
        width,
        fit: preset.fit,
      })
      .output({
        format,
        quality,
      });

    const transformed = result.response();
    const headers = new Headers(transformed.headers);
    headers.set("Cache-Control", "public, max-age=2592000, stale-while-revalidate=86400");
    headers.set("CDN-Cache-Control", "public, max-age=2592000, stale-while-revalidate=86400");
    headers.set("Vary", "Accept");
    headers.set("X-Image-Optimized", "cloudflare-images");
    return new Response(transformed.body, {
      status: transformed.status,
      headers,
    });
  } catch {
    return null;
  }
}

/**
 * Bounded LRU + TTL cache for transformed Cloudflare Image Resizing URLs.
 * Prevents repeated URL parsing, validation, and string allocations across
 * mobile catalog feeds, paginated browse endpoints, and search results.
 */
export class CloudflareImageUrlCache {
  private readonly store = new Map<string, CachedUrlEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private hits = 0;
  private misses = 0;

  constructor(options?: { maxEntries?: number; ttlMs?: number }) {
    this.maxEntries = Math.max(64, Math.floor(options?.maxEntries ?? CF_IMAGE_CACHE_MAX_ENTRIES));
    this.ttlMs = Math.max(5_000, Math.floor(options?.ttlMs ?? CF_IMAGE_CACHE_TTL_MS));
  }

  get(key: string): string | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (Date.now() >= entry.expiresAtMs) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }
    // Refresh LRU order on hit
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: string): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAtMs: Date.now() + this.ttlMs,
    });
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }

  getStats(): CloudflareImageCacheStats {
    const total = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      size: this.store.size,
      maxEntries: this.maxEntries,
      hitRate: total > 0 ? Number((this.hits / total).toFixed(4)) : 0,
    };
  }
}

function getSharedUrlCache(): CloudflareImageUrlCache {
  if (!globalCfImageState.__msCloudflareImageUrlCache) {
    globalCfImageState.__msCloudflareImageUrlCache = new CloudflareImageUrlCache();
  }
  return globalCfImageState.__msCloudflareImageUrlCache;
}

export function getCloudflareImageCacheStats(): CloudflareImageCacheStats {
  return getSharedUrlCache().getStats();
}

export function clearCloudflareImageUrlCache(): void {
  getSharedUrlCache().clear();
}

/**
 * Resolves the Cloudflare zone origin used to serve `/cdn-cgi/image/...` URLs.
 * Prefers `CLOUDFLARE_IMAGE_RESIZING_ORIGIN` if configured, otherwise uses the
 * public HTTPS origin of the incoming request (never local/private origins).
 */
export function resolveCloudflareImageOrigin(
  requestOrOrigin: Request | string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const configuredOrigin = normalizePublicHttpsOrigin(
    getServerEnv("CLOUDFLARE_IMAGE_RESIZING_ORIGIN", env),
  );
  if (configuredOrigin) return configuredOrigin;

  if (!requestOrOrigin) return null;
  const rawOrigin =
    typeof requestOrOrigin === "string"
      ? requestOrOrigin
      : getMobileRequestOrigin(requestOrOrigin);
  return normalizePublicHttpsOrigin(rawOrigin);
}

/**
 * Returns true when server-side Cloudflare Image Resizing URL wrapping is active for this request.
 * Activates when `CLOUDFLARE_IMAGE_RESIZING=true` (or the Worker `IMAGES` binding is bound)
 * AND a valid public HTTPS origin is available.
 */
export function isCloudflareImageOptimizationActive(
  requestOrOrigin?: Request | string | null,
  options?: {
    enabled?: boolean;
    env?: Record<string, string | undefined>;
  },
): boolean {
  const env = options?.env ?? process.env;
  const enabled =
    typeof options?.enabled === "boolean"
      ? options.enabled
      : isCloudflareImageResizingEnabledServer(env) || Boolean(getCloudflareImagesBinding());
  if (!enabled) return false;
  if (!requestOrOrigin) return true;
  return resolveCloudflareImageOrigin(requestOrOrigin, env) !== null;
}

/**
 * Validates that a source URL is safe to pass through Cloudflare Image Resizing.
 * Blocks non-HTTPS external schemes, credentials, traversal, private/loopback/link-local hosts,
 * SVGs, private API/video/download routes, and already-wrapped `/cdn-cgi/image/` URLs.
 */
export function isSafeCloudflareImageSource(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2_048) return false;
  if (trimmed.includes("/cdn-cgi/image/")) return false;
  if (/^(?:data:|blob:|javascript:|vbscript:|file:)/i.test(trimmed)) return false;

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return isCdnEligiblePath(trimmed) && !trimmed.toLowerCase().endsWith(".svg");
  }

  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") return false;
      if (parsed.username || parsed.password) return false;
      if (isLocalOrPrivateHost(parsed.hostname)) return false;
      if (parsed.pathname.includes("..")) return false;
      if (parsed.pathname.toLowerCase().endsWith(".svg")) return false;
      // Never wrap private/video/download API routes on any origin
      if (
        /^\/api\/(?:mobile\/|auth|download|yocinema\/(?:play|download)|munowatch\/(?:play|download)|preview\/|movies\/|cron\/|admin\/)/i.test(
          parsed.pathname,
        )
      ) {
        return false;
      }
      return isCloudflareResizableImageUrl(trimmed);
    } catch {
      return false;
    }
  }

  return false;
}

export type ResolveCachedCloudflareImageOptions = {
  width?: number;
  quality?: number;
  fit?: "cover" | "scale-down" | "contain";
  format?: "auto" | "avif" | "webp";
  dpr?: number;
  enabled?: boolean;
  env?: Record<string, string | undefined>;
};

/**
 * Caching wrapper around Cloudflare Image Resizing for mobile and server catalog responses.
 * - Returns a memoized absolute Cloudflare `/cdn-cgi/image/...` URL for posters, banners,
 *   backdrops, thumbnails, and avatars when Cloudflare Image Resizing is enabled on a public HTTPS host.
 * - Falls back safely to `resolveMobileAssetUrl(rawUrl, request)` (or normalized direct URL)
 *   when disabled, on localhost/emulator, or for unsafe/ineligible URLs.
 * - Never double-wraps `/cdn-cgi/image/` URLs and never rewrites video/trailer/stream URLs.
 */
export function resolveCachedCloudflareImageUrl(
  rawUrl: string | null | undefined,
  request: Request,
  variant: CloudflareImageVariant = "poster",
  options?: ResolveCachedCloudflareImageOptions,
): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  // Reject dangerous schemes immediately (never pass javascript:/data:/blob: into responses)
  if (/^(?:javascript:|vbscript:|data:|blob:|file:)/i.test(trimmed)) {
    return "";
  }

  const env = options?.env ?? process.env;
  const preset = CLOUDFLARE_IMAGE_PRESETS[variant];
  const width = Math.max(64, Math.min(2400, Math.round(options?.width ?? preset.width)));
  const quality = Math.max(40, Math.min(95, Math.round(options?.quality ?? preset.quality)));
  const fit = options?.fit ?? preset.fit;
  const format = options?.format ?? preset.format;
  const dpr = options?.dpr && options.dpr > 1 ? Math.min(3, Math.round(options.dpr)) : 1;

  const cfOrigin = resolveCloudflareImageOrigin(request, env);
  const cfEnabled =
    cfOrigin !== null &&
    (typeof options?.enabled === "boolean"
      ? options.enabled
      : isCloudflareImageResizingEnabledServer(env) || Boolean(getCloudflareImagesBinding()));
  const cdnOrigin = getBunnyCdnOriginServer(env) ?? "";
  const reqOrigin = getMobileRequestOrigin(request);

  const cacheKey = `${cfEnabled ? "1" : "0"}|${cfOrigin ?? ""}|${reqOrigin}|${cdnOrigin}|${variant}|${width}|${quality}|${fit}|${format}|${dpr}|${trimmed}`;
  const cache = getSharedUrlCache();
  const cached = cache.get(cacheKey);
  if (cached !== null) {
    return cached;
  }

  let resolved: string;

  // Avoid double-wrapping already transformed Cloudflare image URLs
  if (trimmed.includes("/cdn-cgi/image/")) {
    resolved = trimmed.startsWith("/") ? `${reqOrigin}${trimmed}` : trimmed;
  } else if (cfEnabled && cfOrigin && isSafeCloudflareImageSource(trimmed)) {
    const directives = [
      `width=${width}`,
      `quality=${quality}`,
      `format=${format}`,
      `fit=${fit}`,
      "metadata=none",
      "onerror=redirect",
    ];
    if (dpr > 1) {
      directives.push(`dpr=${dpr}`);
    }

    // For same-origin relative paths (/images/..., /api/yocinema/image..., /api/yocinema-axis/poster...)
    // keep the path relative to the Cloudflare zone origin unless a separate Bunny CDN origin is set.
    const unwrapped = stripCloudflareImagePrefix(trimmed);
    const sourcePart = unwrapped.startsWith("/")
      ? unwrapped.slice(1)
      : unwrapped;
    resolved = `${cfOrigin}/cdn-cgi/image/${directives.join(",")}/${sourcePart}`;
  } else {
    resolved = resolveMobileAssetUrl(trimmed, request);
  }

  cache.set(cacheKey, resolved);
  return resolved;
}

/**
 * Convenience helper returning a deterministic cache key token for catalog endpoint caches
 * so toggling `CLOUDFLARE_IMAGE_RESIZING` or `CLOUDFLARE_IMAGE_RESIZING_ORIGIN` never serves
 * stale unoptimized/optimized image URLs.
 */
export function getCloudflareImageCacheVariantKey(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  const active = isCloudflareImageOptimizationActive(request, { env });
  if (!active) return "cf0";
  const cfOrigin = resolveCloudflareImageOrigin(request, env) ?? "";
  return `cf1:${cfOrigin}`;
}
