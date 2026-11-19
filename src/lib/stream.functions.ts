import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { FREE_PREVIEW_SECONDS, nextPreviewUsage } from "./subscription-rules";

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

const target = z.union([z.object({ movieId: z.string().uuid() }), z.object({ episodeId: z.string().uuid() })]);

function appendStreamToken(rawUrl: string, token: string): string {
  const u = new URL(rawUrl);
  u.searchParams.set("streamToken", token);
  if (!u.searchParams.has("type")) u.searchParams.set("type", "translated");
  return u.toString();
}

/** Premium users get the full stream; free users get a 2-minute preview tracked on the server. */
export const getStream = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => target.parse(d))
  .handler(async ({ data, context }): Promise<StreamResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hasPremiumAccess, contentKey } = await import("./access.server");
    const premium = await hasPremiumAccess(supabaseAdmin, context.userId);

    let previewRemaining: number | null = null;
    if (!premium) {
      const { data: row } = await supabaseAdmin
        .from("free_previews")
        .select("seconds_used")
        .eq("user_id", context.userId)
        .eq("content_key", contentKey(data))
        .maybeSingle();
      previewRemaining = FREE_PREVIEW_SECONDS - (row?.seconds_used ?? 0);
      if (previewRemaining <= 0) return { ok: false, reason: "preview-used" };
    }

    const q = supabaseAdmin.from("media_sources").select("*");
    const { data: src } = await (
      "movieId" in data ? q.eq("movie_id", data.movieId) : q.eq("episode_id", data.episodeId)
    ).maybeSingle();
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
      const previewTtl = premium
        ? undefined
        : Math.max(120, Math.min(300, (previewRemaining ?? FREE_PREVIEW_SECONDS) + 60));

      try {
        const [{ streamToken }, streamMeta] = await Promise.all([
          yo.createStreamToken(src.yocinema_movie_id, previewTtl),
          (src.yocinema_season != null && src.yocinema_episode != null
            ? yo.getEpisodeStream(src.yocinema_movie_id, src.yocinema_season, src.yocinema_episode, "translated")
            : yo.getMovieStream(src.yocinema_movie_id, "translated")
          ).catch(() => null),
        ]);

        const basePlay =
          streamMeta?.streamUrl ||
          (src.yocinema_season != null && src.yocinema_episode != null
            ? yo.buildEpisodePlayUrl(src.yocinema_movie_id, src.yocinema_season, src.yocinema_episode, "translated")
            : yo.buildPlayUrl(src.yocinema_movie_id, "translated"));

        url = appendStreamToken(basePlay, streamToken);
      } catch {
        // Fallback to server-signed playback ticket proxy if stream-token fails
        const { signPlaybackTicket } = await import("@/routes/api/yocinema/play");
        const ticket = signPlaybackTicket({
          yocinemaId: src.yocinema_movie_id,
          season: src.yocinema_season,
          episode: src.yocinema_episode,
          exp: Math.floor(Date.now() / 1000) + (previewTtl ?? 60 * 60 * 4),
        });
        url = `/api/yocinema/play?ticket=${encodeURIComponent(ticket)}`;
      }
    } else {
      const cdn = process.env["BUNNY_STREAM_CDN_HOSTNAME"]?.replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (src.bunny_video_id && cdn) {
        url = `https://${cdn}/${src.bunny_video_id}/playlist.m3u8`;
        provider = "bunny";
      }
      if (src.video_path && !src.bunny_video_id) {
        const ttl = premium ? 60 * 60 * 4 : 60 * 5;
        const { data: signed } = await supabaseAdmin.storage.from("videos").createSignedUrl(src.video_path, ttl);
        if (signed?.signedUrl) {
          url = signed.signedUrl;
          provider = "storage";
        }
      }
    }

    if (!url) return { ok: false, reason: "not-found" };

    if ("movieId" in data && premium) {
      const { data: m } = await supabaseAdmin.from("movies").select("view_count").eq("id", data.movieId).single();
      if (m) await supabaseAdmin.from("movies").update({ view_count: m.view_count + 1 }).eq("id", data.movieId);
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

/** Free-preview heartbeat. The server counts real elapsed time, so refreshing never resets the limit. */
export const previewHeartbeat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => target.parse(d))
  .handler(async ({ data, context }): Promise<{ remaining: number }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hasPremiumAccess, contentKey } = await import("./access.server");
    if (await hasPremiumAccess(supabaseAdmin, context.userId)) return { remaining: Number.MAX_SAFE_INTEGER };
    const key = contentKey(data);
    const { data: row } = await supabaseAdmin
      .from("free_previews")
      .select("seconds_used, last_beat_at")
      .eq("user_id", context.userId)
      .eq("content_key", key)
      .maybeSingle();
    const now = new Date();
    const used = nextPreviewUsage(row?.seconds_used ?? 0, row?.last_beat_at ? new Date(row.last_beat_at) : null, now);
    await supabaseAdmin.from("free_previews").upsert(
      { user_id: context.userId, content_key: key, seconds_used: used, last_beat_at: now.toISOString() },
      { onConflict: "user_id,content_key" },
    );
    return { remaining: FREE_PREVIEW_SECONDS - used };
  });

export type DownloadResult =
  | { ok: true; url: string; resumable?: boolean; filename?: string }
  | { ok: false; reason: "premium-required" | "not-available" };

/** Download link for premium users only (checked on the server every time). */
export const getDownload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => target.parse(d))
  .handler(async ({ data, context }): Promise<DownloadResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hasPremiumAccess } = await import("./access.server");
    if (!(await hasPremiumAccess(supabaseAdmin, context.userId))) return { ok: false, reason: "premium-required" };

    const q = supabaseAdmin.from("media_sources").select("*");
    const { data: src } = await (
      "movieId" in data ? q.eq("movie_id", data.movieId) : q.eq("episode_id", data.episodeId)
    ).maybeSingle();
    if (!src) return { ok: false, reason: "not-available" };

    if (src.yocinema_movie_id) {
      const yo = await import("./yocinema.server");
      if (!yo.yocinemaConfigured()) return { ok: false, reason: "not-available" };
      const param =
        "movieId" in data
          ? `movieId=${encodeURIComponent(data.movieId)}`
          : `episodeId=${encodeURIComponent(data.episodeId)}`;
      let filename = "moviestream-video.mp4";
      if ("movieId" in data) {
        const { data: m } = await supabaseAdmin.from("movies").select("slug").eq("id", data.movieId).maybeSingle();
        if (m?.slug) filename = `${m.slug}.mp4`;
      } else if (src.yocinema_season != null && src.yocinema_episode != null) {
        filename = `episode-s${src.yocinema_season}e${src.yocinema_episode}.mp4`;
      }
      return { ok: true, url: `/api/yocinema/download?${param}`, resumable: true, filename };
    }

    if (src.video_path) {
      const { data: signed } = await supabaseAdmin.storage
        .from("videos")
        .createSignedUrl(src.video_path, 60 * 10, { download: true });
      if (signed?.signedUrl) return { ok: true, url: signed.signedUrl };
    }
    const cdn = process.env["BUNNY_STREAM_CDN_HOSTNAME"]?.replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (src.bunny_video_id && cdn) return { ok: true, url: `https://${cdn}/${src.bunny_video_id}/play_720p.mp4` };
    if (src.video_url && !/\.m3u8($|\?)/i.test(src.video_url)) return { ok: true, url: src.video_url };
    return { ok: false, reason: "not-available" };
  });
