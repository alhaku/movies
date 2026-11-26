import { createFileRoute } from "@tanstack/react-router";
import { checkFreePreviewPlaybackAllowed, verifyActiveSubscription } from "@/lib/access.server";
import { isAbortError } from "@/lib/error-capture";
import {
  boundMunowatchProxyRange,
  invalidateMunowatchPlayUrl,
  isSafeMunowatchMediaUrl,
  resolveMunowatchChannelPlayUrl,
  resolveMunowatchPlayUrl,
  resolveMunowatchSeriesPlayUrl,
  verifyMunowatchTicket,
} from "@/lib/munowatch.server";
import { logSecurityEvent } from "@/lib/security-log.server";

const munowatchEntitlementCache = new Map<string, { allowed: boolean; expiresAtMs: number }>();

async function verifyCachedPaidEntitlement(userId: string): Promise<boolean> {
  const now = Date.now();
  const cached = munowatchEntitlementCache.get(userId);
  if (cached && cached.expiresAtMs > now) return cached.allowed;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const access = await verifyActiveSubscription(supabaseAdmin, userId);
  if (munowatchEntitlementCache.size > 2000) {
    munowatchEntitlementCache.clear();
  }
  munowatchEntitlementCache.set(userId, {
    allowed: access.hasUnlimitedAccess,
    expiresAtMs: now + 30_000,
  });
  return access.hasUnlimitedAccess;
}

function isPlayableMediaContentType(ct: string | null): boolean {
  if (!ct) return true;
  const lower = ct.toLowerCase();
  return !(
    lower.includes("application/json") ||
    lower.includes("application/xml") ||
    lower.includes("text/xml") ||
    lower.includes("text/html") ||
    lower.includes("text/plain")
  );
}

async function fetchUpstreamMedia(
  mediaUrl: string,
  extraHeaders: Record<string, string>,
  signal: AbortSignal,
  reqMethod: "GET" | "HEAD",
): Promise<Response> {
  // IMPORTANT: Deliberately omit Referer/Origin headers because munotek-vault.b-cdn.net
  // returns 403 Forbidden whenever a browser/app Referer header is forwarded.
  const res = await fetch(mediaUrl, {
    method: reqMethod,
    headers: extraHeaders,
    redirect: "follow",
    signal,
  });
  if (reqMethod === "HEAD" && (res.status === 405 || res.status === 501)) {
    await res.body?.cancel().catch(() => {});
    return fetch(mediaUrl, {
      method: "GET",
      headers: { ...extraHeaders, Range: extraHeaders["Range"] || "bytes=0-0" },
      redirect: "follow",
      signal,
    });
  }
  return res;
}

async function resolveTargetUrl(
  payload: NonNullable<ReturnType<typeof verifyMunowatchTicket>>,
  forceRefresh = false,
): Promise<string | null> {
  if (payload.kind === "channel") {
    return resolveMunowatchChannelPlayUrl(payload.munowatchId, { forceRefresh });
  }
  if (payload.kind === "series") {
    const res = await resolveMunowatchSeriesPlayUrl(
      payload.munowatchId,
      payload.season ?? 1,
      payload.episode ?? 1,
      { forceRefresh },
    );
    return res?.cdnUrl ?? null;
  }
  return resolveMunowatchPlayUrl(payload.munowatchId, { forceRefresh });
}

