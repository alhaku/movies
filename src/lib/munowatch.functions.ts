import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { FREE_PREVIEW_SECONDS } from "./subscription-rules";

async function assertAdmin(ctx: {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
}) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/** Public SWR-cached showcase of Munowatch today's stats, VJs, sections, and live TV channels. */
export const getMunowatchPublicShowcase = createServerFn({ method: "GET" }).handler(async () => {
  const { catalogCache } = await import("./cache.server");
  const { ensureMunowatchScheduler, getMunowatchAnalytics } =
    await import("./munowatch-sync.server");
  ensureMunowatchScheduler();

  return catalogCache.getOrLoad(
    "munowatch:public-showcase:v1",
    async () => {
      const analytics = await getMunowatchAnalytics();
      return {
        today: analytics.today,
        totals: analytics.totals,
        vjs: analytics.vjs,
        sections: analytics.sections,
        scheduler: analytics.scheduler,
        channels: analytics.channels.map((ch) => ({
          id: ch.id,
          external_id: ch.external_id,
          name: ch.name,
          category: ch.category,
          bitrate: ch.bitrate,
          resolution: ch.resolution,
          current_show: ch.current_show,
          vj_name: ch.vj_name,
          viewers: ch.viewers,
          thumbnail_url: ch.thumbnail_url,
          synced_at: ch.synced_at,
        })),
      };
    },
    { ttlMs: 1000 * 60, staleTtlMs: 1000 * 60 * 5 },
  );
});

