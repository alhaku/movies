import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { imageProxyCache, matchesIfNoneMatch } from "@/lib/cache.server";
import { isAbortError } from "@/lib/error-capture";
import {
  fetchYocinemaAsset,
  isAllowedYocinemaImagePath,
  isPermanentPublicImageUrl,
  resolveYocinemaAssetHop1,
} from "@/lib/yocinema.server";

type CachedImage =
  | {
      kind: "redirect";
      location: string;
    }
  | {
      kind: "bytes";
      body: ArrayBuffer;
      contentType: string;
      etag: string;
    };

const MAX_CACHEABLE_IMAGE_BYTES = 512 * 1024; // 512 KB cap per hot poster
const REDIRECT_TTL_MS = 1000 * 60 * 60 * 6; // 6h fresh in-memory
const REDIRECT_STALE_MS = 1000 * 60 * 60 * 24; // 24h stale-while-revalidate
const MAX_CONCURRENT_UPSTREAM = 8;

let activeUpstream = 0;
const upstreamQueue: Array<() => void> = [];

async function withUpstreamSlot<T>(fn: () => Promise<T>): Promise<T> {
  const isWorkersRuntime =
    typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
  if (isWorkersRuntime) return fn();

  if (activeUpstream >= MAX_CONCURRENT_UPSTREAM) {
    await new Promise<void>((resolve) => upstreamQueue.push(resolve));
  }
  activeUpstream++;
  try {
    return await fn();
  } finally {
    activeUpstream--;
    const next = upstreamQueue.shift();
    if (next) next();
  }
}

const persistedPaths = new Set<string>();

/**
 * Opportunistically persists resolved permanent public CDN URLs (e.g. image.tmdb.org,
 * pbcdnw.aoneroom.com) back to Supabase on Node.js so subsequent page loads, Vercel cold
 * starts, Cloudflare Workers isolates, and Android app sessions load posters directly in ~80ms.
 */
function persistDirectPosterUrlIfEligible(apiPath: string, cdnUrl: string): void {
  const isWorkersRuntime =
    typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
  if (isWorkersRuntime) return;
  if (typeof process !== "undefined" && process.env["VITEST"]) return;
  if (!isPermanentPublicImageUrl(cdnUrl)) return;
  if (persistedPaths.has(apiPath)) return;

  const m = /^\/api\/v1\/movies\/([a-zA-Z0-9_-]+)\/(cover|hero|stills)$/.exec(apiPath);
  if (!m) return;
  const [, yocinemaId, kind] = m;
  if (!yocinemaId || !kind) return;

  persistedPaths.add(apiPath);
  if (persistedPaths.size > 4000) persistedPaths.clear();

  const proxyUrl = `/api/yocinema/image?path=${encodeURIComponent(apiPath)}`;

  void (async () => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (kind === "cover") {
        await Promise.all([
          supabaseAdmin
            .from("movies")
            .update({ poster_url: cdnUrl })
            .eq("yocinema_id", yocinemaId)
            .eq("poster_url", proxyUrl),
          supabaseAdmin
            .from("series")
            .update({ poster_url: cdnUrl })
            .eq("yocinema_id", yocinemaId)
            .eq("poster_url", proxyUrl),
        ]);
      } else if (kind === "hero") {
        await Promise.all([
          supabaseAdmin
            .from("movies")
            .update({ backdrop_url: cdnUrl })
            .eq("yocinema_id", yocinemaId)
            .eq("backdrop_url", proxyUrl),
          supabaseAdmin
            .from("series")
            .update({ backdrop_url: cdnUrl })
            .eq("yocinema_id", yocinemaId)
            .eq("backdrop_url", proxyUrl),
        ]);
      } else if (kind === "stills") {
        await supabaseAdmin
          .from("movies")
          .update({ stills_url: cdnUrl })
          .eq("yocinema_id", yocinemaId)
          .eq("stills_url", proxyUrl);
      }
    } catch {
      // Non-critical optimization; ignore persistence failures silently
    }
  })();
}

function buildRedirectHeaders(location: string): Headers {
  const headers = new Headers();
  headers.set("Location", location);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Cache-Control",
    "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=604800, stale-while-revalidate=86400, stale-if-error=604800",
  );
  headers.set(
    "Vercel-CDN-Cache-Control",
    "public, max-age=604800, stale-while-revalidate=86400, stale-if-error=604800",
  );
  return headers;
}

function buildImageHeaders(contentType: string, etag: string, byteLength?: number): Headers {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set("ETag", etag);
  headers.set("Vary", "Accept");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Cache-Control",
    "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=2592000, stale-while-revalidate=86400, stale-if-error=604800",
  );
  headers.set(
    "Vercel-CDN-Cache-Control",
    "public, max-age=2592000, stale-while-revalidate=86400, stale-if-error=604800",
  );
  if (byteLength !== undefined) {
    headers.set("Content-Length", String(byteLength));
  }
  return headers;
}

