import { createFileRoute } from "@tanstack/react-router";
import {
  serveDownloadRequest,
  verifyDownloadTicket,
  type DownloadTarget,
} from "@/lib/download.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";
import { logSecurityEvent } from "@/lib/security-log.server";
import { StrictUuidSchema } from "@/lib/validation.server";

async function handleYocinemaDownload(request: Request): Promise<Response> {
  const u = new URL(request.url);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const ticket = u.searchParams.get("ticket");
  if (ticket) {
    const payload = verifyDownloadTicket(ticket);
    if (!payload) {
      logSecurityEvent({
        event: "video.invalid_ticket",
        severity: "warn",
        request,
        statusCode: 403,
        reason: "Invalid or expired download ticket",
      });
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

  // Strictly require Authorization Bearer header (never accept raw JWT in URL query strings)
  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    logSecurityEvent({
      event: "auth.unauthorized",
      severity: "warn",
      request,
      statusCode: 401,
      reason: "Unauthenticated download request",
    });
    return new Response(JSON.stringify({ error: "Authentication required" }), {
      status: 401,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  const rawMovieId = u.searchParams.get("movieId");
  const rawEpisodeId = u.searchParams.get("episodeId");
  const movieId = rawMovieId ? StrictUuidSchema.safeParse(rawMovieId) : null;
  const episodeId = rawEpisodeId ? StrictUuidSchema.safeParse(rawEpisodeId) : null;
  if ((!movieId || !movieId.success) && (!episodeId || !episodeId.success)) {
    return new Response(JSON.stringify({ error: "Valid movieId or episodeId UUID is required" }), {
      status: 400,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  const target: DownloadTarget =
    movieId && movieId.success ? { movieId: movieId.data } : { episodeId: episodeId!.data! };
  return serveDownloadRequest(request, supabaseAdmin, authUser.userId, target);
}

export const Route = createFileRoute("/api/yocinema/download")({
  server: {
    handlers: {
      GET: async ({ request }) => handleYocinemaDownload(request),
      HEAD: async ({ request }) => handleYocinemaDownload(request),
    },
  },
});
