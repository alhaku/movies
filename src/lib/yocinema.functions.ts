import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(ctx: {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
}) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/** Admin: verify DB schema readiness and read live YOCINEMA connection status, counts, sync history, and API error logs. */
export const getYocinemaDashboard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { checkYocinemaConnection, getYocinemaTelemetry, yocinemaBaseUrl } = await import(
      "./yocinema.server"
    );
    const { ensureYocinemaScheduler, isYocinemaSyncRunning, verifyYocinemaDatabaseSchema } = await import(
      "./yocinema-sync.server"
    );
    const { diagnoseSupabaseConnection } = await import("./supabase-diagnostics.server");
    ensureYocinemaScheduler();

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveServerSupabaseConfig } = await import("./supabase-url.server");
    const sbCfg = resolveServerSupabaseConfig();
    const serviceRoleConfigured = !sbCfg.url || !!sbCfg.serviceRoleKey;

    const [connection, supabaseStatus] = await Promise.all([
      checkYocinemaConnection(),
      diagnoseSupabaseConnection(),
    ]);

    const schemaCheck =
      !serviceRoleConfigured || (supabaseStatus.mode === "supabase" && !supabaseStatus.serviceRoleHealthy)
        ? {
            ready: false,
            error:
              supabaseStatus.serviceRoleError ||
              supabaseStatus.issues[0] ||
              "SUPABASE_SERVICE_ROLE_KEY is missing or invalid in server environment.",
            credentialError:
              supabaseStatus.serviceRoleError ||
              supabaseStatus.issues[0] ||
              "SUPABASE_SERVICE_ROLE_KEY is missing or invalid.",
            checkedTables: [] as string[],
            missingTables: [] as Array<{ table: string; error: string }>,
          }
        : await verifyYocinemaDatabaseSchema(supabaseAdmin);

    const schemaReady = schemaCheck.ready;

    if (!schemaReady) {
      return {
        connection,
        telemetry: getYocinemaTelemetry(),
        supabaseStatus,
        serviceRoleConfigured,
        schemaReady: false,
        schemaError: schemaCheck.error,
        schemaCheck,
        syncRunning: isYocinemaSyncRunning(),
        counts: {
          totalMovies: 0,
          importedMovies: 0,
          totalSeries: 0,
          importedSeries: 0,
          importedSeasons: 0,
          importedEpisodes: 0,
        },
        apiConfig: null,
        logs: [],
        errorLogs: [],
      };
    }

    const telemetry = getYocinemaTelemetry();
    if (connection.authenticated) {
      try {
        await supabaseAdmin.from("yocinema_api_config").upsert(
          {
            id: "default",
            provider: "yocinema",
            base_url: yocinemaBaseUrl(),
            rate_limit_max: telemetry.rateLimit.limit,
            rate_limit_remaining: telemetry.rateLimit.remaining,
            rate_limit_updated_at: telemetry.rateLimit.updatedAt,
            last_connected_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" },
        );
      } catch {
        // Non-blocking config timestamp update
      }
    }

    const [
      totalMoviesRes,
      importedMoviesRes,
      totalSeriesRes,
      importedSeriesRes,
      importedSeasonsRes,
      importedEpisodesRes,
      logsRes,
      errorLogsRes,
      configRes,
    ] = await Promise.all([
      supabaseAdmin.from("movies").select("id", { count: "exact", head: true }),
      supabaseAdmin
        .from("movies")
        .select("id", { count: "exact", head: true })
        .not("yocinema_id", "is", null)
        .neq("yocinema_id", ""),
      supabaseAdmin.from("series").select("id", { count: "exact", head: true }),
      supabaseAdmin
        .from("series")
        .select("id", { count: "exact", head: true })
        .not("yocinema_id", "is", null)
        .neq("yocinema_id", ""),
      supabaseAdmin
        .from("seasons")
        .select("id", { count: "exact", head: true })
        .not("yocinema_season_id", "is", null)
        .neq("yocinema_season_id", ""),
      supabaseAdmin
        .from("episodes")
        .select("id", { count: "exact", head: true })
        .not("yocinema_episode_id", "is", null)
        .neq("yocinema_episode_id", ""),
      supabaseAdmin
        .from("yocinema_sync_logs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(20),
      supabaseAdmin
        .from("yocinema_error_logs")
        .select("*")
        .order("occurred_at", { ascending: false })
        .limit(30),
      supabaseAdmin.from("yocinema_api_config").select("*").eq("id", "default").maybeSingle(),
    ]);

    return {
      connection,
      telemetry,
      supabaseStatus,
      serviceRoleConfigured,
      schemaReady: true,
      schemaError: null,
      schemaCheck,
      syncRunning: isYocinemaSyncRunning(),
      counts: {
        totalMovies: totalMoviesRes.count ?? 0,
        importedMovies: importedMoviesRes.count ?? 0,
        totalSeries: totalSeriesRes.count ?? 0,
        importedSeries: importedSeriesRes.count ?? 0,
        importedSeasons: importedSeasonsRes.count ?? 0,
        importedEpisodes: importedEpisodesRes.count ?? 0,
      },
      apiConfig: configRes.data ?? null,
      logs: logsRes.data ?? [],
      errorLogs: errorLogsRes.data ?? [],
    };
  });