async function handleMunowatchPlay(request: Request): Promise<Response> {
  const u = new URL(request.url);
  const ticket = u.searchParams.get("ticket") ?? "";
  const payload = verifyMunowatchTicket(ticket);
  if (!payload) {
    logSecurityEvent({
      event: "video.invalid_ticket",
      severity: "warn",
      request,
      statusCode: 403,
      reason: "Invalid or expired Munowatch playback ticket",
    });
    return new Response(
      JSON.stringify({ error: "invalid_ticket", message: "Invalid or expired playback ticket" }),
      {
        status: 403,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      },
    );
  }

  const targetUrlPromise = resolveTargetUrl(payload, false).catch(() => null);

  if (payload.isFreePreview) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const gate = await checkFreePreviewPlaybackAllowed(supabaseAdmin, payload.userId);
    if (!gate.allowed) {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "info",
        request,
        userId: payload.userId,
        statusCode: 403,
        reason: "Free preview allowance exhausted",
      });
      return new Response(
        JSON.stringify({
          error: "subscription_required",
          message:
            "Your free viewing time has ended. Subscribe now to enjoy unlimited movies and series.",
        }),
        {
          status: 403,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        },
      );
    }
  } else {
    const hasPaidAccess = await verifyCachedPaidEntitlement(payload.userId);
    if (!hasPaidAccess) {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "warn",
        request,
        userId: payload.userId,
        statusCode: 403,
        reason: "Paid playback ticket denied: subscription no longer active",
      });
      return new Response(
        JSON.stringify({
          error: "subscription_required",
          message: "An active subscription is required to continue watching.",
        }),
        {
          status: 403,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        },
      );
    }
  }

  const reqMethod: "GET" | "HEAD" = request.method === "HEAD" ? "HEAD" : "GET";
  const extraHeaders: Record<string, string> = {};
  const range = request.headers.get("range");
  // Cap open-ended GET Range requests to fast 2–4 MB chunks so serverless functions
  // return immediately for MP4 header + moov seeking without hitting response limits.
  if (reqMethod === "GET") {
    extraHeaders["Range"] = boundMunowatchProxyRange(range);
  } else if (range) {
    extraHeaders["Range"] = range;
  }

  try {
    let resolvedUrl = await targetUrlPromise;
    if (!resolvedUrl || !isSafeMunowatchMediaUrl(resolvedUrl)) {
      return new Response(
        JSON.stringify({
          error: "playback_unavailable",
          message: "Munowatch media URL could not be resolved.",
        }),
        {
          status: 502,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        },
      );
    }

    let upstream = await fetchUpstreamMedia(resolvedUrl, extraHeaders, request.signal, reqMethod);

    if (
      upstream.status === 401 ||
      upstream.status === 403 ||
      upstream.status === 404 ||
      upstream.status === 410
    ) {
      await upstream.body?.cancel().catch(() => {});
      if (payload.kind !== "series") {
        await invalidateMunowatchPlayUrl(payload.munowatchId);
      }
      resolvedUrl = await resolveTargetUrl(payload, true);
      if (resolvedUrl && isSafeMunowatchMediaUrl(resolvedUrl)) {
        upstream = await fetchUpstreamMedia(resolvedUrl, extraHeaders, request.signal, reqMethod);
      }
    }

    if (
      (!upstream.ok && upstream.status !== 206) ||
      !isPlayableMediaContentType(upstream.headers.get("content-type"))
    ) {
      await upstream.body?.cancel().catch(() => {});
      return new Response(
        JSON.stringify({ error: "playback_unavailable", message: "Upstream stream unavailable." }),
        {
          status: upstream.status >= 400 ? upstream.status : 502,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        },
      );
    }

    const headers = new Headers();
    const rawCt = upstream.headers.get("content-type");
    const normalizedCt =
      !rawCt || rawCt.toLowerCase().includes("application/octet-stream") ? "video/mp4" : rawCt;
    headers.set("Content-Type", normalizedCt);
    for (const key of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
      const val = upstream.headers.get(key);
      if (val) headers.set(key, val);
    }
    if (!headers.has("accept-ranges")) headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
    headers.set("CDN-Cache-Control", "no-store");
    headers.set("Pragma", "no-cache");

    if (reqMethod === "HEAD") {
      await upstream.body?.cancel().catch(() => {});
      return new Response(null, { status: upstream.status, headers });
    }

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    if (isAbortError(err, request)) {
      return new Response(null, { status: 499 });
    }
    console.error("[Munowatch play proxy] error:", err);
    return new Response("Playback unavailable", { status: 502 });
  }
}

export const Route = createFileRoute("/api/munowatch/play")({
  server: {
    handlers: {
      GET: async ({ request }) => handleMunowatchPlay(request),
      HEAD: async ({ request }) => handleMunowatchPlay(request),
    },
  },
});
