import { createFileRoute } from "@tanstack/react-router";
import { checkFreePreviewPlaybackAllowed, verifyActiveSubscription } from "@/lib/access.server";
import { HIDE_ALL_PUBLIC_CATALOG, MUNOWATCH_API_DISCONNECTED } from "@/lib/catalog";
import { isAbortError } from "@/lib/error-capture";
import {
  boundMunowatchProxyRange,
  fetchMunowatchMediaSafe,
  invalidateMunowatchPlayUrl,
  isSafeMunowatchMediaUrl,
  resolveMunowatchChannelPlayUrl,
  resolveMunowatchPlayUrl,
  resolveMunowatchSeriesPlayUrl,
  unsealMunowatchUpstreamUrl,
  verifyMunowatchTicket,
  type MunowatchPlaybackTicketPayload,
} from "@/lib/munowatch.server";
import { logSecurityEvent } from "@/lib/security-log.server";

// Short-lived entitlement caches prevent 6–8 redundant Supabase DB round-trips during the
// 3–5 initial MP4 byte-range probes while keeping revocation and the 2-minute cutoff strict.
const paidEntitlementCache = new Map<string, { allowed: boolean; expiresAtMs: number }>();
const previewEntitlementCache = new Map<string, { expiresAtMs: number }>();

async function verifyCachedPaidEntitlement(userId: string): Promise<boolean> {
  const now = Date.now();
  const cached = paidEntitlementCache.get(userId);
  if (cached && cached.expiresAtMs > now) return cached.allowed;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const verification = await verifyActiveSubscription(supabaseAdmin, userId);
  if (paidEntitlementCache.size > 2000) {
    paidEntitlementCache.clear();
  }
  paidEntitlementCache.set(userId, {
    allowed: verification.hasUnlimitedAccess,
    expiresAtMs: now + 30_000,
  });
  return verification.hasUnlimitedAccess;
}

async function verifyCachedFreePreviewAllowed(userId: string): Promise<boolean> {
  const now = Date.now();
  const cached = previewEntitlementCache.get(userId);
  if (cached && cached.expiresAtMs > now) return true;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const gate = await checkFreePreviewPlaybackAllowed(supabaseAdmin, userId);
  if (!gate.allowed) {
    previewEntitlementCache.delete(userId);
    return false;
  }
  if (gate.remaining >= 15) {
    if (previewEntitlementCache.size > 2000) {
      previewEntitlementCache.clear();
    }
    previewEntitlementCache.set(userId, { expiresAtMs: now + 5_000 });
  } else {
    previewEntitlementCache.delete(userId);
  }
  return true;
}

const DISCONNECTED_RESPONSE = () =>
  new Response(
    JSON.stringify({
      ok: false,
      error: "Munowatch movie API is disconnected.",
      code: "API_DISCONNECTED",
    }),
    {
      status: 410,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    },
  );

function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function resolveTicketMediaUrl(
  payload: MunowatchPlaybackTicketPayload,
  forceRefresh = false,
): Promise<string | null> {
  if (!forceRefresh && payload.sealedUrl) {
    const unsealed = unsealMunowatchUpstreamUrl(payload.sealedUrl);
    if (unsealed) return unsealed;
  }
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

function isMediaContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const lower = contentType.toLowerCase();
  if (
    lower.includes("text/html") ||
    lower.includes("application/json") ||
    lower.includes("application/xml") ||
    lower.includes("text/xml")
  ) {
    return false;
  }
  return true;
}

