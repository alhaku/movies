import { createFileRoute } from "@tanstack/react-router";
import { hasPremiumAccess } from "@/lib/access.server";
import { buildDownloadUrl, buildEpisodeDownloadUrl, fetchYocinemaAsset } from "@/lib/yocinema.server";

async function resolveUserId(request: Request): Promise<string | null> {
  const u = new URL(request.url);
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7)
    : u.searchParams.get("token");
  if (!token) return null;

  const SUPABASE_URL = process.env["SUPABASE_URL"];
  const SUPABASE_PUBLISHABLE_KEY = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const { verifyLocalToken } = await import("@/integrations/supabase/local-store.server");
    const claims = verifyLocalToken(token);
    return claims?.sub ?? null;
  }

  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await sb.auth.getClaims(token);
  return data?.claims?.sub ?? null;
}

export const Route = createFileRoute("/api/yocinema/download")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await resolveUserId(request);
        if (!userId) {
          return new Response(JSON.stringify({ error: "Authentication required" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        if (!(await hasPremiumAccess(supabaseAdmin, userId))) {
          return new Response(JSON.stringify({ error: "Active premium subscription required for downloads" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          });
        }

        const u = new URL(request.url);
        const movieId = u.searchParams.get("movieId");
        const episodeId = u.searchParams.get("episodeId");
        if (!movieId && !episodeId) {
          return new Response(JSON.stringify({ error: "Missing movieId or episodeId" }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }

        const q = supabaseAdmin.from("media_sources").select("*");
        const { data: src } = await (movieId ? q.eq("movie_id", movieId) : q.eq("episode_id", episodeId!)).maybeSingle();
        if (!src?.yocinema_movie_id) {
          return new Response(JSON.stringify({ error: "Download source not found" }), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        }

        let filename = "moviestream-download.mp4";
        if (movieId) {
          const { data: m } = await supabaseAdmin.from("movies").select("slug").eq("id", movieId).maybeSingle();
          if (m?.slug) filename = `${m.slug}.mp4`;
        } else if (episodeId && src.yocinema_season != null && src.yocinema_episode != null) {
          filename = `episode-s${src.yocinema_season}e${src.yocinema_episode}.mp4`;
        }

        const downloadUrl =
          src.yocinema_season != null && src.yocinema_episode != null
            ? buildEpisodeDownloadUrl(src.yocinema_movie_id, src.yocinema_season, src.yocinema_episode, "translated")
            : buildDownloadUrl(src.yocinema_movie_id, "translated");

        const extraHeaders: Record<string, string> = {};
        const range = request.headers.get("range");
        if (range) extraHeaders["Range"] = range;

        try {
          const upstream = await fetchYocinemaAsset(downloadUrl, extraHeaders);
          if (!upstream.ok && upstream.status !== 206) {
            return new Response(JSON.stringify({ error: `Upstream download error (${upstream.status})` }), {
              status: upstream.status,
              headers: { "content-type": "application/json" },
            });
          }

          const headers = new Headers();
          headers.set("Content-Type", upstream.headers.get("content-type") || "video/mp4");
          headers.set("Content-Disposition", `attachment; filename="${filename}"`);
          headers.set("Accept-Ranges", "bytes");
          for (const key of ["content-length", "content-range"]) {
            const val = upstream.headers.get(key);
            if (val) headers.set(key, val);
          }
          return new Response(upstream.body, { status: upstream.status, headers });
        } catch (err) {
          console.error("[YOCINEMA download] error:", err);
          return new Response(JSON.stringify({ error: "Download connection interrupted" }), {
            status: 502,
            headers: { "content-type": "application/json" },
          });
        }
      },
    },
  },
});
