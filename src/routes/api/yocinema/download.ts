import { createFileRoute } from "@tanstack/react-router";
import {
  serveDownloadRequest,
  verifyDownloadTicket,
  type DownloadTarget,
} from "@/lib/download.server";

async function resolveUserId(request: Request): Promise<string | null> {
  const u = new URL(request.url);
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : u.searchParams.get("token");
  if (!token) return null;

  const { resolveServerSupabaseConfig } = await import("@/lib/supabase-url.server");
  const { createDirectSupabaseFetch } = await import("@/lib/supabase-config");
  const config = resolveServerSupabaseConfig();
  if (!config.url || !config.publishableKey) {
    const { verifyLocalToken } = await import("@/integrations/supabase/local-store.server");
    const claims = verifyLocalToken(token);
    return claims?.sub ?? null;
  }

  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(config.url, config.publishableKey, {
    global: {
      fetch: createDirectSupabaseFetch(config.publishableKey),
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await sb.auth.getClaims(token);
  if (data?.claims?.sub) return data.claims.sub;
  const userRes = await sb.auth.getUser(token);
  return userRes.data?.user?.id ?? null;
}

async function handleYocinemaDownload(request: Request): Promise<Response> {
  const u = new URL(request.url);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const ticket = u.searchParams.get("ticket");
  if (ticket) {
    const payload = verifyDownloadTicket(ticket);
    if (!payload) {
      return new Response(JSON.stringify({ error: "Invalid or expired download link" }), {
        status: 403,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }
    const target: DownloadTarget = payload.movieId
      ? { movieId: payload.movieId }
      : { episodeId: payload.episodeId! };
    return serveDownloadRequest(request, supabaseAdmin, payload.userId, target, {
      overrideFilename: payload.filename,
      ...(payload.audioType ? { preferredAudioType: payload.audioType } : {}),
      ...(payload.endpoint ? { preferredEndpoint: payload.endpoint } : {}),
    });
  }

  const userId = await resolveUserId(request);
  if (!userId) {
    return new Response(JSON.stringify({ error: "Authentication required" }), {
      status: 401,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  const movieId = u.searchParams.get("movieId");
  const episodeId = u.searchParams.get("episodeId");
  if (!movieId && !episodeId) {
    return new Response(JSON.stringify({ error: "Missing movieId or episodeId" }), {
      status: 400,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  const target: DownloadTarget = movieId ? { movieId } : { episodeId: episodeId! };
  return serveDownloadRequest(request, supabaseAdmin, userId, target);
}

export const Route = createFileRoute("/api/yocinema/download")({
  server: {
    handlers: {
      GET: async ({ request }) => handleYocinemaDownload(request),
      HEAD: async ({ request }) => handleYocinemaDownload(request),
    },
  },
});
