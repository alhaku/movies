import { createFileRoute } from "@tanstack/react-router";
import {
  resolveDownloadSource,
  signDownloadTicket,
  type DownloadTarget,
} from "@/lib/download.server";
import {
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";

export const Route = createFileRoute("/api/mobile/download")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      POST: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401);
        }

        let body: { movieId?: string; episodeId?: string } = {};
        try {
          body = (await request.json()) as { movieId?: string; episodeId?: string };
        } catch {
          return mobileJson({ error: "Invalid JSON body" }, 400);
        }

        if (!body.movieId && !body.episodeId) {
          return mobileJson({ error: "movieId or episodeId is required" }, 400);
        }

        const target: DownloadTarget = body.movieId
          ? { movieId: body.movieId }
          : { episodeId: body.episodeId! };

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const resolved = await resolveDownloadSource(supabaseAdmin, authUser.userId, target, {
          probeUpstream: true,
          signal: request.signal,
        });

        if (!resolved.ok) {
          if (resolved.reason === "premium-required") {
            return mobileJson({ ok: false, reason: "premium-required" }, 403);
          }
          return mobileJson(
            { ok: false, reason: resolved.reason, message: resolved.message },
            404,
          );
        }

        const ticket = signDownloadTicket({
          userId: authUser.userId,
          ...(body.movieId ? { movieId: body.movieId } : { episodeId: body.episodeId! }),
          filename: resolved.filename,
          ...(resolved.yocinemaAudioType ? { audioType: resolved.yocinemaAudioType } : {}),
          ...(resolved.yocinemaEndpoint ? { endpoint: resolved.yocinemaEndpoint } : {}),
          exp: Math.floor(Date.now() / 1000) + 60 * 30,
        });

        return mobileJson({
          ok: true,
          url: resolveMobileAssetUrl(`/api/download?ticket=${encodeURIComponent(ticket)}`, request),
          resumable: true,
          filename: resolved.filename,
          sizeBytes: resolved.sizeBytes,
        });
      },
    },
  },
});
