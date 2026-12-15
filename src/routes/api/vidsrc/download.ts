// Secure VidSrc Movie Download API Endpoint: GET, HEAD & POST /api/vidsrc/download
//
// Two modes:
// 1. Streaming redemption (`GET|HEAD /api/vidsrc/download?ticket=...`):
//    - Unseals AES-256-GCM download ticket, re-verifies active premium subscription & provider config,
//      validates public HTTPS media target + redirect hops, and streams the MP4 file as an attachment.
// 2. Download resolution (`GET|POST /api/vidsrc/download` with Bearer JWT):
//    - Verifies MovieStream Bearer JWT + active device header + active premium subscription.
//    - Strictly rejects any client-supplied external URL parameters.
//    - Resolves downloadable MP4 source(s) & qualities and returns short-lived signed download URLs.

import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import { resolveMobileBearerUser, verifyMobileDeviceHeader } from "@/lib/mobile-auth.server";
import { buildRateLimitedResponse, checkRateLimit } from "@/lib/rate-limit.server";
import { logSecurityEvent } from "@/lib/security-log.server";
import {
  resolveVidSrcMovieDownload,
  streamVidSrcDownloadTicket,
} from "@/lib/vidsrc-download.server";

function downloadJson(body: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "CDN-Cache-Control": "no-store",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
      ...buildStrictCorsHeaders(request, ["GET", "HEAD", "POST", "OPTIONS"]),
    },
  });
}

const FORBIDDEN_URL_PARAM_KEYS = [
  "url",
  "downloadUrl",
  "upstreamUrl",
  "targetUrl",
  "embedUrl",
  "baseUrl",
] as const;

export async function handleVidSrcDownloadRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "HEAD", "POST", "OPTIONS"]),
    });
  }

  const reqUrl = new URL(request.url);
  const ticket = reqUrl.searchParams.get("ticket")?.trim();

  // Mode 1: Stream sealed download ticket directly to browser / Android download manager
  if ((request.method === "GET" || request.method === "HEAD") && ticket) {
    return streamVidSrcDownloadTicket(request, ticket);
  }

  if (request.method === "HEAD") {
    return downloadJson(
      { ok: false, provider: "vidsrc", code: "VALIDATION_ERROR", error: "Missing download ticket." },
      400,
      request,
    );
  }

  // Mode 2: Resolve downloadable MP4 for an authenticated premium user (web or Android VIP)
  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    logSecurityEvent({
      event: "video.entitlement_denied",
      severity: "info",
      request,
      statusCode: 401,
      reason: "unauthenticated_vidsrc_download_request",
    });
    return downloadJson(
      {
        ok: false,
        provider: "vidsrc",
        code: "UNAUTHORIZED",
        error: "Authentication required to download VidSrc movies.",
      },
      401,
      request,
    );
  }

  const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
  if (deviceDenied) return deviceDenied;

  const rl = await checkRateLimit("general_api", `vidsrc-download:${authUser.userId}`, {
    overridePolicy: { maxRequests: 20, windowMs: 60_000 },
  });
  if (!rl.allowed) {
    return buildRateLimitedResponse(
      rl,
      buildStrictCorsHeaders(request, ["GET", "HEAD", "POST", "OPTIONS"]),
      "Too many download requests. Please wait a moment.",
    );
  }

  let rawParams: Record<string, unknown> = {};
  if (request.method === "POST") {
    try {
      const parsed = (await request.json()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return downloadJson(
          {
            ok: false,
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
      return downloadJson(
        {
          ok: false,
          provider: "vidsrc",
          code: "VALIDATION_ERROR",
          error: "Invalid JSON request body.",
        },
        400,
        request,
      );
    }
  } else {
    rawParams = {
      id: reqUrl.searchParams.get("id") ?? undefined,
      tmdbId: reqUrl.searchParams.get("tmdbId") ?? reqUrl.searchParams.get("tmdb") ?? undefined,
      imdbId: reqUrl.searchParams.get("imdbId") ?? reqUrl.searchParams.get("imdb") ?? undefined,
      title: reqUrl.searchParams.get("title") ?? undefined,
      year: reqUrl.searchParams.get("year") ?? undefined,
      resolution: reqUrl.searchParams.get("resolution") ?? undefined,
      // Explicitly capture forbidden keys so we reject injection attempts
      ...Object.fromEntries(
        FORBIDDEN_URL_PARAM_KEYS.filter((k) => reqUrl.searchParams.has(k)).map((k) => [
          k,
          reqUrl.searchParams.get(k),
        ]),
      ),
    };
  }

  if (FORBIDDEN_URL_PARAM_KEYS.some((k) => k in rawParams && rawParams[k] !== undefined)) {
    return downloadJson(
      {
        ok: false,
        provider: "vidsrc",
        code: "VALIDATION_ERROR",
        error: "Arbitrary external download URLs are not permitted.",
      },
      400,
      request,
    );
  }

  const rawYear = rawParams["year"];
  const parsedYear =
    typeof rawYear === "number"
      ? rawYear
      : typeof rawYear === "string" && /^\d{4}$/.test(rawYear.trim())
        ? Number(rawYear.trim())
        : undefined;

  const rawRes = rawParams["resolution"] ?? rawParams["preferredResolution"];
  const parsedRes =
    typeof rawRes === "number" && Number.isInteger(rawRes) && rawRes > 0 && rawRes <= 4320
      ? rawRes
      : typeof rawRes === "string" && /^\d{3,4}$/.test(rawRes.trim())
        ? Number(rawRes.trim())
        : undefined;

  const result = await resolveVidSrcMovieDownload({
    userId: authUser.userId,
    id:
      typeof rawParams["id"] === "string" || typeof rawParams["id"] === "number"
        ? rawParams["id"]
        : undefined,
    tmdbId:
      typeof rawParams["tmdbId"] === "string" || typeof rawParams["tmdbId"] === "number"
        ? rawParams["tmdbId"]
        : undefined,
    imdbId: typeof rawParams["imdbId"] === "string" ? rawParams["imdbId"] : undefined,
    title: typeof rawParams["title"] === "string" ? rawParams["title"] : undefined,
    year: parsedYear,
    preferredResolution: parsedRes,
  });

  if (!result.ok) {
    if (result.code === "PREMIUM_REQUIRED") {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "info",
        request,
        userId: authUser.userId,
        statusCode: result.status,
        reason: "vidsrc_download_premium_required",
      });
    }
    return downloadJson(result, result.status, request);
  }

  return downloadJson(result, 200, request);
}

export const Route = createFileRoute("/api/vidsrc/download")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleVidSrcDownloadRequest(request),
      HEAD: async ({ request }) => handleVidSrcDownloadRequest(request),
      GET: async ({ request }) => handleVidSrcDownloadRequest(request),
      POST: async ({ request }) => handleVidSrcDownloadRequest(request),
    },
  },
});