/** Admin: manually trigger a YOCINEMA catalogue synchronization (runs multi-page syncs in background to avoid HTTP timeouts). */
export const triggerYocinemaSync = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        maxPages: z.number().int().min(1).max(100).optional(),
        mode: z.enum(["incremental", "full"]).optional(),
        background: z.boolean().optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { startYocinemaSyncInBackground, syncYocinemaCatalog } = await import(
      "./yocinema-sync.server"
    );
    const opts = {
      triggerType: "manual" as const,
      ...(data?.maxPages !== undefined ? { maxPages: data.maxPages } : {}),
      ...(data?.mode !== undefined ? { mode: data.mode } : {}),
    };
    const runInBackground = data?.background ?? data?.maxPages !== 1;
    if (runInBackground) {
      const started = startYocinemaSyncInBackground(opts);
      return {
        logId: "",
        status: started.started || started.alreadyRunning ? ("started" as const) : ("failed" as const),
        alreadyRunning: started.alreadyRunning,
        moviesSynced: 0,
        seriesSynced: 0,
        seasonsSynced: 0,
        episodesSynced: 0,
        newlyAdded: 0,
        errors: [] as string[],
      };
    }
    return syncYocinemaCatalog(opts);
  });

/** Admin: verify live YOCINEMA API availability, delete all existing movies (and optionally series), and start a fresh full re-sync. */
export const purgeAndResyncYocinemaCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        includeSeries: z.boolean().optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { purgeAllMoviesAndResync } = await import("./yocinema-sync.server");
    return purgeAllMoviesAndResync({
      triggerType: "manual",
      includeSeries: data?.includeSeries ?? false,
      background: true,
    });
  });

/** Fetch cast/crew bio & filmography from YOCINEMA by castId, cached via SWR with proxied image URLs. */
export const getYocinemaCastProfile = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ castId: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const { getCastDetails, toProxyImageUrl, yocinemaConfigured } = await import("./yocinema.server");
    const { catalogCache } = await import("./cache.server");
    if (!yocinemaConfigured()) {
      return { ok: false as const, error: "YOCINEMA_API_KEY is not configured." };
    }
    try {
      return await catalogCache.getOrLoad(
        `yocinema:cast:${data.castId}`,
        async () => {
          const [profile, localMoviesRes] = await Promise.all([
            getCastDetails(data.castId),
            import("@/integrations/supabase/client.server").then(({ supabaseAdmin }) =>
              supabaseAdmin.from("movies").select("slug, yocinema_id").not("yocinema_id", "is", null),
            ),
          ]);
          const slugByYoId = new Map<string, string>(
            (localMoviesRes.data ?? [])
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
        },
        { ttlMs: 1000 * 60 * 15, staleTtlMs: 1000 * 60 * 60 },
      );
    } catch (e) {
      return {
        ok: false as const,
        error: e instanceof Error ? e.message : "Could not load cast details",
      };
    }
  });

/** Fetch live related titles from YOCINEMA for a synced movie, cached via SWR. */
export const getYocinemaRelatedTitles = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ yocinemaId: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const { getRelated, yocinemaConfigured } = await import("./yocinema.server");
    const { catalogCache } = await import("./cache.server");
    if (!yocinemaConfigured()) return { ids: [] as string[] };
    try {
      return await catalogCache.getOrLoad(
        `yocinema:related:${data.yocinemaId}`,
        async () => {
          const related = await getRelated(data.yocinemaId, 12);
          return { ids: related.map((r) => r._id).filter(Boolean) };
        },
        { ttlMs: 1000 * 60 * 15, staleTtlMs: 1000 * 60 * 60 },
      );
    } catch {
      return { ids: [] as string[] };
    }
  });

/** Fetch live YOCINEMA facets (genres, VJs, types), cached via SWR. */
export const getYocinemaFacets = createServerFn({ method: "GET" }).handler(async () => {
  const { getFacets, yocinemaConfigured } = await import("./yocinema.server");
  const { catalogCache } = await import("./cache.server");
  if (!yocinemaConfigured()) return { configured: false, genres: [], vjs: [], types: [] };
  try {
    return await catalogCache.getOrLoad(
      "yocinema:facets",
      async () => {
        const f = await getFacets();
        return { configured: true, ...f };
      },
      { ttlMs: 1000 * 60 * 15, staleTtlMs: 1000 * 60 * 60 },
    );
  } catch {
    return { configured: true, genres: [], vjs: [], types: [] };
  }
});

/** Fetch live YOCINEMA public feed (requires no API key), cached via SWR. */
export const getYocinemaPublicFeed = createServerFn({ method: "GET" }).handler(async () => {
  const { getPublicFeed, getPublicStats, toProxyImageUrl } = await import("./yocinema.server");
  const { catalogCache } = await import("./cache.server");
  try {
    return await catalogCache.getOrLoad(
      "yocinema:public-feed",
      async () => {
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
      },
      { ttlMs: 1000 * 60 * 5, staleTtlMs: 1000 * 60 * 20 },
    );
  } catch (e) {
    return {
      ok: false as const,
      error: e instanceof Error ? e.message : "Failed to reach YOCINEMA public feed",
      stats: null,
      movies: [],
    };
  }
});
