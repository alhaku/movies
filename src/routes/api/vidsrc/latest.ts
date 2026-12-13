// VidSrc Latest Listing API Proxy Endpoint: GET /api/vidsrc/latest
//
// Exposes validated access to VidSrc's latest movies, TV shows, and episodes feeds:
// - GET /api/vidsrc/latest?kind=movie&type=new&page=1
// - GET /api/vidsrc/latest?kind=movie&type=add&page=15
// - GET /api/vidsrc/latest?kind=tv&type=new&page=1
// - GET /api/vidsrc/latest?kind=tv&type=add&page=15
// - GET /api/vidsrc/latest?kind=episode&page=15
//
// Requires authenticated MovieStream Bearer JWT and strictly restricts upstream fetches
// to the allowlisted `https://vidsrc.to/vapi/...` paths.

import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";
import {
  fetchVidSrcLatestFeed,
  getVidSrcConfig,
  normalizeVidSrcFeedKind,
  normalizeVidSrcFeedType,
} from "@/lib/vidsrc.server";
import { parsePositiveInt } from "@/lib/rivestream.server";

function latestJson(body: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, max-age=60",
      ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    },
  });
}

export async function handleVidSrcLatestRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    });
  }

  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    return latestJson(
      {
        success: false,
        provider: "vidsrc",
        code: "UNAUTHORIZED",
        error: "Authentication required to query VidSrc latest listings.",
      },
      401,
      request,
    );
  }

  const url = new URL(request.url);
  const kind = normalizeVidSrcFeedKind(url.searchParams.get("kind") ?? "movie");
  if (!kind) {
    return latestJson(
      {
        success: false,
        provider: "vidsrc",
        code: "VALIDATION_ERROR",
        error: "kind must be 'movie', 'tv', or 'episode'.",
      },
      400,
      request,
    );
  }

  const rawType = url.searchParams.get("type");
  let feedType: "new" | "add" | undefined;
  if (kind !== "episode") {
    const parsedType = normalizeVidSrcFeedType(rawType ?? "new");
    if (!parsedType) {
      return latestJson(
        {
          success: false,
          provider: "vidsrc",
          code: "VALIDATION_ERROR",
          error: "type must be 'new' or 'add'.",
        },
        400,
        request,
      );
    }
    feedType = parsedType;
  }

  const rawPage = url.searchParams.get("page");
  let page: number | undefined;
  if (rawPage !== null && rawPage !== "") {
    const parsedPage = parsePositiveInt(rawPage, { min: 1, max: 50_000 });
    if (!parsedPage) {
      return latestJson(
        {
          success: false,
          provider: "vidsrc",
          code: "VALIDATION_ERROR",
          error: "page must be a positive integer between 1 and 50000.",
        },
        400,
        request,
      );
    }
    page = parsedPage;
  }

  const cfg = await getVidSrcConfig();
  const result = await fetchVidSrcLatestFeed(
    { kind, type: feedType, page },
    { baseUrl: cfg.baseUrl },
  );

  if (!result.success) {
    return latestJson(result, result.status, request);
  }

  return latestJson(result, 200, request);
}

export const Route = createFileRoute("/api/vidsrc/latest")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleVidSrcLatestRequest(request),
      GET: async ({ request }) => handleVidSrcLatestRequest(request),
    },
  },
});
