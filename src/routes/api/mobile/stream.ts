import { createFileRoute } from "@tanstack/react-router";
import { getRemainingPreviewSeconds, verifyActiveSubscription } from "@/lib/access.server";
import { getServerEnv } from "@/lib/env.server";
import { FREE_PREVIEW_SECONDS } from "@/lib/subscription-rules";
import {
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";

function appendStreamToken(rawUrl: string, token: string, audioType: "translated" | "original"): string {
  const u = new URL(rawUrl);
  u.searchParams.set("streamToken", token);
  if (!u.searchParams.has("type")) u.searchParams.set("type", audioType);
  return u.toString();
}

export const Route = createFileRoute("/api/mobile/stream")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),

      /** GET /api/mobile/stream -> Server-verified viewing access status & remaining preview seconds. */
      GET: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const verification = await verifyActiveSubscription(supabaseAdmin, authUser.userId);
        const previewRemaining = verification.hasUnlimitedAccess
          ? null
          : await getRemainingPreviewSeconds(supabaseAdmin, authUser.userId);

        return mobileJson(
          {
            hasUnlimitedAccess: verification.hasUnlimitedAccess,
            reason: verification.reason,
            planName: verification.planName,
            expiresAt: verification.expiresAt,
            previewRemaining,
            previewLimitSeconds: FREE_PREVIEW_SECONDS,
          },
          200,
          request,
        );
      },

      /** POST /api/mobile/stream -> Authorize movie or episode stream with server-enforced 2-minute rule. */
      POST: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }

        let body: { movieId?: string; episodeId?: string } = {};
        try {
          body = (await request.json()) as { movieId?: string; episodeId?: string };
        } catch {
          return mobileJson({ error: "Invalid JSON body" }, 400, request);
        }

        if (!body.movieId && !body.episodeId) {
          return mobileJson({ error: "movieId or episodeId is required" }, 400, request);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const verification = await verifyActiveSubscription(supabaseAdmin, authUser.userId);
        const premium = verification.hasUnlimitedAccess;

        let previewRemaining: number | null = null;
        if (!premium) {
          previewRemaining = await getRemainingPreviewSeconds(supabaseAdmin, authUser.userId);
          if (previewRemaining <= 0) {
            return mobileJson(
              {
                ok: false,
                reason: "preview-used",
                previewRemaining: 0,
              },
              200,
              request,
            );
          }
        }

        const q = supabaseAdmin.from("media_sources").select("*");
        const { data: src } = await (
          body.movieId ? q.eq("movie_id", body.movieId) : q.eq("episode_id", body.episodeId!)
        ).maybeSingle();

        // Fallback to yocinema_id on movies or episodes/series when media_sources row is not yet populated
        let yocinemaMovieId: string | null = src?.yocinema_movie_id ?? null;
        let yocinemaSeason: number | null = src?.yocinema_season ?? null;
        let yocinemaEpisode: number | null = src?.yocinema_episode ?? null;

        if (!yocinemaMovieId && body.movieId) {
          const { data: movieRow } = await supabaseAdmin
            .from("movies")
            .select("yocinema_id")
            .eq("id", body.movieId)
            .maybeSingle();
          if (movieRow?.yocinema_id) {
            yocinemaMovieId = movieRow.yocinema_id;
          }
        } else if (!yocinemaMovieId && body.episodeId) {
          const { data: epRow } = await supabaseAdmin
            .from("episodes")
            .select("season_number, episode_number, series(yocinema_id)")
            .eq("id", body.episodeId)
            .maybeSingle();
          const seriesMeta = epRow?.series as { yocinema_id?: string | null } | null | undefined;
          if (seriesMeta?.yocinema_id) {
            yocinemaMovieId = seriesMeta.yocinema_id;
            yocinemaSeason = epRow?.season_number ?? 1;
            yocinemaEpisode = epRow?.episode_number ?? 1;
          }
        }

        if (!src && !yocinemaMovieId) {
          return mobileJson({ ok: false, reason: "not-found" }, 404, request);
        }

        let url = src?.video_url ?? "";
        let provider: "yocinema" | "bunny" | "storage" | "direct" = "direct";

        if (yocinemaMovieId) {
          const yo = await import("@/lib/yocinema.server");
          if (!yo.yocinemaConfigured()) {
            return mobileJson(
              {
                ok: false,
                reason: "provider-error",
                message: "Streaming provider API key is not configured on the server.",
              },
              503,
              request,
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
              yocinemaId: yocinemaMovieId,
              season: yocinemaSeason,
              episode: yocinemaEpisode,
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
              const isEp = yocinemaSeason != null && yocinemaEpisode != null;
              const { streamToken } = await yo.createStreamToken(yocinemaMovieId);

              let audioType: "translated" | "original" = "translated";
              let streamMeta = await (
                isEp
                  ? yo.getEpisodeStream(yocinemaMovieId, yocinemaSeason!, yocinemaEpisode!, "translated")
                  : yo.getMovieStream(yocinemaMovieId, "translated")
              ).catch(() => null);

              if (!streamMeta?.streamUrl) {
                const origMeta = await (
                  isEp
                    ? yo.getEpisodeStream(yocinemaMovieId, yocinemaSeason!, yocinemaEpisode!, "original")
                    : yo.getMovieStream(yocinemaMovieId, "original")
                ).catch(() => null);
                if (origMeta?.streamUrl) {
                  streamMeta = origMeta;
                  audioType = "original";
                }
              }

              const basePlay =
                streamMeta?.streamUrl ||
                (isEp
                  ? yo.buildEpisodePlayUrl(yocinemaMovieId, yocinemaSeason!, yocinemaEpisode!, audioType)
                  : yo.buildPlayUrl(yocinemaMovieId, audioType));

              url = appendStreamToken(basePlay, streamToken, audioType);
            } catch {
              const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");
              const ticket = signPlaybackTicket({
                yocinemaId: yocinemaMovieId,
                season: yocinemaSeason,
                episode: yocinemaEpisode,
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
        } else if (src) {
          const cdn = getServerEnv("BUNNY_STREAM_CDN_HOSTNAME")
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
          return mobileJson({ ok: false, reason: "not-found" }, 404, request);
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

        return mobileJson(
          {
            ok: true,
            url: resolveMobileAssetUrl(url, request),
            subtitleUrl: src?.subtitle_url ? resolveMobileAssetUrl(src.subtitle_url, request) : null,
            subtitleLabel: src?.subtitle_label ?? null,
            previewRemaining,
            provider,
          },
          200,
          request,
        );
      },
    },
  },
});
