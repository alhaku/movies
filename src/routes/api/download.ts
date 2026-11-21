import { createFileRoute } from "@tanstack/react-router";
import {
  serveDownloadRequest,
  verifyDownloadTicket,
  type DownloadTarget,
} from "@/lib/download.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";

async function handleDownload(request: Request): Promise<Response> {
  const u = new URL(request.url);
  const ticket = u.searchParams.get("ticket");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  if (ticket) {
    const payload = verifyDownloadTicket(ticket);
    if (!payload) {
      return new Response(
        JSON.stringify({ error: "Invalid or expired download link. Please tap Download again." }),
        { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } },
      );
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

  // Fallback: Bearer JWT + movieId/episodeId query params
  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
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
  return serveDownloadRequest(request, supabaseAdmin, authUser.userId, target);
}

export const Route = createFileRoute("/api/download")({
  server: {
    handlers: {
      GET: async ({ request }) => handleDownload(request),
      HEAD: async ({ request }) => handleDownload(request),
    },
  },
});
