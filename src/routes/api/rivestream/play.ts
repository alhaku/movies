// Secure RiveStream Playback API Endpoint: GET & POST /api/rivestream/play
//
// - Verifies authenticated MovieStream user (Bearer JWT) and active device header.
// - Enforces RiveStream enabled status, content-type toggle, active subscription & preview limits.
// - Strictly validates content type, TMDB ID, playback mode, and (for TV) season + episode.
// - Never accepts arbitrary external URLs from users and never extracts MP4/M3U8 streams.
// - Returns structured JSON responses:
//   { success: true, provider: "rivestream", type, tmdbId, mode, embedUrl, ... }

import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import { resolveMobileBearerUser, verifyMobileDeviceHeader } from "@/lib/mobile-auth.server";
import { authorizeRiveStreamPlayback } from "@/lib/rivestream.server";
import { logSecurityEvent } from "@/lib/security-log.server";

function riveStreamJson(body: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "CDN-Cache-Control": "no-store",
      Pragma: "no-cache",
      ...buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    },
  });
}

export async function handleRiveStreamPlayRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    });
  }

  // 1. Authenticate caller via MovieStream Bearer JWT
  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    logSecurityEvent({
      event: "video.entitlement_denied",
      severity: "info",
      request,
      statusCode: 401,
      reason: "unauthenticated_rivestream_request",
    });
    return riveStreamJson(
      {
        success: false,
        provider: "rivestream",
        code: "UNAUTHORIZED",
        error: "Authentication required to request RiveStream playback.",
      },
      401,
      request,
    );
  }

  // 2. Enforce active device session if supplied
  const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
  if (deviceDenied) return deviceDenied;

  // 3. Parse input parameters strictly (never accept user-supplied external URLs)
  let rawParams: Record<string, unknown> = {};
  if (request.method === "POST") {
    try {
      const parsed = (await request.json()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return riveStreamJson(
          {
            success: false,
            provider: "rivestream",
            code: "VALIDATION_ERROR",
            error: "Request body must be a JSON object.",
          },
          400,
          request,
        );
      }
      rawParams = parsed as Record<string, unknown>;
    } catch {
      return riveStreamJson(
        {
          success: false,
          provider: "rivestream",
          code: "VALIDATION_ERROR",
          error: "Invalid JSON request body.",
        },
        400,
        request,
      );
    }
  } else {
    const url = new URL(request.url);
    rawParams = {
      type: url.searchParams.get("type") ?? undefined,
      tmdbId: url.searchParams.get("tmdbId") ?? url.searchParams.get("id") ?? undefined,
      mode: url.searchParams.get("mode") ?? undefined,
      season: url.searchParams.get("season") ?? undefined,
      episode: url.searchParams.get("episode") ?? undefined,
      movieId: url.searchParams.get("movieId") ?? undefined,
      seriesId: url.searchParams.get("seriesId") ?? undefined,
      episodeId: url.searchParams.get("episodeId") ?? undefined,
      adminTest: url.searchParams.get("adminTest") === "true",
    };
  }

  // Explicitly reject any attempt to inject arbitrary external URLs
  if (
    "url" in rawParams ||
    "embedUrl" in rawParams ||
    "baseUrl" in rawParams ||
    "targetUrl" in rawParams
  ) {
    return riveStreamJson(
      {
        success: false,
        provider: "rivestream",
        code: "VALIDATION_ERROR",
        error: "Arbitrary external URLs are not permitted.",
      },
      400,
      request,
    );
  }

  const result = await authorizeRiveStreamPlayback({
    userId: authUser.userId,
    type: rawParams["type"],
    tmdbId: rawParams["tmdbId"] ?? rawParams["id"],
    mode: rawParams["mode"],
    season: rawParams["season"],
    episode: rawParams["episode"],
    movieId: typeof rawParams["movieId"] === "string" ? rawParams["movieId"] : undefined,
    seriesId: typeof rawParams["seriesId"] === "string" ? rawParams["seriesId"] : undefined,
    episodeId: typeof rawParams["episodeId"] === "string" ? rawParams["episodeId"] : undefined,
    allowAdminTest: rawParams["adminTest"] === true,
  });

  if (!result.success) {
    if (result.code === "PREVIEW_USED" || result.code === "PROMO_EXPIRED") {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "info",
        request,
        userId: authUser.userId,
        statusCode: result.status,
        reason: result.code.toLowerCase(),
      });
    }
    return riveStreamJson(
      {
        success: false,
        provider: result.provider,
        code: result.code,
        error: result.error,
        ...(typeof result.previewRemaining === "number"
          ? { previewRemaining: result.previewRemaining }
          : {}),
      },
      result.status,
      request,
    );
  }

  return riveStreamJson(
    {
      success: true,
      provider: result.provider,
      type: result.type,
      tmdbId: result.tmdbId,
      mode: result.mode,
      embedUrl: result.embedUrl,
      ...(result.season !== undefined ? { season: result.season } : {}),
      ...(result.episode !== undefined ? { episode: result.episode } : {}),
      previewRemaining: result.previewRemaining,
      isPremium: result.isPremium,
      cached: result.cached,
    },
    200,
    request,
  );
}

export const Route = createFileRoute("/api/rivestream/play")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleRiveStreamPlayRequest(request),
      GET: async ({ request }) => handleRiveStreamPlayRequest(request),
      POST: async ({ request }) => handleRiveStreamPlayRequest(request),
    },
  },
});
