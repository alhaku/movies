// Secure VidSrc Playback API Endpoint: GET & POST /api/vidsrc/play
//
// - Verifies authenticated MovieStream user (Bearer JWT) and active device header.
// - Enforces VidSrc enabled status, content-type toggle, active subscription & preview limits.
// - Strictly validates content type, TMDB/IMDb ID (`tt...` or numeric), optional TV season/episode,
//   playback params (`autoplay`, `autonext`, `startAt`, `ds_lang`, `format`), and custom subtitle
//   parameters (`sub_url`/`sub_label`/`sub_lang` or legacy `sub.file`/`sub.label`/`sub.info`).
// - Never accepts arbitrary external URLs for the embed origin and never extracts MP4/M3U8 streams.

import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import { resolveMobileBearerUser, verifyMobileDeviceHeader } from "@/lib/mobile-auth.server";
import { logSecurityEvent } from "@/lib/security-log.server";
import { authorizeVidSrcPlayback } from "@/lib/vidsrc.server";

function vidSrcJson(body: unknown, status: number, request: Request): Response {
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

export async function handleVidSrcPlayRequest(request: Request): Promise<Response> {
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
      reason: "unauthenticated_vidsrc_request",
    });
    return vidSrcJson(
      {
        success: false,
        provider: "vidsrc",
        code: "UNAUTHORIZED",
        error: "Authentication required to request VidSrc playback.",
      },
      401,
      request,
    );
  }

  // 2. Enforce active device session if supplied
  const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
  if (deviceDenied) return deviceDenied;

  // 3. Parse input parameters strictly
  let rawParams: Record<string, unknown> = {};
  if (request.method === "POST") {
    try {
      const parsed = (await request.json()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return vidSrcJson(
          {
            success: false,
            provider: "vidsrc",
            code: "VALIDATION_ERROR",
            error: "Request body must be a JSON object.",
          },
          400,
          request,
        );
      }
      rawParams = parsed as Record<string, unknown>;
    } catch {
      return vidSrcJson(
        {
          success: false,
          provider: "vidsrc",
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
      id: url.searchParams.get("id") ?? undefined,
      tmdbId: url.searchParams.get("tmdbId") ?? url.searchParams.get("tmdb") ?? undefined,
      imdbId: url.searchParams.get("imdbId") ?? url.searchParams.get("imdb") ?? undefined,
      season: url.searchParams.get("season") ?? undefined,
      episode: url.searchParams.get("episode") ?? undefined,
      format: url.searchParams.get("format") ?? undefined,
      autoplay: url.searchParams.get("autoplay") ?? undefined,
      autonext: url.searchParams.get("autonext") ?? undefined,
      startAt: url.searchParams.get("startAt") ?? undefined,
      dsLang: url.searchParams.get("ds_lang") ?? url.searchParams.get("dsLang") ?? undefined,
      subUrl: url.searchParams.get("sub_url") ?? url.searchParams.get("subUrl") ?? undefined,
      subFile: url.searchParams.get("sub.file") ?? url.searchParams.get("subFile") ?? undefined,
      subLabel:
        url.searchParams.get("sub_label") ??
        url.searchParams.get("sub.label") ??
        url.searchParams.get("subLabel") ??
        undefined,
      subLang: url.searchParams.get("sub_lang") ?? url.searchParams.get("subLang") ?? undefined,
      subInfo: url.searchParams.get("sub.info") ?? url.searchParams.get("subInfo") ?? undefined,
      movieId: url.searchParams.get("movieId") ?? undefined,
      seriesId: url.searchParams.get("seriesId") ?? undefined,
      episodeId: url.searchParams.get("episodeId") ?? undefined,
      adminTest: url.searchParams.get("adminTest") === "true",
      requirePremium:
        url.searchParams.get("requirePremium") === "true" ||
        url.searchParams.get("vipOnly") === "true",
    };
  }

  // Explicitly reject any attempt to inject arbitrary embed/origin URLs
  if (
    "url" in rawParams ||
    "embedUrl" in rawParams ||
    "baseUrl" in rawParams ||
    "targetUrl" in rawParams
  ) {
    return vidSrcJson(
      {
        success: false,
        provider: "vidsrc",
        code: "VALIDATION_ERROR",
        error: "Arbitrary external embed URLs are not permitted.",
      },
      400,
      request,
    );
  }

  const result = await authorizeVidSrcPlayback({
    userId: authUser.userId,
    type: rawParams["type"],
    id: rawParams["id"],
    tmdbId: rawParams["tmdbId"] ?? rawParams["tmdb"],
    imdbId: rawParams["imdbId"] ?? rawParams["imdb"],
    season: rawParams["season"],
    episode: rawParams["episode"],
    format:
      rawParams["format"] === "query"
        ? "query"
        : rawParams["format"] === "path"
          ? "path"
          : undefined,
    autoplay: rawParams["autoplay"],
    autonext: rawParams["autonext"],
    startAt: rawParams["startAt"],
    dsLang: rawParams["dsLang"] ?? rawParams["ds_lang"],
    subUrl: rawParams["subUrl"] ?? rawParams["sub_url"],
    subFile: rawParams["subFile"] ?? rawParams["sub.file"],
    subLabel: rawParams["subLabel"] ?? rawParams["sub_label"] ?? rawParams["sub.label"],
    subLang: rawParams["subLang"] ?? rawParams["sub_lang"],
    subInfo: rawParams["subInfo"] ?? rawParams["sub.info"],
    movieId: typeof rawParams["movieId"] === "string" ? rawParams["movieId"] : undefined,
    seriesId: typeof rawParams["seriesId"] === "string" ? rawParams["seriesId"] : undefined,
    episodeId: typeof rawParams["episodeId"] === "string" ? rawParams["episodeId"] : undefined,
    allowAdminTest: rawParams["adminTest"] === true,
    requirePremium:
      rawParams["requirePremium"] === true ||
      rawParams["requirePremium"] === "true" ||
      rawParams["vipOnly"] === true ||
      rawParams["vipOnly"] === "true",
  });

  if (!result.success) {
    if (
      result.code === "PREMIUM_REQUIRED" ||
      result.code === "PREVIEW_USED" ||
      result.code === "PROMO_EXPIRED"
    ) {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "info",
        request,
        userId: authUser.userId,
        statusCode: result.status,
        reason: result.code.toLowerCase(),
      });
    }
    return vidSrcJson(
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

  return vidSrcJson(
    {
      success: true,
      provider: result.provider,
      type: result.type,
      id: result.id,
      idKind: result.idKind,
      tmdbId: result.tmdbId,
      imdbId: result.imdbId,
      embedUrl: result.embedUrl,
      ...(result.season !== undefined ? { season: result.season } : {}),
      ...(result.episode !== undefined ? { episode: result.episode } : {}),
      ...(result.startAt !== undefined ? { startAt: result.startAt } : {}),
      ...(result.autoplay !== undefined ? { autoplay: result.autoplay } : {}),
      ...(result.autonext !== undefined ? { autonext: result.autonext } : {}),
      ...(result.dsLang ? { dsLang: result.dsLang } : {}),
      ...(result.subtitleMode ? { subtitleMode: result.subtitleMode } : {}),
      previewRemaining: result.previewRemaining,
      isPremium: result.isPremium,
      cached: result.cached,
    },
    200,
    request,
  );
}

export const Route = createFileRoute("/api/vidsrc/play")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleVidSrcPlayRequest(request),
      GET: async ({ request }) => handleVidSrcPlayRequest(request),
      POST: async ({ request }) => handleVidSrcPlayRequest(request),
    },
  },
});
