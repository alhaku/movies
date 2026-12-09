// Secure Playback API Endpoint: GET /api/movies/:id/playback
// - Verifies authenticated user (Bearer JWT) and active device session
// - Enforces subscription entitlement and 2-minute free viewing limit for non-subscribers
// - Returns authorized direct CDN playback URL + ordered fallback URLs + optional expiring signed URL metadata
// - Never exposes CDN credentials, private API keys, or signing secrets
// - Never proxies video bytes through Vercel or Express

import { createFileRoute } from "@tanstack/react-router";
import { EXTERNAL_MOVIE_APIS_DISCONNECTED, HIDE_ALL_PUBLIC_CATALOG } from "@/lib/catalog";
import { authorizeMoviePlaybackServer } from "@/lib/direct-cdn.server";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import { resolveMobileBearerUser, verifyMobileDeviceHeader } from "@/lib/mobile-auth.server";
import { logSecurityEvent } from "@/lib/security-log.server";

function playbackJson(body: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "CDN-Cache-Control": "no-store",
      Pragma: "no-cache",
      ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    },
  });
}

export async function handleMoviePlaybackRequest(
  request: Request,
  rawId: string,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    });
  }

  if (EXTERNAL_MOVIE_APIS_DISCONNECTED || HIDE_ALL_PUBLIC_CATALOG) {
    return playbackJson(
      {
        ok: false,
        error: "Movie playback API is disconnected.",
        code: "API_DISCONNECTED",
      },
      410,
      request,
    );
  }

  const cleanId = rawId.trim();
  if (!cleanId || cleanId.length > 160 || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    return playbackJson(
      { ok: false, error: "Invalid movie ID.", code: "VALIDATION_ERROR" },
      400,
      request,
    );
  }

  // 1. Verify authenticated user
  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    logSecurityEvent({
      event: "video.entitlement_denied",
      severity: "info",
      request,
      statusCode: 401,
      reason: "unauthenticated_playback_request",
    });
    return playbackJson(
      { ok: false, error: "Authentication required to access playback.", code: "UNAUTHORIZED" },
      401,
      request,
    );
  }

  // 2. Verify active device session if client supplied X-Device-Id
  const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
  if (deviceDenied) return deviceDenied;

  // 3. Authorize subscription / 2-minute free preview and resolve direct CDN URL
  const result = await authorizeMoviePlaybackServer({
    movieIdentifier: cleanId,
    userId: authUser.userId,
  });

  if (!result.ok) {
    if (result.reason === "preview-used" || result.reason === "promo-expired") {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "info",
        request,
        userId: authUser.userId,
        statusCode: result.status,
        reason: result.reason,
      });
    }
    return playbackJson(
      {
        ok: false,
        reason: result.reason,
        error: result.message,
        ...(typeof result.previewRemaining === "number"
          ? { previewRemaining: result.previewRemaining }
          : {}),
      },
      result.status,
      request,
    );
  }

  return playbackJson(
    {
      ok: true,
      movieId: result.movieId,
      slug: result.slug,
      title: result.title,
      externalMovieId: result.externalMovieId,
      playbackUrl: result.playbackUrl,
      fallbackUrls: result.fallbackUrls,
      embedUrl: result.embedUrl ?? null,
      bunnyLibraryId: result.bunnyLibraryId ?? null,
      bunnyVideoId: result.bunnyVideoId ?? null,
      format: result.format,
      provider: result.provider,
      cdnDomain: result.cdnDomain,
      supportsRangeRequests: result.supportsRangeRequests,
      subtitleUrl: result.subtitleUrl,
      subtitleLabel: result.subtitleLabel,
      resumePosition: result.resumePosition,
      previewRemaining: result.previewRemaining,
      previewLimitSeconds: result.previewLimitSeconds,
      isPremium: result.isPremium,
      expiresAt: result.expiresAt,
      resolveMs: result.resolveMs,
    },
    200,
    request,
  );
}

export const Route = createFileRoute("/api/movies/$id/playback")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleMoviePlaybackRequest(request, "options"),
      GET: async ({ request, params }) => handleMoviePlaybackRequest(request, params.id),
    },
  },
});