/** Live search across Munowatch upstream `/search?q=...&type=...`, matched against local MovieStream slugs. */
export const searchMunowatchLiveFn = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        query: z.string().trim().min(1).max(80),
        type: z.enum(["all", "movie", "series"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const {
      extractMunowatchExplicitReleaseYear,
      extractReleaseYearFromPlayUrl,
      extractReleaseYearFromTitle,
      isValidMunowatchReleaseYear,
      normalizeVjName,
      parseMunowatchDurationMinutes,
      sanitizeMunowatchImageUrl,
      searchMunowatch,
    } = await import("./munowatch.server");
    const { ensureMunowatchBaseUrlLoaded } = await import("./munowatch-sync.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    await ensureMunowatchBaseUrlLoaded(supabaseAdmin);

    let upstream: Awaited<ReturnType<typeof searchMunowatch>>;
    try {
      upstream = await searchMunowatch(data.query, data.type ?? "all");
    } catch (err) {
      // Upstream proxy offline/404: seamlessly fall back to searching already-synced local catalog
      const cleanPattern = `%${data.query.replace(/[%_]/g, "")}%`;
      const wantMovies = (data.type ?? "all") !== "series";
      const wantSeries = (data.type ?? "all") !== "movie";

      const [fallbackMoviesRes, fallbackSeriesRes] = await Promise.all([
        wantMovies
          ? supabaseAdmin
              .from("movies")
              .select("id, slug, title, vj_name, poster_url, duration_minutes, release_year")
              .eq("published", true)
              .or(`title.ilike.${cleanPattern},vj_name.ilike.${cleanPattern}`)
              .order("created_at", { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] }),
        wantSeries
          ? supabaseAdmin
              .from("series")
              .select("id, slug, title, vj_name, poster_url, release_year")
              .eq("published", true)
              .or(`title.ilike.${cleanPattern},vj_name.ilike.${cleanPattern}`)
              .order("created_at", { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] }),
      ]);

      const localMovies = (
        (fallbackMoviesRes.data ?? []) as Array<{
          id: string;
          slug: string;
          title: string;
          vj_name: string | null;
          poster_url: string | null;
          duration_minutes: number | null;
          release_year: number | null;
        }>
      ).map((m) => ({
        id: m.id,
        title: m.title,
        vjName: normalizeVjName(m.vj_name),
        image: sanitizeMunowatchImageUrl(m.poster_url) || (m.poster_url ?? ""),
        quality: "HD",
        durationMinutes: m.duration_minutes ?? 0,
        releaseYear:
          typeof m.release_year === "number" && isValidMunowatchReleaseYear(m.release_year)
            ? m.release_year
            : null,
        isSeries: false,
        seriesCode: null as string | null,
        localSlug: m.slug,
      }));

      const localSeries = (
        (fallbackSeriesRes.data ?? []) as Array<{
          id: string;
          slug: string;
          title: string;
          vj_name: string | null;
          poster_url: string | null;
          release_year: number | null;
        }>
      ).map((s) => ({
        title: s.title,
        slug: s.slug,
        seriesCode: s.slug,
        seasonCount: 0,
        episodeCount: 0,
        vjName: normalizeVjName(s.vj_name),
        image: sanitizeMunowatchImageUrl(s.poster_url) || (s.poster_url ?? ""),
        releaseYear:
          typeof s.release_year === "number" && isValidMunowatchReleaseYear(s.release_year)
            ? s.release_year
            : null,
        localSlug: s.slug,
      }));

      return {
        query: data.query,
        total: localMovies.length + localSeries.length,
        movies: localMovies,
        series: localSeries,
        upstreamOffline: true,
        upstreamMessage: err instanceof Error ? err.message : "Munowatch upstream is unreachable.",
      };
    }

    const rawMovies = [...(upstream.movies ?? []), ...(upstream.items ?? [])];
    const rawSeries = upstream.series ?? [];

    const upstreamMovieIds = [...new Set(rawMovies.map((m) => String(m.id)).filter(Boolean))];
    const upstreamSeriesIds = [
      ...new Set(
        rawSeries
          .flatMap((s) => [
            s.seed_id ? String(s.seed_id) : "",
            s.series_code ? String(s.series_code) : "",
          ])
          .filter(Boolean),
      ),
    ];

    const extractMwIdFromSlug = (slug: string | null | undefined): string | null => {
      if (!slug) return null;
      const m = slug.match(/-mw-(\d+)$/i);
      return m?.[1] ?? null;
    };

    type LocalRow = {
      slug: string;
      release_year?: number | null;
      munowatch_id?: string | null;
      munowatch_series_code?: string | null;
    };

    const loadLocalMovies = async (): Promise<LocalRow[]> => {
      if (upstreamMovieIds.length === 0) return [];
      const byId = await supabaseAdmin
        .from("movies")
        .select("slug, release_year, munowatch_id")
        .in("munowatch_id", upstreamMovieIds.slice(0, 200));
      if (!byId.error && byId.data) return byId.data as LocalRow[];
      // Fallback for schemas without munowatch_id column
      const fallback = await supabaseAdmin
        .from("movies")
        .select("slug, release_year")
        .ilike("title", `%${data.query.replace(/[%_]/g, "")}%`)
        .limit(200);
      return (fallback.data ?? []) as LocalRow[];
    };

    const loadLocalSeries = async (): Promise<LocalRow[]> => {
      if (upstreamSeriesIds.length === 0) return [];
      const [byId, byCode] = await Promise.all([
        supabaseAdmin
          .from("series")
          .select("slug, release_year, munowatch_id, munowatch_series_code")
          .in("munowatch_id", upstreamSeriesIds.slice(0, 200)),
        supabaseAdmin
          .from("series")
          .select("slug, release_year, munowatch_id, munowatch_series_code")
          .in("munowatch_series_code", upstreamSeriesIds.slice(0, 200)),
      ]);
      if (!byId.error || !byCode.error) {
        return [...((byId.data ?? []) as LocalRow[]), ...((byCode.data ?? []) as LocalRow[])];
      }
      const fallback = await supabaseAdmin
        .from("series")
        .select("slug, release_year")
        .ilike("title", `%${data.query.replace(/[%_]/g, "")}%`)
        .limit(200);
      return (fallback.data ?? []) as LocalRow[];
    };

    const [localMovies, localSeries] = await Promise.all([loadLocalMovies(), loadLocalSeries()]);

    const movieLocalByMuno = new Map<string, { slug: string; releaseYear: number | null }>();
    for (const row of localMovies) {
      const mid = row.munowatch_id ? String(row.munowatch_id) : extractMwIdFromSlug(row.slug);
      const validYear =
        typeof row.release_year === "number" && isValidMunowatchReleaseYear(row.release_year)
          ? row.release_year
          : null;
      if (mid) movieLocalByMuno.set(mid, { slug: row.slug, releaseYear: validYear });
    }

    const seriesLocalByCode = new Map<string, { slug: string; releaseYear: number | null }>();
    for (const row of localSeries) {
      const mid = row.munowatch_id ? String(row.munowatch_id) : extractMwIdFromSlug(row.slug);
      const validYear =
        typeof row.release_year === "number" && isValidMunowatchReleaseYear(row.release_year)
          ? row.release_year
          : null;
      const entry = { slug: row.slug, releaseYear: validYear };
      if (mid) seriesLocalByCode.set(mid, entry);
      if (row.munowatch_series_code) {
        seriesLocalByCode.set(String(row.munowatch_series_code), entry);
      }
    }

    const movies = rawMovies.map((m) => {
      const local = movieLocalByMuno.get(String(m.id));
      const releaseYear =
        local?.releaseYear ??
        extractMunowatchExplicitReleaseYear(m) ??
        extractReleaseYearFromTitle(m.title) ??
        extractReleaseYearFromPlayUrl(m.playingurl) ??
        null;
      return {
        id: String(m.id),
        title: m.title,
        vjName: normalizeVjName(m.vj),
        image: sanitizeMunowatchImageUrl(m.image),
        quality: m.quality ?? "HD",
        durationMinutes: parseMunowatchDurationMinutes(m.duration),
        releaseYear,
        isSeries: Boolean(
          m.is_series || String(m.media_type ?? m.type ?? "").toUpperCase() === "SERIES",
        ),
        seriesCode: m.series_code ? String(m.series_code) : null,
        localSlug: local?.slug ?? null,
      };
    });

    const series = rawSeries.map((s) => {
      const code = s.series_code
        ? String(s.series_code)
        : s.seed_id
          ? String(s.seed_id)
          : (s.slug ?? "");
      const local =
        seriesLocalByCode.get(code) ??
        (s.seed_id ? seriesLocalByCode.get(String(s.seed_id)) : undefined);
      const title = s.base_name || s.title;
      const releaseYear =
        local?.releaseYear ??
        extractMunowatchExplicitReleaseYear(s) ??
        extractReleaseYearFromTitle(title) ??
        null;
      return {
        title,
        slug: s.slug ?? "",
        seriesCode: code,
        seasonCount: s.season_count ?? (s.seasons ?? []).length,
        episodeCount: s.episode_count ?? s.count ?? 0,
        vjName: normalizeVjName(s.vj),
        image: sanitizeMunowatchImageUrl(s.image),
        releaseYear,
        localSlug: local?.slug ?? null,
      };
    });

    return {
      query: upstream.query ?? data.query,
      total: upstream.total ?? movies.length + series.length,
      movies,
      series,
      upstreamOffline: false,
      upstreamMessage: null as string | null,
    };
  });

