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

export const Route = createFileRoute("/api/yocinema/play")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const ticket = u.searchParams.get("ticket") ?? "";
        const payload = verifyPlaybackTicket(ticket);
        if (!payload) {
          return new Response(JSON.stringify({ error: "invalid_ticket", message: "Invalid or expired playback ticket" }), {
            status: 403,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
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

        const target =
          payload.season != null && payload.episode != null
            ? buildEpisodePlayUrl(payload.yocinemaId, payload.season, payload.episode, "translated")
            : buildPlayUrl(payload.yocinemaId, "translated");

        const extraHeaders: Record<string, string> = {};
        const range = request.headers.get("range");
        if (range) extraHeaders["Range"] = range;

        try {
          const upstream = await fetchYocinemaAsset(target, extraHeaders, request.signal);
          const headers = new Headers();
          for (const key of ["content-type", "content-length", "content-range", "accept-ranges"]) {
            const val = upstream.headers.get(key);
            if (val) headers.set(key, val);
          }
          if (!headers.has("accept-ranges")) headers.set("Accept-Ranges", "bytes");
          // Signed playback tickets are user-scoped and time-limited — never allow public or proxy caching
          headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
          headers.set("Pragma", "no-cache");
          return new Response(upstream.body, { status: upstream.status, headers });
        } catch (err) {
          if (isAbortError(err, request)) {
            return new Response(null, { status: 499 });
          }
          console.error("[YOCINEMA play proxy] error:", err);
          return new Response("Playback unavailable", { status: 502 });
        }
      },
    },
  },
});
