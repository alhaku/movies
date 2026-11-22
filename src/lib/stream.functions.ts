import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { FREE_PREVIEW_SECONDS } from "./subscription-rules";

export type StreamResult =
  | {
      ok: true;
      url: string;
      subtitleUrl: string | null;
      subtitleLabel: string | null;
      /** null for premium users; seconds of free preview left for everyone else */
      previewRemaining: number | null;
      provider?: "yocinema" | "bunny" | "storage" | "direct";
    }
  | { ok: false; reason: "preview-used" | "not-found" | "provider-error"; message?: string };

export type ViewingAccessStatus = {
  hasUnlimitedAccess: boolean;
  reason: "admin" | "active" | "expired" | "unconfirmed-payment" | "none";
  expiresAt: string | null;
  previewRemaining: number | null;
  previewLimitSeconds: number;
};

const target = z.union([z.object({ movieId: z.string().uuid() }), z.object({ episodeId: z.string().uuid() })]);
const beatInput = z.object({
  movieId: z.string().uuid().optional(),
  episodeId: z.string().uuid().optional(),
  action: z.enum(["start", "tick", "pause"]).optional(),
});

/** Server-verified viewing access & remaining free-preview allowance (never trusts client storage). */
export const getViewingAccessStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ViewingAccessStatus> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { verifyActiveSubscription, getRemainingPreviewSeconds } = await import("./access.server");
    const verification = await verifyActiveSubscription(supabaseAdmin, context.userId);
    const previewRemaining = verification.hasUnlimitedAccess
      ? null
      : await getRemainingPreviewSeconds(supabaseAdmin, context.userId);

    return {
      hasUnlimitedAccess: verification.hasUnlimitedAccess,
      reason: verification.reason,
      expiresAt: verification.expiresAt,
      previewRemaining,
      previewLimitSeconds: FREE_PREVIEW_SECONDS,
    };
  });

/** Premium users get the full stream; free users get a cumulative 2-minute preview tracked on the server. */
export const getStream = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => target.parse(d))
  .handler(async ({ data, context }): Promise<StreamResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { verifyActiveSubscription, getRemainingPreviewSeconds } = await import("./access.server");
    const verification = await verifyActiveSubscription(supabaseAdmin, context.userId);
    const premium = verification.hasUnlimitedAccess;

    const srcQuery = supabaseAdmin.from("media_sources").select("*");
    const [previewRemaining, srcRes] = await Promise.all([
      premium ? Promise.resolve<number | null>(null) : getRemainingPreviewSeconds(supabaseAdmin, context.userId),
      ("movieId" in data ? srcQuery.eq("movie_id", data.movieId) : srcQuery.eq("episode_id", data.episodeId)).maybeSingle(),
    ]);

    if (!premium && (previewRemaining ?? 0) <= 0) {
      return { ok: false, reason: "preview-used" };
    }

    const src = srcRes.data;
    if (!src) return { ok: false, reason: "not-found" };

    let url = src.video_url ?? "";
    let provider: "yocinema" | "bunny" | "storage" | "direct" = "direct";

    if (src.yocinema_movie_id) {
      const yo = await import("./yocinema.server");
      if (!yo.yocinemaConfigured()) {
        return {
          ok: false,
          reason: "provider-error",
          message: "YOCINEMA_API_KEY is not configured in server environment secrets.",
        };
      }
      provider = "yocinema";

      if (!premium) {
        // Non-subscribers ALWAYS stream through our server-enforced proxy ticket so
        // raw upstream URLs cannot be copied and every range request re-checks allowance.
        const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");
        const ticketTtl = Math.max(25, Math.min(FREE_PREVIEW_SECONDS + 20, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 20));
        const ticket = signPlaybackTicket({
          yocinemaId: src.yocinema_movie_id,
          season: src.yocinema_season,
          episode: src.yocinema_episode,
          userId: context.userId,
          isFreePreview: true,
          exp: Math.floor(Date.now() / 1000) + ticketTtl,
        });
        url = `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`;

        // On Node.js, pre-warm the Hop-1 CDN redirect in the background while the ticket is in flight
        // to the browser so the very first video Range request hits the warm cache immediately.
        const isWorkersRuntime =
          typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
        if (!isWorkersRuntime) {
          void yo
            .resolveYocinemaPlayRedirect({
              yocinemaId: src.yocinema_movie_id,
              season: src.yocinema_season,
              episode: src.yocinema_episode,
              audioType: "translated",
            })
            .catch(() => {});
        }
      } else {
        // Fast path for premium: resolve the direct HTTPS video CDN URL once on the server
        // (cached 4m) so the browser streams straight from the CDN (~160ms/Range) instead of
        // paying 1.5–9s YoCinema API redirect overhead on every MP4 Range request.
        const resolved = await yo
          .resolveYocinemaPlayRedirect({
            yocinemaId: src.yocinema_movie_id,
            season: src.yocinema_season,
            episode: src.yocinema_episode,
            audioType: "translated",
          })
          .catch(() => null);

        if (resolved?.cdnUrl && resolved.cdnUrl.startsWith("https://")) {
          url = resolved.cdnUrl;
        } else {
          const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");
          const ticket = signPlaybackTicket({
            yocinemaId: src.yocinema_movie_id,
            season: src.yocinema_season,
            episode: src.yocinema_episode,
            audioType: resolved?.audioType ?? "translated",
            userId: context.userId,
            isFreePreview: false,
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4,
          });
          url = `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`;
        }
      }
    } else {
      const { getServerEnv } = await import("./env.server");
      const cdn = getServerEnv("BUNNY_STREAM_CDN_HOSTNAME")?.replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (src.bunny_video_id && cdn) {
        url = `https://${cdn}/${src.bunny_video_id}/playlist.m3u8`;
        provider = "bunny";
      }
      if (src.video_path && !src.bunny_video_id) {
        const ttl = premium ? 60 * 60 * 4 : Math.max(30, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 15);
        const { data: signed } = await supabaseAdmin.storage.from("videos").createSignedUrl(src.video_path, ttl);
        if (signed?.signedUrl) {
          url = signed.signedUrl;
          provider = "storage";
        }
      }
    }

    if (!url) return { ok: false, reason: "not-found" };

    // Increment view_count asynchronously so it never delays playback startup
    if ("movieId" in data && premium) {
      const movieId = data.movieId;
      void Promise.resolve(
        supabaseAdmin.from("movies").select("view_count").eq("id", movieId).single(),
      )
        .then(({ data: m }) => {
          if (m) {
            return supabaseAdmin
              .from("movies")
              .update({ view_count: m.view_count + 1 })
              .eq("id", movieId);
          }
          return null;
        })
        .catch(() => {});
    }

    return {
      ok: true,
      url,
      subtitleUrl: src.subtitle_url,
      subtitleLabel: src.subtitle_label,
      previewRemaining,
      provider,
    };
  });