/** Authenticated: issue a signed `/api/munowatch/play` ticket for a live TV channel. */
export const getChannelStreamFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ externalId: z.string().trim().min(1).max(64) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getRemainingPreviewSeconds, verifyActiveSubscription } =
      await import("./access.server");
    const { resolveMunowatchChannelPlayUrl, signMunowatchTicket } =
      await import("./munowatch.server");

    const [verification, remaining] = await Promise.all([
      verifyActiveSubscription(supabaseAdmin, context.userId),
      getRemainingPreviewSeconds(supabaseAdmin, context.userId),
    ]);

    const premium = verification.hasUnlimitedAccess;
    if (!premium && verification.reason === "promo-expired") {
      return { ok: false as const, reason: "promo-expired" as const };
    }
    if (!premium && remaining <= 0) {
      return { ok: false as const, reason: "preview-used" as const };
    }

    // Subscribers with unlimited access get direct Bunny CDN edge playback for instant high-speed Live TV;
    // free-preview accounts always stream through the server-enforced signed proxy so the 2-minute cap is strictly enforced.
    if (premium) {
      const directUrl = await resolveMunowatchChannelPlayUrl(data.externalId).catch(() => null);
      if (directUrl) {
        return {
          ok: true as const,
          url: directUrl,
          previewRemaining: null,
        };
      }
    }

    const ttl = premium
      ? 60 * 60 * 4
      : Math.max(25, Math.min(FREE_PREVIEW_SECONDS + 20, remaining + 20));
    const ticket = signMunowatchTicket({
      kind: "channel",
      munowatchId: data.externalId,
      userId: context.userId,
      isFreePreview: !premium,
      exp: Math.floor(Date.now() / 1000) + ttl,
    });

    void resolveMunowatchChannelPlayUrl(data.externalId).catch(() => {});

    return {
      ok: true as const,
      url: `/api/munowatch/play?ticket=${encodeURIComponent(ticket)}`,
      previewRemaining: premium ? null : remaining,
    };
  });

