import { createFileRoute } from "@tanstack/react-router";
import { getRemainingPreviewSeconds, verifyActiveSubscription } from "@/lib/access.server";
import { getServerEnv } from "@/lib/env.server";
import { FREE_PREVIEW_SECONDS } from "@/lib/subscription-rules";
import {
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
  resolveMobileBearerUser,
  verifyMobileDeviceHeader,
} from "@/lib/mobile-auth.server";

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
        const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
        if (deviceDenied) return deviceDenied;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const [verification, rawRemaining] = await Promise.all([
          verifyActiveSubscription(supabaseAdmin, authUser.userId),
          getRemainingPreviewSeconds(supabaseAdmin, authUser.userId),
        ]);
        const previewRemaining = verification.hasUnlimitedAccess ? null : rawRemaining;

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
        const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
        if (deviceDenied) return deviceDenied;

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

        // Start subscription & free-preview verification in parallel with media lookup
        const accessPromise = verifyActiveSubscription(supabaseAdmin, authUser.userId);
        const previewPromise = getRemainingPreviewSeconds(supabaseAdmin, authUser.userId);

        // Resolve movie UUID defensively even if a client passes a slug
        let resolvedMovieId = body.movieId ?? null;
        let movieRowFallback: { id: string; yocinema_id: string | null } | null = null;
        if (resolvedMovieId && !/^[0-9a-f-]{36}$/i.test(resolvedMovieId)) {
          const { data: bySlug } = await supabaseAdmin
            .from("movies")
            .select("id, yocinema_id")
            .eq("slug", resolvedMovieId)
            .maybeSingle();
          if (bySlug) {
            resolvedMovieId = bySlug.id;
            movieRowFallback = bySlug;
          }
        }

        const q = supabaseAdmin.from("media_sources").select("*");
        const historyQuery = supabaseAdmin
          .from("watch_history")
          .select("position_seconds, duration_seconds")
          .eq("user_id", authUser.userId);
        const [verification, rawPreviewRemaining, srcRes, historyRes] = await Promise.all([
          accessPromise,
          previewPromise,
          (resolvedMovieId ? q.eq("movie_id", resolvedMovieId) : q.eq("episode_id", body.episodeId!)).maybeSingle(),
          (resolvedMovieId
            ? historyQuery.eq("movie_id", resolvedMovieId)
            : historyQuery.eq("episode_id", body.episodeId!)
          ).maybeSingle(),
        ]);

        const premium = verification.hasUnlimitedAccess;
        const previewRemaining = premium ? null : rawPreviewRemaining;
        const historyRow = historyRes.data;
        const resumePosition =
          historyRow &&
          typeof historyRow.position_seconds === "number" &&
          historyRow.position_seconds > 0 &&
          !(historyRow.duration_seconds && historyRow.position_seconds > historyRow.duration_seconds - 30)
            ? Math.floor(historyRow.position_seconds)
            : 0;
        if (!premium && (previewRemaining ?? 0) <= 0) {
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

        const src = srcRes.data;
        const {
          buildBunnyEmbedPlaybackUrl,
          buildBunnySignedCdnUrl,
          getBunnyServerConfig,
          resolveBunnySourceFromMediaRow,
        } = await import("@/lib/bunny-stream.server");
        const bunnyCfg = getBunnyServerConfig();
        const bunnyRef = resolveBunnySourceFromMediaRow(
          src,
          bunnyCfg.defaultLibraryId ?? undefined,
          bunnyCfg.cdnHostname ?? undefined,
        );
        const hasBunnyCdnFallback = Boolean(!bunnyRef && src?.bunny_video_id && bunnyCfg.cdnHostname);

        // Fallback to yocinema_id on movies or episodes/series only when Bunny Stream is not configured on media_sources
        let yocinemaMovieId: string | null = src?.yocinema_movie_id ?? null;
        let yocinemaSeason: number | null = src?.yocinema_season ?? null;
        let yocinemaEpisode: number | null = src?.yocinema_episode ?? null;

        if (!bunnyRef && !hasBunnyCdnFallback && !yocinemaMovieId) {
          yocinemaMovieId = movieRowFallback?.yocinema_id ?? null;
          if (!yocinemaMovieId && resolvedMovieId) {
            const { data: movieRow } = await supabaseAdmin
              .from("movies")
              .select("yocinema_id")
              .eq("id", resolvedMovieId)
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
        }

        if (!src && !bunnyRef && !yocinemaMovieId) {
          return mobileJson(
            { ok: false, reason: "not-found", message: "No playable stream found for this title." },
            404,
            request,
          );
        }

        let url = src?.video_url ?? "";
        let embedUrl: string | null = null;
        let bunnyLibraryId: string | null = null;
        let bunnyVideoId: string | null = null;
        let fallbackUrl: string | null = null;
        let provider: "yocinema" | "bunny" | "storage" | "direct" = "direct";

        if (bunnyRef) {
          provider = "bunny";
          bunnyLibraryId = bunnyRef.libraryId;
          bunnyVideoId = bunnyRef.videoId;
          const ttlSeconds = premium
            ? 60 * 60 * 4
            : Math.max(30, Math.min(FREE_PREVIEW_SECONDS + 20, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 20));
          const expiresUnixSec = Math.floor(Date.now() / 1000) + ttlSeconds;
          embedUrl = buildBunnyEmbedPlaybackUrl({
            libraryId: bunnyRef.libraryId,
            videoId: bunnyRef.videoId,
            tokenAuthKey: bunnyCfg.tokenAuthKey,
            expiresUnixSec,
            resumeSeconds: resumePosition,
            autoplay: true,
            preload: true,
            responsive: true,
          });
          const signedHls = bunnyCfg.cdnHostname
            ? buildBunnySignedCdnUrl({
                cdnHostname: bunnyCfg.cdnHostname,
                videoId: bunnyRef.videoId,
                fileName: "playlist.m3u8",
                tokenAuthKey: bunnyCfg.tokenAuthKey,
                expiresUnixSec,
              })
            : null;
          url = signedHls ?? embedUrl;
          fallbackUrl = signedHls ? embedUrl : null;
        } else if (hasBunnyCdnFallback && src?.bunny_video_id && bunnyCfg.cdnHostname) {
          provider = "bunny";
          bunnyVideoId = src.bunny_video_id.trim();
          const ttlSeconds = premium
            ? 60 * 60 * 4
            : Math.max(30, Math.min(FREE_PREVIEW_SECONDS + 20, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 20));
          const expiresUnixSec = Math.floor(Date.now() / 1000) + ttlSeconds;
          url =
            buildBunnySignedCdnUrl({
              cdnHostname: bunnyCfg.cdnHostname,
              videoId: bunnyVideoId,
              fileName: "playlist.m3u8",
              tokenAuthKey: bunnyCfg.tokenAuthKey,
              expiresUnixSec,
            }) ?? `https://${bunnyCfg.cdnHostname}/${bunnyVideoId}/playlist.m3u8`;
        } else if (yocinemaMovieId) {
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
          const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");

          if (!premium) {
            const ticketTtl = Math.max(
              25,
              Math.min(FREE_PREVIEW_SECONDS + 20, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 20),
            );
            const ticket = signPlaybackTicket({
              yocinemaId: yocinemaMovieId,
              season: yocinemaSeason,
              episode: yocinemaEpisode,
              audioType: "translated",
              userId: authUser.userId,
              isFreePreview: true,
              exp: Math.floor(Date.now() / 1000) + ticketTtl,
            });
            url = resolveMobileAssetUrl(
              `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`,
              request,
            );

            const isWorkersRuntime =
              typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
            if (!isWorkersRuntime) {
              void yo
                .resolveYocinemaPlayRedirect({
                  yocinemaId: yocinemaMovieId,
                  season: yocinemaSeason,
                  episode: yocinemaEpisode,
                  audioType: "translated",
                })
                .catch(() => {});
            }
          } else {
            const buildProxyUrl = (chosenAudio: "translated" | "original") => {
              const ticket = signPlaybackTicket({
                yocinemaId: yocinemaMovieId!,
                season: yocinemaSeason,
                episode: yocinemaEpisode,
                audioType: chosenAudio,
                userId: authUser.userId,
                isFreePreview: false,
                exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4,
              });
              return resolveMobileAssetUrl(
                `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`,
                request,
              );
            };

            const resolved = await yo
              .resolveYocinemaPlayRedirect({
                yocinemaId: yocinemaMovieId,
                season: yocinemaSeason,
                episode: yocinemaEpisode,
                audioType: "translated",
              })
              .catch(() => null);

            const audioType = resolved?.audioType ?? "translated";
            const proxyUrl = buildProxyUrl(audioType);

            // Android network_security_config forbids cleartext http:// streams.
            // Prefer the resolved direct HTTPS CDN URL (~160ms/Range) with our signed HTTPS proxy as fallbackUrl.
            if (resolved?.cdnUrl && resolved.cdnUrl.startsWith("https://")) {
              url = resolved.cdnUrl;
              fallbackUrl = proxyUrl;
            } else {
              url = proxyUrl;
              fallbackUrl = null;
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

        if (!url && !embedUrl) {
          return mobileJson(
            { ok: false, reason: "not-found", message: "No playable stream found for this title." },
            404,
            request,
          );
        }

        const isWorkersRuntime =
          typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
        if (resolvedMovieId && premium && !isWorkersRuntime) {
          const movieIdToBump = resolvedMovieId;
          void Promise.resolve(
            supabaseAdmin
              .from("movies")
              .select("view_count")
              .eq("id", movieIdToBump)
              .maybeSingle(),
          )
            .then(({ data: m }) => {
              if (m) {
                return supabaseAdmin
                  .from("movies")
                  .update({ view_count: m.view_count + 1 })
                  .eq("id", movieIdToBump);
              }
              return null;
            })
            .catch(() => {});
        }

        return mobileJson(
          {
            ok: true,
            url: resolveMobileAssetUrl(url, request),
            embedUrl,
            bunnyLibraryId,
            bunnyVideoId,
            fallbackUrl: fallbackUrl ? resolveMobileAssetUrl(fallbackUrl, request) : null,
            subtitleUrl: src?.subtitle_url ? resolveMobileAssetUrl(src.subtitle_url, request) : null,
            subtitleLabel: src?.subtitle_label ?? null,
            previewRemaining,
            resumePosition,
            provider,
          },
          200,
          request,
        );
      },
    },
  },
});
