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
      normalizeVjName,
      parseMunowatchDurationMinutes,
      sanitizeMunowatchImageUrl,
      searchMunowatch,
    } = await import("./munowatch.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [upstream, localMoviesRes, localSeriesRes] = await Promise.all([
      searchMunowatch(data.query, data.type ?? "all"),
      supabaseAdmin.from("movies").select("*").limit(1000),
      supabaseAdmin.from("series").select("*").limit(1000),
    ]);

    const extractMwIdFromSlug = (slug: string | null | undefined): string | null => {
      if (!slug) return null;
      const m = slug.match(/-mw-(\d+)$/i);
      return m?.[1] ?? null;
    };

    const movieSlugByMuno = new Map<string, string>();
    for (const m of localMoviesRes.data ?? []) {
      const row = m as { slug: string; munowatch_id?: string | null };
      const mid = row.munowatch_id ? String(row.munowatch_id) : extractMwIdFromSlug(row.slug);
      if (mid) movieSlugByMuno.set(mid, row.slug);
    }

    const seriesSlugByCode = new Map<string, string>();
    for (const s of localSeriesRes.data ?? []) {
      const row = s as {
        slug: string;
        munowatch_id?: string | null;
        munowatch_series_code?: string | null;
      };
      const mid = row.munowatch_id ? String(row.munowatch_id) : extractMwIdFromSlug(row.slug);
      if (mid) seriesSlugByCode.set(mid, row.slug);
      if (row.munowatch_series_code) {
        seriesSlugByCode.set(String(row.munowatch_series_code), row.slug);
      }
    }

    const movies = [...(upstream.movies ?? []), ...(upstream.items ?? [])].map((m) => ({
      id: String(m.id),
      title: m.title,
      vjName: normalizeVjName(m.vj),
      image: sanitizeMunowatchImageUrl(m.image),
      quality: m.quality ?? "HD",
      durationMinutes: parseMunowatchDurationMinutes(m.duration),
      isSeries: Boolean(
        m.is_series || String(m.media_type ?? m.type ?? "").toUpperCase() === "SERIES",
      ),
      seriesCode: m.series_code ? String(m.series_code) : null,
      localSlug: movieSlugByMuno.get(String(m.id)) ?? null,
    }));

    const series = (upstream.series ?? []).map((s) => {
      const code = s.series_code
        ? String(s.series_code)
        : s.seed_id
          ? String(s.seed_id)
          : (s.slug ?? "");
      return {
        title: s.base_name || s.title,
        slug: s.slug ?? "",
        seriesCode: code,
        seasonCount: s.season_count ?? (s.seasons ?? []).length,
        episodeCount: s.episode_count ?? s.count ?? 0,
        vjName: normalizeVjName(s.vj),
        image: sanitizeMunowatchImageUrl(s.image),
        localSlug:
          seriesSlugByCode.get(code) ??
          (s.seed_id ? seriesSlugByCode.get(String(s.seed_id)) : undefined) ??
          null,
      };
    });

    return {
      query: upstream.query ?? data.query,
      total: upstream.total ?? movies.length + series.length,
      movies,
      series,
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
    const { ensureMunowatchScheduler, getMunowatchAnalytics } =
      await import("./munowatch-sync.server");
    ensureMunowatchScheduler();

    const [analytics, diagnostics] = await Promise.all([
      getMunowatchAnalytics(),
      fetchMunowatchDiagnostics(),
    ]);

    return { analytics, diagnostics };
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