/** Admin: syncs the latest Live TV channels immediately from upstream Munowatch and refreshes the public showcase cache. */
export const syncLiveChannelsNowFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { getSyncedMunowatchChannels } = await import("./munowatch-sync.server");
    const channels = await getSyncedMunowatchChannels(undefined, { forceRefresh: true });
    return { ok: true as const, count: channels.length, channels };
  });

/** Admin: full Munowatch dashboard analytics, auto-sync status, endpoints diagnostics, and logs. */
export const getMunowatchAdminDashboard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { fetchMunowatchDiagnostics } = await import("./munowatch.server");
    const { ensureMunowatchBaseUrlLoaded, ensureMunowatchScheduler, getMunowatchAnalytics } =
      await import("./munowatch-sync.server");
    ensureMunowatchScheduler();
    await ensureMunowatchBaseUrlLoaded();

    const [analytics, diagnostics] = await Promise.all([
      getMunowatchAnalytics(),
      fetchMunowatchDiagnostics(),
    ]);

    return { analytics, diagnostics };
  });

/** Admin: update or reset the Munowatch upstream proxy base URL and test live connectivity. */
export const updateMunowatchBaseUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        baseUrl: z.string().trim().max(300).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const { logAdminAction } = await import("./admin-auth.server");
    const { fetchMunowatchDiagnostics } = await import("./munowatch.server");
    const { saveMunowatchBaseUrlOverride } = await import("./munowatch-sync.server");

    const saved = await saveMunowatchBaseUrlOverride(
      data.baseUrl && data.baseUrl.length > 0 ? data.baseUrl : null,
    );
    const diagnostics = await fetchMunowatchDiagnostics();

    await logAdminAction({
      actor,
      action: "munowatch.base_url.update",
      targetType: "munowatch_config",
      targetId: saved.baseUrl,
      metadata: {
        baseUrl: saved.baseUrl,
        isOverride: saved.isOverride,
        reachable: diagnostics.reachable,
        dashboardReachable: diagnostics.dashboardReachable,
      },
    });

    return {
      ok: true as const,
      baseUrl: saved.baseUrl,
      isOverride: saved.isOverride,
      diagnostics,
    };
  });

/** Admin: trigger a manual or deep Munowatch sync immediately. */
export const triggerMunowatchSyncFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        discoverViaSearch: z.boolean().optional(),
        includeSeriesDetails: z.boolean().optional(),
        searchQuery: z.string().trim().max(80).optional(),
        seriesCode: z.string().trim().max(120).optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { importSingleMunowatchSeries, syncMunowatchCatalog } =
      await import("./munowatch-sync.server");

    if (data?.seriesCode) {
      return importSingleMunowatchSeries(data.seriesCode);
    }

    return syncMunowatchCatalog({
      triggerType: data?.searchQuery ? "search" : "manual",
      discoverViaSearch: data?.discoverViaSearch ?? true,
      includeSeriesDetails: data?.includeSeriesDetails ?? true,
      ...(data?.searchQuery ? { searchQueries: [data.searchQuery] } : {}),
    });
  });

/** Admin: repair/backfill release years for Munowatch movies, series, and seasons to match actual release years. */
export const repairMunowatchYearsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(2000).optional(),
        forceRecheck: z.boolean().optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { backfillMunowatchReleaseYears } = await import("./munowatch-sync.server");
    return backfillMunowatchReleaseYears({
      limit: data?.limit ?? 300,
      forceRecheck: data?.forceRecheck ?? false,
    });
  });
