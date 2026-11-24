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
  verifyMobileDeviceHeader,
} from "@/lib/mobile-auth.server";

export const Route = createFileRoute("/api/mobile/download")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      POST: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ ok: false, error: "Authentication required" }, 401, request);
        }
        const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
        if (deviceDenied) return deviceDenied;

        let body: { movieId?: string; episodeId?: string } = {};
        try {
          body = (await request.json()) as { movieId?: string; episodeId?: string };
        } catch {
          return mobileJson({ ok: false, error: "Invalid JSON body" }, 400, request);
        }

        if (!body.movieId && !body.episodeId) {
          return mobileJson({ ok: false, error: "movieId or episodeId is required" }, 400, request);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        let resolvedMovieId = body.movieId ?? null;
        if (resolvedMovieId && !/^[0-9a-f-]{36}$/i.test(resolvedMovieId)) {
          const { data: bySlug } = await supabaseAdmin
            .from("movies")
            .select("id")
            .eq("slug", resolvedMovieId)
            .maybeSingle();
          if (bySlug?.id) resolvedMovieId = bySlug.id;
        }

        const target: DownloadTarget = resolvedMovieId
          ? { movieId: resolvedMovieId }
          : { episodeId: body.episodeId! };

        const resolved = await resolveDownloadSource(supabaseAdmin, authUser.userId, target, {
          probeUpstream: true,
          signal: request.signal,
        });

        if (!resolved.ok) {
          if (resolved.reason === "premium-required") {
            return mobileJson(
              {
                ok: false,
                reason: "premium-required",
                error: "Active premium subscription required for downloads",
                message: "Subscribe to a MovieStream plan to download movies and episodes for offline viewing.",
              },
              403,
              request,
            );
          }
          return mobileJson(
            {
              ok: false,
              reason: resolved.reason,
              message: resolved.message ?? "Download is not available for this title.",
              error: resolved.message ?? "Download is not available for this title.",
            },
            404,
            request,
          );
        }

        const ticket = signDownloadTicket({
          userId: authUser.userId,
          ...(resolvedMovieId ? { movieId: resolvedMovieId } : { episodeId: body.episodeId! }),
          filename: resolved.filename,
          ...(resolved.yocinemaAudioType ? { audioType: resolved.yocinemaAudioType } : {}),
          ...(resolved.yocinemaEndpoint ? { endpoint: resolved.yocinemaEndpoint } : {}),
          exp: Math.floor(Date.now() / 1000) + 60 * 60,
        });

        return mobileJson(
          {
            ok: true,
            url: resolveMobileAssetUrl(`/api/download?ticket=${encodeURIComponent(ticket)}`, request),
            resumable: true,
            filename: resolved.filename,
            sizeBytes: resolved.sizeBytes,
          },
          200,
          request,
        );
      },
    },
  },
});
