import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { isAbortError } from "@/lib/error-capture";
import { buildEpisodePlayUrl, buildPlayUrl, fetchYocinemaAsset } from "@/lib/yocinema.server";

const SECRET = process.env["YOCINEMA_TICKET_SECRET"] || process.env["YOCINEMA_API_KEY"] || "moviestream-playback-ticket";

export function signPlaybackTicket(payload: {
  yocinemaId: string;
  season?: number | null;
  episode?: number | null;
  exp: number;
}): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyPlaybackTicket(ticket: string): {
  yocinemaId: string;
  season?: number | null;
  episode?: number | null;
  exp: number;
} | null {
  const [data, sig] = ticket.split(".");
  if (!data || !sig) return null;
  const expected = crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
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
          return new Response("Invalid or expired playback ticket", { status: 403 });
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
