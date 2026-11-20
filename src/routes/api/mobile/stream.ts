import { createFileRoute } from "@tanstack/react-router";
import { getRemainingPreviewSeconds, verifyActiveSubscription } from "@/lib/access.server";
import { FREE_PREVIEW_SECONDS } from "@/lib/subscription-rules";
import {
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";

function appendStreamToken(rawUrl: string, token: string): string {
  const u = new URL(rawUrl);
  u.searchParams.set("streamToken", token);
  if (!u.searchParams.has("type")) u.searchParams.set("type", "translated");
  return u.toString();
}

export const Route = createFileRoute("/api/mobile/stream")({
  server: {
    handlers: {
      OPTIONS: async () => mobileOptions(),

      /** GET /api/mobile/stream -> Server-verified viewing access status & remaining preview seconds. */
      GET: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const verification = await verifyActiveSubscription(supabaseAdmin, authUser.userId);
        const previewRemaining = verification.hasUnlimitedAccess
          ? null
          : await getRemainingPreviewSeconds(supabaseAdmin, authUser.userId);

        return mobileJson({
          hasUnlimitedAccess: verification.hasUnlimitedAccess,
          reason: verification.reason,
          planName: verification.planName,
          expiresAt: verification.expiresAt,
          previewRemaining,
          previewLimitSeconds: FREE_PREVIEW_SECONDS,
        });
      },

      /** POST /api/mobile/stream -> Authorize movie or episode stream with server-enforced 2-minute rule. */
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

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const verification = await verifyActiveSubscription(supabaseAdmin, authUser.userId);
        const premium = verification.hasUnlimitedAccess;

        let previewRemaining: number | null = null;
        if (!premium) {
          previewRemaining = await getRemainingPreviewSeconds(supabaseAdmin, authUser.userId);
          if (previewRemaining <= 0) {
            return mobileJson({
              ok: false,
              reason: "preview-used",
              previewRemaining: 0,
            });
          }
        }

        const q = supabaseAdmin.from("media_sources").select("*");
        const { data: src } = await (
          body.movieId ? q.eq("movie_id", body.movieId) : q.eq("episode_id", body.episodeId!)
        ).maybeSingle();

        if (!src) {
          return mobileJson({ ok: false, reason: "not-found" }, 404);
        }

        let url = src.video_url ?? "";
        let provider: "yocinema" | "bunny" | "storage" | "direct" = "direct";

        if (src.yocinema_movie_id) {
          const yo = await import("@/lib/yocinema.server");
          if (!yo.yocinemaConfigured()) {
            return mobileJson(
              {
                ok: false,
                reason: "provider-error",
                message: "Streaming provider API key is not configured on the server.",
              },
              503,
            );
          }
          provider = "yocinema";

          if (!premium) {
            const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");
            const ticketTtl = Math.max(
              25,
              Math.min(FREE_PREVIEW_SECONDS + 20, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 20),
            );
            const ticket = signPlaybackTicket({
              yocinemaId: src.yocinema_movie_id,
              season: src.yocinema_season,
              episode: src.yocinema_episode,
              userId: authUser.userId,
              isFreePreview: true,
              exp: Math.floor(Date.now() / 1000) + ticketTtl,
            });
            url = resolveMobileAssetUrl(
              `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`,
              request,
            );
          } else {
            try {
              const [{ streamToken }, streamMeta] = await Promise.all([
                yo.createStreamToken(src.yocinema_movie_id),
                (src.yocinema_season != null && src.yocinema_episode != null
                  ? yo.getEpisodeStream(
                      src.yocinema_movie_id,
                      src.yocinema_season,
                      src.yocinema_episode,
                      "translated",
                    )
                  : yo.getMovieStream(src.yocinema_movie_id, "translated")
                ).catch(() => null),
              ]);

              const basePlay =
                streamMeta?.streamUrl ||
                (src.yocinema_season != null && src.yocinema_episode != null
                  ? yo.buildEpisodePlayUrl(
                      src.yocinema_movie_id,
                      src.yocinema_season,
                      src.yocinema_episode,
                      "translated",
                    )
                  : yo.buildPlayUrl(src.yocinema_movie_id, "translated"));

              url = appendStreamToken(basePlay, streamToken);
            } catch {
              const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");
              const ticket = signPlaybackTicket({
                yocinemaId: src.yocinema_movie_id,
                season: src.yocinema_season,
                episode: src.yocinema_episode,
                userId: authUser.userId,
                isFreePreview: false,
                exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4,
              });
              url = resolveMobileAssetUrl(
                `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`,
                request,
              );
            }
          }
        } else {
          const cdn = process.env["BUNNY_STREAM_CDN_HOSTNAME"]
            ?.replace(/^https?:\/\//, "")
            .replace(/\/$/, "");
          if (src.bunny_video_id && cdn) {
            url = `https://${cdn}/${src.bunny_video_id}/playlist.m3u8`;
            provider = "bunny";
          }
          if (src.video_path && !src.bunny_video_id) {
            const ttl = premium
              ? 60 * 60 * 4
              : Math.max(30, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 15);
            const { data: signed } = await supabaseAdmin.storage
              .from("videos")
              .createSignedUrl(src.video_path, ttl);
            if (signed?.signedUrl) {
              url = signed.signedUrl;
              provider = "storage";
            }
          }
        }

        if (!url) {
          return mobileJson({ ok: false, reason: "not-found" }, 404);
        }

        if (body.movieId && premium) {
          const { data: m } = await supabaseAdmin
            .from("movies")
            .select("view_count")
            .eq("id", body.movieId)
            .maybeSingle();
          if (m) {
            await supabaseAdmin
              .from("movies")
              .update({ view_count: m.view_count + 1 })
              .eq("id", body.movieId);
          }
        }

        return mobileJson({
          ok: true,
          url: resolveMobileAssetUrl(url, request),
          subtitleUrl: src.subtitle_url ? resolveMobileAssetUrl(src.subtitle_url, request) : null,
          subtitleLabel: src.subtitle_label ?? null,
          previewRemaining,
          provider,
        });
      },
    },
  },
});
