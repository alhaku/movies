import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { getRemainingPreviewSeconds, verifyActiveSubscription } from "@/lib/access.server";
import { getServerEnv } from "@/lib/env.server";
import { isAbortError } from "@/lib/error-capture";
import { buildEpisodePlayUrl, buildPlayUrl, fetchYocinemaAsset } from "@/lib/yocinema.server";

let ephemeralPlaybackSecret: string | null = null;

function getPlaybackTicketSecret(): string {
  const configured =
    getServerEnv("YOCINEMA_TICKET_SECRET") ||
    getServerEnv("YOCINEMA_API_KEY") ||
    getServerEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (configured) return configured;
  if (!ephemeralPlaybackSecret) {
    ephemeralPlaybackSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralPlaybackSecret;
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
    const access = await verifyActiveSubscription(supabaseAdmin, payload.userId);
    if (!access.hasUnlimitedAccess) {
      const remaining = await getRemainingPreviewSeconds(supabaseAdmin, payload.userId);
      if (remaining <= 0) {
        return new Response(
          JSON.stringify({
            error: "subscription_required",
            message: "Your free viewing time has ended. Subscribe now to enjoy unlimited movies and series.",
          }),
          { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } },
        );
      }
    }
  }

  const primaryAudio: "translated" | "original" = payload.audioType ?? "translated";
  const candidateAudios: Array<"translated" | "original"> =
    primaryAudio === "translated" ? ["translated", "original"] : ["original", "translated"];

  const extraHeaders: Record<string, string> = {};
  const range = request.headers.get("range");
  if (range) extraHeaders["Range"] = range;
  const reqMethod: "GET" | "HEAD" = request.method === "HEAD" ? "HEAD" : "GET";

  try {
    let upstream: Response | null = null;
    for (const audio of candidateAudios) {
      const res = await fetchYocinemaAsset(
        buildTargetUrl(payload, audio),
        extraHeaders,
        request.signal,
        reqMethod,
      );
      const okStatus = res.ok || res.status === 206;
      const playableCt = isPlayableVideoContentType(res.headers.get("content-type"));
      if (okStatus && playableCt) {
        upstream = res;
        break;
      }
      if (!upstream) upstream = res;
      else await res.body?.cancel().catch(() => {});
      // Cancel failed primary attempt body before retrying fallback audio track
      if (upstream === res && candidateAudios.length > 1 && audio === candidateAudios[0]) {
        await res.body?.cancel().catch(() => {});
        upstream = null;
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
    // Signed playback tickets are user-scoped and time-limited — never allow public or proxy caching
    headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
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
