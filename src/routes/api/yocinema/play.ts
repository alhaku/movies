import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { checkFreePreviewPlaybackAllowed } from "@/lib/access.server";
import { getServerEnv } from "@/lib/env.server";
import { isAbortError } from "@/lib/error-capture";
import {
  buildEpisodePlayUrl,
  buildPlayUrl,
  fetchYocinemaAsset,
  invalidateYocinemaPlayRedirect,
  resolveYocinemaPlayRedirect,
} from "@/lib/yocinema.server";

let ephemeralPlaybackSecret: string | null = null;

function getPlaybackTicketSecret(): Buffer {
  const baseSecret =
    getServerEnv("YOCINEMA_API_KEY") ||
    getServerEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (baseSecret) {
    return crypto
      .createHmac("sha256", baseSecret)
      .update("moviestream:playback-ticket:v1")
      .digest();
  }
  if (!ephemeralPlaybackSecret) {
    ephemeralPlaybackSecret = crypto.randomBytes(32).toString("hex");
  }
  return crypto
    .createHmac("sha256", ephemeralPlaybackSecret)
    .update("moviestream:playback-ticket:v1")
    .digest();
}

export type PlaybackTicketPayload = {
  yocinemaId: string;
  season?: number | null;
  episode?: number | null;
  audioType?: "translated" | "original";
  userId?: string;
  isFreePreview?: boolean;
  exp: number;
};