/**
 * Free-preview heartbeat. The server counts real elapsed time across the user's account,
 * so refreshing, switching titles, or reopening the browser never resets the 2-minute limit.
 */
export const previewHeartbeat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => beatInput.parse(d))
  .handler(async ({ data, context }): Promise<{ remaining: number; unlimited: boolean }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { recordPreviewBeat } = await import("./access.server");
    return recordPreviewBeat(supabaseAdmin, context.userId, data.action ?? "tick");
  });

export type DownloadResult =
  | { ok: true; url: string; filename: string; sizeBytes: number | null; resumable?: boolean }
  | { ok: false; reason: "premium-required" | "not-available" | "source-unavailable"; message?: string };

/** Download link for premium users only (checked on the server every time). */
export const getDownload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => target.parse(d))
  .handler(async ({ data, context }): Promise<DownloadResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveDownloadSource, signDownloadTicket } = await import("./download.server");

    const resolved = await resolveDownloadSource(supabaseAdmin, context.userId, data, {
      probeUpstream: true,
    });

    if (!resolved.ok) {
      return {
        ok: false,
        reason: resolved.reason,
        ...(resolved.message ? { message: resolved.message } : {}),
      };
    }

    const ticket = signDownloadTicket({
      userId: context.userId,
      ...("movieId" in data ? { movieId: data.movieId } : { episodeId: data.episodeId }),
      filename: resolved.filename,
      ...(resolved.yocinemaAudioType ? { audioType: resolved.yocinemaAudioType } : {}),
      ...(resolved.yocinemaEndpoint ? { endpoint: resolved.yocinemaEndpoint } : {}),
      exp: Math.floor(Date.now() / 1000) + 60 * 30,
    });

    return {
      ok: true,
      url: `/api/download?ticket=${encodeURIComponent(ticket)}`,
      filename: resolved.filename,
      sizeBytes: resolved.sizeBytes,
      resumable: true,
    };
  });