async function handleMunowatchPlay(request: Request): Promise<Response> {
  if (MUNOWATCH_API_DISCONNECTED || HIDE_ALL_PUBLIC_CATALOG) {
    return DISCONNECTED_RESPONSE();
  }

  const reqUrl = new URL(request.url);
  const ticket = reqUrl.searchParams.get("ticket")?.trim() ?? "";
  if (!ticket) {
    return jsonError("Missing playback ticket.", 401);
  }

  const payload = verifyMunowatchTicket(ticket);
  if (!payload) {
    logSecurityEvent({
      event: "video.invalid_ticket",
      severity: "warn",
      request,
      statusCode: 403,
      reason: "invalid_or_expired_munowatch_ticket",
    });
    return jsonError("Invalid or expired playback ticket.", 403);
  }

  const hasUnlimitedAccess = await verifyCachedPaidEntitlement(payload.userId);
  if (!hasUnlimitedAccess) {
    if (!payload.isFreePreview) {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "warn",
        request,
        userId: payload.userId,
        statusCode: 403,
        reason: "subscription_required_for_ticket",
      });
      return jsonError("Active subscription required to continue watching.", 403);
    }
    const previewAllowed = await verifyCachedFreePreviewAllowed(payload.userId);
    if (!previewAllowed) {
      logSecurityEvent({
        event: "video.entitlement_denied",
        severity: "info",
        request,
        userId: payload.userId,
        statusCode: 403,
        reason: "free_preview_expired",
      });
      return jsonError("Free preview time has ended. Subscribe to continue watching.", 403);
    }
  }

  let upstreamUrl = await resolveTicketMediaUrl(payload, false).catch(() => null);
  if (!upstreamUrl || !isSafeMunowatchMediaUrl(upstreamUrl)) {
    return jsonError("Stream source is currently unavailable.", 404);
  }

  const isHlsPlaylist = /\.m3u8($|\?)/i.test(upstreamUrl);
  const reqMethod: "GET" | "HEAD" = request.method === "HEAD" ? "HEAD" : "GET";
  const extraHeaders: Record<string, string> = {};

  if (!isHlsPlaylist && payload.kind !== "channel") {
    extraHeaders["Range"] = boundMunowatchProxyRange(request.headers.get("range"));
    const ifRange = request.headers.get("if-range");
    if (ifRange) extraHeaders["If-Range"] = ifRange;
  }

  try {
    let upstream = await fetchMunowatchMediaSafe(upstreamUrl, extraHeaders, request.signal, reqMethod);

    // If cached CDN URL expired or returned 401/403/404/410, refresh upstream once transparently
    if (
      upstream.status === 401 ||
      upstream.status === 403 ||
      upstream.status === 404 ||
      upstream.status === 410
    ) {
      await upstream.body?.cancel().catch(() => {});
      if (payload.kind === "movie" || payload.kind === "episode") {
        await invalidateMunowatchPlayUrl(payload.munowatchId, { markExpired: true });
      }
      const refreshed = await resolveTicketMediaUrl(payload, true).catch(() => null);
      if (refreshed && isSafeMunowatchMediaUrl(refreshed)) {
        upstreamUrl = refreshed;
        upstream = await fetchMunowatchMediaSafe(
          upstreamUrl,
          extraHeaders,
          request.signal,
          reqMethod,
        );
      }
    }

    if (upstream.status === 416) {
      const h416 = new Headers({
        "cache-control": "no-store",
        "accept-ranges": "bytes",
        "x-content-type-options": "nosniff",
      });
      const cr = upstream.headers.get("content-range");
      if (cr) h416.set("Content-Range", cr);
      await upstream.body?.cancel().catch(() => {});
      return new Response(null, { status: 416, headers: h416 });
    }

    const upstreamCt = upstream.headers.get("content-type");
    if ((!upstream.ok && upstream.status !== 206) || !isMediaContentType(upstreamCt)) {
      await upstream.body?.cancel().catch(() => {});
      return jsonError("Unable to stream video from upstream media server.", 502);
    }

    const headers = new Headers();
    const resolvedCt =
      !upstreamCt || upstreamCt.toLowerCase().includes("application/octet-stream")
        ? isHlsPlaylist
          ? "application/vnd.apple.mpegurl"
          : "video/mp4"
        : upstreamCt;

    headers.set("Content-Type", resolvedCt);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, no-store");
    headers.set("X-Content-Type-Options", "nosniff");

    for (const key of ["content-length", "content-range", "etag", "last-modified"]) {
      const val = upstream.headers.get(key);
      if (val) headers.set(key, val);
    }

    if (reqMethod === "HEAD") {
      await upstream.body?.cancel().catch(() => {});
      return new Response(null, { status: upstream.status, headers });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    if (isAbortError(err, request)) {
      return new Response(null, { status: 499 });
    }
    return jsonError("Upstream media stream interrupted.", 502);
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