export const Route = createFileRoute("/api/yocinema/image")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const path = u.searchParams.get("path") ?? "";
        if (!isAllowedYocinemaImagePath(path)) {
          return new Response("Invalid image path", {
            status: 400,
            headers: { "Cache-Control": "no-store", "CDN-Cache-Control": "no-store" },
          });
        }

        const acceptHeader = request.headers.get("accept");
        // YoCinema redirects do not vary by Accept format, so share a single key across browsers/preload/mobile
        const cacheKey = `img:v3:${path}`;
        const ifNoneMatch = request.headers.get("if-none-match");

        try {
          const cached = await imageProxyCache.getOrLoad<CachedImage | null>(
            cacheKey,
            async () => {
              const upstreamHeaders: Record<string, string> = {
                Accept: acceptHeader || "image/avif,image/webp,image/*,*/*;q=0.8",
              };

              const hop1 = await withUpstreamSlot(() =>
                resolveYocinemaAssetHop1(path, upstreamHeaders, request.signal, {
                  preferPublicCover: true,
                  retries: 1,
                  timeoutMs: 9_000,
                }),
              );

              if (hop1.kind === "redirect") {
                persistDirectPosterUrlIfEligible(path, hop1.location);
                return { kind: "redirect", location: hop1.location };
              }

              const upstream = hop1.response;
              if (!upstream.ok || !upstream.body) {
                throw new Error(`Upstream status ${upstream.status || 502}`);
              }

              const contentType = upstream.headers.get("content-type") || "image/jpeg";
              const declaredLen = Number(upstream.headers.get("content-length") ?? "0");

              // Buffer small/medium direct-served posters for instant repeat serving and ETag generation
              if (!declaredLen || declaredLen <= MAX_CACHEABLE_IMAGE_BYTES) {
                const buf = await upstream.arrayBuffer();
                const hash = crypto
                  .createHash("sha1")
                  .update(buf.byteLength <= MAX_CACHEABLE_IMAGE_BYTES ? Buffer.from(buf) : path)
                  .digest("base64url")
                  .slice(0, 16);
                const etag = upstream.headers.get("etag") || `"${hash}"`;
                return { kind: "bytes", body: buf, contentType, etag };
              }

              await upstream.body.cancel().catch(() => {});
              return null;
            },
            {
              ttlMs: REDIRECT_TTL_MS,
              staleTtlMs: REDIRECT_STALE_MS,
              estimateBytes: (val) => {
                const item = val as CachedImage | null;
                if (!item) return 128;
                return item.kind === "redirect"
                  ? item.location.length * 2 + 128
                  : item.body.byteLength + 256;
              },
            },
          );

          if (cached) {
            if (cached.kind === "redirect") {
              return new Response(null, {
                status: 302,
                headers: buildRedirectHeaders(cached.location),
              });
            }
            if (matchesIfNoneMatch(ifNoneMatch, cached.etag)) {
              return new Response(null, {
                status: 304,
                headers: buildImageHeaders(cached.contentType, cached.etag),
              });
            }
            const headers = buildImageHeaders(
              cached.contentType,
              cached.etag,
              cached.body.byteLength,
            );
            return new Response(cached.body, { status: 200, headers });
          }

          // Fallback streaming path for very large direct-served images (> 512 KB)
          const upstreamHeaders: Record<string, string> = {
            Accept: acceptHeader || "image/avif,image/webp,image/*,*/*;q=0.8",
          };
          const upstream = await fetchYocinemaAsset(path, upstreamHeaders, request.signal);
          if (!upstream.ok || !upstream.body) {
            return new Response("Image unavailable", {
              status: upstream.status || 502,
              headers: { "Cache-Control": "no-store", "CDN-Cache-Control": "no-store" },
            });
          }
          const contentType = upstream.headers.get("content-type") || "image/jpeg";
          const etag =
            upstream.headers.get("etag") ||
            `"${crypto.createHash("sha1").update(path).digest("base64url").slice(0, 16)}"`;
          const len = upstream.headers.get("content-length");
          const headers = buildImageHeaders(contentType, etag, len ? Number(len) : undefined);
          return new Response(upstream.body, { status: 200, headers });
        } catch (err) {
          if (isAbortError(err, request)) {
            return new Response(null, { status: 499 });
          }
          console.error("[YOCINEMA image proxy] error:", err);
          return new Response("Image proxy error", {
            status: 502,
            headers: { "Cache-Control": "no-store", "CDN-Cache-Control": "no-store" },
          });
        }
      },
    },
  },
});
