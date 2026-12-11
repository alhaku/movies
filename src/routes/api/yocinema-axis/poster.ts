import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { AXIS_NON_TRANSLATED_ENABLED, HIDE_ALL_PUBLIC_CATALOG } from "@/lib/catalog";
import {
  isValidAxisPosterKey,
  lookupAxisPosterAsset,
  mirrorAxisPosterInBackground,
  type AxisPosterKind,
} from "@/lib/axis-db-cache.server";
import {
  getAxisDetailsRawPosterUrl,
  isAllowedAxisMediaUrl,
} from "@/lib/yocinema-axis.server";

const MAX_POSTER_BYTES = 6 * 1024 * 1024; // 6 MB cap
const DETAIL_PATH_RE = /^[a-zA-Z0-9._-]{1,180}$/;

function buildPosterCacheHeaders(etag: string, contentType?: string): Headers {
  const headers = new Headers();
  if (contentType) headers.set("Content-Type", contentType);
  headers.set("ETag", etag);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Cache-Control",
    "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=604800",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=2592000, stale-while-revalidate=604800, stale-if-error=2592000",
  );
  return headers;
}

function inferKindFromKey(key: string): AxisPosterKind {
  if (key.endsWith("-banner")) return "banner";
  if (key.endsWith("-avatar")) return "avatar";
  if (key.endsWith("-category")) return "category";
  return "cover";
}

export async function handleAxisPosterRequest(
  request: Request,
  headOnly: boolean,
): Promise<Response> {
  if (HIDE_ALL_PUBLIC_CATALOG || !AXIS_NON_TRANSLATED_ENABLED) {
    return new Response("Non-Translated poster proxy disabled", {
      status: 410,
      headers: { "cache-control": "no-store" },
    });
  }

  const reqUrl = new URL(request.url);
  const posterKey = (reqUrl.searchParams.get("k") ?? "").trim();
  const rawDetailPath = (reqUrl.searchParams.get("dp") ?? "").trim();
  const detailPath = DETAIL_PATH_RE.test(rawDetailPath) ? rawDetailPath : null;

  if (!isValidAxisPosterKey(posterKey)) {
    return new Response("Invalid poster key", {
      status: 400,
      headers: { "cache-control": "no-store" },
    });
  }

  const etag = `W/"axis-poster-${crypto.createHash("sha256").update(posterKey).digest("hex").slice(0, 16)}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: buildPosterCacheHeaders(etag) });
  }

  const asset = await lookupAxisPosterAsset(posterKey);

  // 1. Already permanently mirrored in R2 or Supabase Storage — redirect directly to permanent CDN asset
  if (asset?.mirroredUrl) {
    const headers = buildPosterCacheHeaders(etag);
    headers.set("Location", asset.mirroredUrl);
    return new Response(null, { status: 302, headers });
  }

  // 2. Resolve latest allowed upstream Axis poster URL (memory/DB first, then detailPath fallback on cold starts)
  let sourceUrl = asset?.sourceUrl && isAllowedAxisMediaUrl(asset.sourceUrl) ? asset.sourceUrl : null;
  if (!sourceUrl && (detailPath || asset?.detailPath)) {
    const fallbackDp = detailPath ?? asset!.detailPath!;
    const freshUrl = await getAxisDetailsRawPosterUrl(fallbackDp).catch(() => null);
    if (freshUrl && isAllowedAxisMediaUrl(freshUrl)) {
      sourceUrl = freshUrl;
    }
  }

  if (!sourceUrl) {
    return new Response("Poster not found", {
      status: 404,
      headers: { "cache-control": "public, max-age=60" },
    });
  }

  if (headOnly) {
    return new Response(null, {
      status: 200,
      headers: buildPosterCacheHeaders(etag, asset?.contentType || "image/jpeg"),
    });
  }

  try {
    let upstream = await fetch(sourceUrl, {
      method: "GET",
      headers: { Accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
      signal: AbortSignal.timeout(12_000),
    });

    // If the cached Axis image token expired (403/410), refresh once from detailPath
    if ((upstream.status === 403 || upstream.status === 410) && (detailPath || asset?.detailPath)) {
      const refreshedUrl = await getAxisDetailsRawPosterUrl(detailPath ?? asset!.detailPath!).catch(
        () => null,
      );
      if (refreshedUrl && refreshedUrl !== sourceUrl && isAllowedAxisMediaUrl(refreshedUrl)) {
        sourceUrl = refreshedUrl;
        upstream = await fetch(sourceUrl, {
          method: "GET",
          headers: { Accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
          signal: AbortSignal.timeout(12_000),
        });
      }
    }

    if (!upstream.ok) {
      return new Response("Poster upstream unavailable", {
        status: upstream.status === 404 ? 404 : 502,
        headers: { "cache-control": "public, max-age=30" },
      });
    }

    const contentType = (upstream.headers.get("content-type") ?? "image/jpeg").split(";")[0]!.trim();
    if (!contentType.toLowerCase().startsWith("image/")) {
      return new Response("Invalid upstream image content-type", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }

    const buf = new Uint8Array(await upstream.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_POSTER_BYTES) {
      return new Response("Poster image out of bounds", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }

    // Mirror to R2 or Supabase Storage asynchronously so all future requests hit permanent CDN directly
    mirrorAxisPosterInBackground({
      posterKey,
      bytes: buf,
      contentType,
      subjectId: asset?.subjectId ?? null,
      detailPath: detailPath ?? asset?.detailPath ?? null,
      kind: asset?.kind ?? inferKindFromKey(posterKey),
      sourceUrl,
    });

    const headers = buildPosterCacheHeaders(etag, contentType);
    headers.set("Content-Length", String(buf.byteLength));
    return new Response(buf, { status: 200, headers });
  } catch {
    return new Response("Poster fetch timed out", {
      status: 504,
      headers: { "cache-control": "no-store" },
    });
  }
}

export const Route = createFileRoute("/api/yocinema-axis/poster")({
  server: {
    handlers: {
      GET: async ({ request }) => handleAxisPosterRequest(request, false),
      HEAD: async ({ request }) => handleAxisPosterRequest(request, true),
    },
  },
});