export function signPlaybackTicket(payload: PlaybackTicketPayload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getPlaybackTicketSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyPlaybackTicket(ticket: string): PlaybackTicketPayload | null {
  const [data, sig] = ticket.split(".");
  if (!data || !sig) return null;
  const expected = crypto.createHmac("sha256", getPlaybackTicketSecret()).update(data).digest("base64url");
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as PlaybackTicketPayload;
    if (!parsed?.yocinemaId || !parsed?.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isPlayableVideoContentType(ct: string | null): boolean {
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

function buildTargetUrl(payload: PlaybackTicketPayload, audioType: "translated" | "original"): string {
  return payload.season != null && payload.episode != null
    ? buildEpisodePlayUrl(payload.yocinemaId, payload.season, payload.episode, audioType)
    : buildPlayUrl(payload.yocinemaId, audioType);
}

async function fetchDirectCdnVideo(
  cdnUrl: string,
  extraHeaders: Record<string, string>,
  signal: AbortSignal,
  reqMethod: "GET" | "HEAD",
): Promise<Response> {
  const res = await fetch(cdnUrl, {
    method: reqMethod,
    headers: extraHeaders,
    redirect: "follow",
    signal,
  });
  if (reqMethod === "HEAD" && (res.status === 405 || res.status === 501)) {
    await res.body?.cancel().catch(() => {});
    return fetch(cdnUrl, {
      method: "GET",
      headers: { ...extraHeaders, Range: extraHeaders["Range"] || "bytes=0-0" },
      redirect: "follow",
      signal,
    });
  }
  return res;
}

async function handlePlay(request: Request): Promise<Response> {
  const u = new URL(request.url);
  const ticket = u.searchParams.get("ticket") ?? "";
  const payload = verifyPlaybackTicket(ticket);
  if (!payload) {
    return new Response(
      JSON.stringify({ error: "invalid_ticket", message: "Invalid or expired playback ticket" }),
      {
        status: 403,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      },
    );
  }

  const primaryAudio: "translated" | "original" = payload.audioType ?? "translated";

  // Start resolving the cached Hop-1 CDN URL in parallel with free-preview enforcement
  // so Supabase checks and YoCinema Hop-1 overlap rather than stacking sequentially.
  const playTargetPromise = resolveYocinemaPlayRedirect({
    yocinemaId: payload.yocinemaId,
    season: payload.season,
    episode: payload.episode,
    audioType: primaryAudio,
    signal: request.signal,
  }).catch(() => null);

  // Re-verify subscription and remaining preview allowance on every free-preview request
  // so direct API calls or range fetches cannot bypass the 2-minute viewing restriction.
  if (payload.isFreePreview) {
    if (!payload.userId) {
      return new Response(
        JSON.stringify({ error: "subscription_required", message: "Authentication required for playback." }),
        { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } },
      );
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const gate = await checkFreePreviewPlaybackAllowed(supabaseAdmin, payload.userId);
    if (!gate.allowed) {
      return new Response(
        JSON.stringify({
          error: "subscription_required",
          message: "Your free viewing time has ended. Subscribe now to enjoy unlimited movies and series.",
        }),
        { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } },
      );
    }
  }

  const extraHeaders: Record<string, string> = {};
  const range = request.headers.get("range");
  if (range) extraHeaders["Range"] = range;
  const reqMethod: "GET" | "HEAD" = request.method === "HEAD" ? "HEAD" : "GET";

  try {
    let upstream: Response | null = null;
    const resolvedTarget = await playTargetPromise;

    // Fast path: stream directly from the cached Hop-1 CDN URL (~160-260ms, zero YoCinema API hop!)
    if (resolvedTarget?.cdnUrl) {
      let res = await fetchDirectCdnVideo(resolvedTarget.cdnUrl, extraHeaders, request.signal, reqMethod);
      // If cached signed CDN token expired (401/403/404/410), invalidate and refresh Hop-1 once
      if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410) {
        await res.body?.cancel().catch(() => {});
        await invalidateYocinemaPlayRedirect({
          yocinemaId: payload.yocinemaId,
          season: payload.season,
          episode: payload.episode,
          audioType: primaryAudio,
        });
        const refreshed = await resolveYocinemaPlayRedirect({
          yocinemaId: payload.yocinemaId,
          season: payload.season,
          episode: payload.episode,
          audioType: primaryAudio,
          signal: request.signal,
          forceRefresh: true,
        });
        if (refreshed?.cdnUrl) {
          res = await fetchDirectCdnVideo(refreshed.cdnUrl, extraHeaders, request.signal, reqMethod);
        }
      }
      if ((res.ok || res.status === 206) && isPlayableVideoContentType(res.headers.get("content-type"))) {
        upstream = res;
      } else {
        await res.body?.cancel().catch(() => {});
      }
    }

    // Fallback path: only used when Hop-1 returned a direct non-redirecting stream (cdnUrl === null).
    // When resolvedTarget is null, resolveYocinemaPlayRedirect already tried both audio tracks —
    // avoid stacking another 16s of duplicate upstream retries inside the same request.
    if (!upstream && resolvedTarget && !resolvedTarget.cdnUrl) {
      const res = await fetchYocinemaAsset(
        buildTargetUrl(payload, resolvedTarget.audioType),
        extraHeaders,
        request.signal,
        reqMethod,
      );
      if ((res.ok || res.status === 206) && isPlayableVideoContentType(res.headers.get("content-type"))) {
        upstream = res;
      } else {
        await res.body?.cancel().catch(() => {});
      }
    }

    if (!upstream || (!upstream.ok && upstream.status !== 206) || !isPlayableVideoContentType(upstream.headers.get("content-type"))) {
      await upstream?.body?.cancel().catch(() => {});
      return new Response(
        JSON.stringify({ error: "playback_unavailable", message: "Video stream is currently unavailable." }),
        {
          status: upstream && upstream.status >= 400 ? upstream.status : 502,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        },
      );
    }

    const headers = new Headers();
    const rawCt = upstream.headers.get("content-type");
    const normalizedCt =
      !rawCt || rawCt.toLowerCase().includes("application/octet-stream") ? "video/mp4" : rawCt;
    headers.set("Content-Type", normalizedCt);
    for (const key of ["content-length", "content-range", "accept-ranges"]) {
      const val = upstream.headers.get(key);
      if (val) headers.set(key, val);
    }
    if (!headers.has("accept-ranges")) headers.set("Accept-Ranges", "bytes");
    // Signed playback tickets are user-scoped and time-limited — never allow public or CDN caching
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
    console.error("[YOCINEMA play proxy] error:", err);
    return new Response("Playback unavailable", { status: 502 });
  }
}

export const Route = createFileRoute("/api/yocinema/play")({
  server: {
    handlers: {
      GET: async ({ request }) => handlePlay(request),
      HEAD: async ({ request }) => handlePlay(request),
    },
  },
});
