import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { imageProxyCache, matchesIfNoneMatch } from "@/lib/cache.server";
import { isAbortError } from "@/lib/error-capture";
import {
  fetchYocinemaAsset,
  isAllowedYocinemaImagePath,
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
const IMAGE_TTL_MS = 1000 * 60 * 30; // 30m fresh in-memory
const IMAGE_STALE_MS = 1000 * 60 * 60 * 2; // 2h stale-while-revalidate in-memory

function preferredFormatBucket(accept: string | null): "avif" | "webp" | "default" {
  if (!accept) return "default";
  const lower = accept.toLowerCase();
  if (lower.includes("image/avif")) return "avif";
  if (lower.includes("image/webp")) return "webp";
  return "default";
}

function buildRedirectHeaders(location: string): Headers {
  const headers = new Headers();
  headers.set("Location", location);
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
          return new Response("Invalid image path", { status: 400 });
        }

        const acceptHeader = request.headers.get("accept");
        const bucket = preferredFormatBucket(acceptHeader);
        const cacheKey = `img:v2:${bucket}:${path}`;
        const ifNoneMatch = request.headers.get("if-none-match");

        try {
          const cached = await imageProxyCache.getOrLoad<CachedImage | null>(
            cacheKey,
            async () => {
              const upstreamHeaders: Record<string, string> = {};
              if (acceptHeader) {
                upstreamHeaders["Accept"] = acceptHeader;
              } else {
                upstreamHeaders["Accept"] = "image/avif,image/webp,image/*,*/*;q=0.8";
              }

              const timeoutSignal =
                typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
                  ? typeof AbortSignal.any === "function"
                    ? AbortSignal.any([request.signal, AbortSignal.timeout(25_000)])
                    : AbortSignal.timeout(25_000)
                  : request.signal;

              const hop1 = await resolveYocinemaAssetHop1(path, upstreamHeaders, timeoutSignal);
              if (hop1.kind === "redirect") {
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
              ttlMs: IMAGE_TTL_MS,
              staleTtlMs: IMAGE_STALE_MS,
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
            return new Response("Image unavailable", { status: upstream.status || 502 });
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
          return new Response("Image proxy error", { status: 502 });
        }
      },
    },
  },
});
