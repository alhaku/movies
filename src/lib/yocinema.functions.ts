import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(ctx: {
  supabase: (typeof import("@/integrations/supabase/client"))["supabase"];
  userId: string;
}) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Error("Forbidden");
}

/** Admin: read live YOCINEMA connection status, counts, sync history, and API error logs. */
export const getYocinemaDashboard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { checkYocinemaConnection, getYocinemaTelemetry } = await import("./yocinema.server");
    const { ensureYocinemaScheduler } = await import("./yocinema-sync.server");
    ensureYocinemaScheduler();

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [connection, moviesRes, seriesRes, episodesRes, logsRes] = await Promise.all([
      checkYocinemaConnection(),
      supabaseAdmin.from("movies").select("id, yocinema_id"),
      supabaseAdmin.from("series").select("id, yocinema_id"),
      supabaseAdmin.from("episodes").select("id, yocinema_episode_id"),
      supabaseAdmin
        .from("yocinema_sync_logs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(20),
    ]);

    const serviceRoleConfigured =
      !process.env["SUPABASE_URL"] || !!process.env["SUPABASE_SERVICE_ROLE_KEY"];
    const firstSchemaErr = moviesRes.error || seriesRes.error || episodesRes.error || logsRes.error;
    const schemaReady = !firstSchemaErr;

    const importedMovies = (moviesRes.data ?? []).filter((m) => !!m.yocinema_id).length;
    const importedSeries = (seriesRes.data ?? []).filter((s) => !!s.yocinema_id).length;
    const importedEpisodes = (episodesRes.data ?? []).filter((e) => !!e.yocinema_episode_id).length;

    return {
      connection,
      telemetry: getYocinemaTelemetry(),
      serviceRoleConfigured,
      schemaReady,
      schemaError: firstSchemaErr?.message ?? null,
      counts: {
        totalMovies: moviesRes.data?.length ?? 0,
        importedMovies,
        totalSeries: seriesRes.data?.length ?? 0,
        importedSeries,
        importedEpisodes,
      },
      logs: logsRes.data ?? [],
    };
  });

/** Admin: manually trigger a YOCINEMA catalogue synchronization. */
export const triggerYocinemaSync = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ maxPages: z.number().int().min(1).max(100).optional() }).optional().parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { syncYocinemaCatalog } = await import("./yocinema-sync.server");
    return syncYocinemaCatalog({
      triggerType: "manual",
      ...(data?.maxPages !== undefined ? { maxPages: data.maxPages } : {}),
    });
  });

/** Fetch cast/crew bio & filmography from YOCINEMA by castId, with proxied image URLs. */
export const getYocinemaCastProfile = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ castId: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const { getCastDetails, toProxyImageUrl, yocinemaConfigured } = await import("./yocinema.server");
    if (!yocinemaConfigured()) {
      return { ok: false as const, error: "YOCINEMA_API_KEY is not configured." };
    }
    try {
      const profile = await getCastDetails(data.castId);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: localMovies } = await supabaseAdmin
        .from("movies")
        .select("slug, yocinema_id")
        .not("yocinema_id", "is", null);
      const slugByYoId = new Map<string, string>(
        (localMovies ?? [])
          .filter((m): m is { slug: string; yocinema_id: string } => !!m.yocinema_id)
          .map((m) => [m.yocinema_id, m.slug]),
      );

      return {
        ok: true as const,
        profile: {
          ...profile,
          photo: profile.photo ? toProxyImageUrl(profile.photo) : undefined,
          filmography: (profile.filmography ?? []).map((f) => ({
            ...f,
            poster: f.poster ? toProxyImageUrl(f.poster) : undefined,
            versions: (f.versions ?? []).map((v) => ({
              ...v,
              localSlug: slugByYoId.get(v.movieId),
            })),
          })),
        },
      };
    } catch (e) {
      return {
        ok: false as const,
        error: e instanceof Error ? e.message : "Could not load cast details",
      };
    }
  });

/** Fetch live related titles from YOCINEMA for a synced movie, mapped to local movie slugs when synced. */
export const getYocinemaRelatedTitles = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ yocinemaId: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const { getRelated, yocinemaConfigured } = await import("./yocinema.server");
    if (!yocinemaConfigured()) return { ids: [] as string[] };
    try {
      const related = await getRelated(data.yocinemaId, 12);
      return { ids: related.map((r) => r._id).filter(Boolean) };
    } catch {
      return { ids: [] as string[] };
    }
  });

/** Fetch live YOCINEMA facets (genres, VJs, types). */
export const getYocinemaFacets = createServerFn({ method: "GET" }).handler(async () => {
  const { getFacets, yocinemaConfigured } = await import("./yocinema.server");
  if (!yocinemaConfigured()) return { configured: false, genres: [], vjs: [], types: [] };
  try {
    const f = await getFacets();
    return { configured: true, ...f };
  } catch {
    return { configured: true, genres: [], vjs: [], types: [] };
  }
});

/** Fetch live YOCINEMA public feed (requires no API key). */
export const getYocinemaPublicFeed = createServerFn({ method: "GET" }).handler(async () => {
  const { getPublicFeed, getPublicStats, toProxyImageUrl } = await import("./yocinema.server");
  try {
    const [feed, stats] = await Promise.all([
      getPublicFeed({ limit: 14, sort: "latest" }),
      getPublicStats().catch(() => null),
    ]);
    return {
      ok: true as const,
      stats: stats?.stats ?? null,
      movies: (feed.movies ?? []).map((m) => ({
        ...m,
        cover: toProxyImageUrl(m.cover),
      })),
    };
  } catch (e) {
    return {
      ok: false as const,
      error: e instanceof Error ? e.message : "Failed to reach YOCINEMA public feed",
      stats: null,
      movies: [],
    };
  }
});
