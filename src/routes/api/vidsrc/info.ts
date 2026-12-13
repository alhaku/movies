// VidSrc Content Info API Proxy: GET /api/vidsrc/info
//
// Looks up metadata and availability via VidSrc's `/info/{type}/{id}[/{season}/{episode}].json`:
// - GET /api/vidsrc/info?type=movie&id=tt1300854
// - GET /api/vidsrc/info?type=tv&id=1399
// - GET /api/vidsrc/info?type=tv&id=1399&season=1&episode=1
//
// Requires authenticated MovieStream Bearer JWT.

import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";
import { parsePositiveInt } from "@/lib/rivestream.server";
import {
  fetchVidSrcContentInfo,
  getVidSrcConfig,
  normalizeVidSrcType,
} from "@/lib/vidsrc.server";

function infoJson(body: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    },
  });
}

export async function handleVidSrcInfoRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    });
  }

  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    return infoJson(
      {
        success: false,
        provider: "vidsrc",
        code: "UNAUTHORIZED",
        error: "Authentication required to query VidSrc content info.",
      },
      401,
      request,
    );
  }

  const url = new URL(request.url);
  const type = normalizeVidSrcType(url.searchParams.get("type"));
  if (!type) {
    return infoJson(
      {
        success: false,
        provider: "vidsrc",
        code: "VALIDATION_ERROR",
        error: "type must be 'movie' or 'tv'.",
      },
      400,
      request,
    );
  }

  const id = url.searchParams.get("id")?.trim() ?? "";
  if (!id) {
    return infoJson(
      {
        success: false,
        provider: "vidsrc",
        code: "VALIDATION_ERROR",
        error: "A valid IMDb (tt...) or TMDB numeric id is required.",
      },
      400,
      request,
    );
  }

  const rawSeason = url.searchParams.get("season");
  const rawEpisode = url.searchParams.get("episode");
  const season = rawSeason ? parsePositiveInt(rawSeason, { min: 1, max: 200 }) ?? undefined : undefined;
  const episode = rawEpisode ? parsePositiveInt(rawEpisode, { min: 1, max: 5_000 }) ?? undefined : undefined;

  const cfg = await getVidSrcConfig();
  const res = await fetchVidSrcContentInfo(
    { type, id, season, episode },
    { baseUrl: cfg.baseUrl },
  );

  if (!res.success) {
    return infoJson(res, res.status, request);
  }
  if (!res.available) {
    return infoJson(res, 404, request);
  }
  return infoJson(res, 200, request);
}

export const Route = createFileRoute("/api/vidsrc/info")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleVidSrcInfoRequest(request),
      GET: async ({ request }) => handleVidSrcInfoRequest(request),
    },
  },
});
