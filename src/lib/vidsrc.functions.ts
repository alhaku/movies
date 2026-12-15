// TanStack Start server functions for VidSrc (vidsrc.sh + Custom Domain) playback & Admin controls.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type {
  VidSrcAuthorizedPlaybackResult,
  VidSrcCatalogImportSummary,
  VidSrcCatalogItem,
  VidSrcCatalogResponse,
  VidSrcCatalogTab,
  VidSrcContentInfoResult,
  VidSrcContentType,
  VidSrcFeedKind,
  VidSrcFeedType,
  VidSrcIdListFile,
  VidSrcIdListResult,
  VidSrcLatestFeedError,
  VidSrcLatestFeedResult,
  VidSrcLatestItem,
  VidSrcProviderConfig,
  VidSrcPublicConfig,
  VidSrcUrlFormat,
} from "./vidsrc.server";
import type { TmdbBulkImportSummary, TmdbMediaCategory } from "./tmdb-catalog.server";
import type {
  VidSrcDownloadQualityOption,
  VidSrcDownloadResolveResult,
  VidSrcDownloadSourceKind,
} from "./vidsrc-download.server";

export type {
  VidSrcAuthorizedPlaybackResult,
  VidSrcCatalogImportSummary,
  VidSrcCatalogItem,
  VidSrcCatalogResponse,
  VidSrcCatalogTab,
  VidSrcContentInfoResult,
  VidSrcContentType,
  VidSrcDownloadQualityOption,
  VidSrcDownloadResolveResult,
  VidSrcDownloadSourceKind,
  VidSrcFeedKind,
  VidSrcFeedType,
  VidSrcIdListFile,
  VidSrcIdListResult,
  VidSrcLatestFeedError,
  VidSrcLatestFeedResult,
  VidSrcLatestItem,
  VidSrcProviderConfig,
  VidSrcPublicConfig,
  VidSrcUrlFormat,
  TmdbBulkImportSummary,
  TmdbMediaCategory,
};

const VidSrcIdSchema = z.union([
  z.number().int().positive().max(999_999_999),
  z
    .string()
    .trim()
    .regex(/^(?:tt\d{5,10}|\d{1,10})$/i, "Must be a valid TMDB ID or IMDb ID (tt...)"),
]);

const PlayVidSrcSchema = z
  .object({
    type: z.enum(["movie", "tv"]),
    id: VidSrcIdSchema.optional(),
    tmdbId: z.number().int().positive().max(999_999_999).optional(),
    imdbId: z
      .string()
      .trim()
      .regex(/^tt\d{5,10}$/i)
      .optional(),
    season: z.number().int().positive().max(200).optional(),
    episode: z.number().int().positive().max(5_000).optional(),
    format: z.enum(["path", "query"]).optional(),
    autoplay: z.boolean().optional(),
    autonext: z.boolean().optional(),
    startAt: z.number().min(0).max(86_400).optional(),
    dsLang: z.string().trim().max(24).optional(),
    subUrl: z.string().trim().max(2_048).optional(),
    subFile: z.string().trim().max(2_048).optional(),
    subLabel: z.string().trim().max(60).optional(),
    subLang: z.string().trim().max(8).optional(),
    subInfo: z.string().trim().max(2_048).optional(),
    movieId: z.string().uuid().optional(),
    seriesId: z.string().uuid().optional(),
    episodeId: z.string().uuid().optional(),
  })
  .strict();

const UpdateVidSrcConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    movieEnabled: z.boolean().optional(),
    tvEnabled: z.boolean().optional(),
    downloadsEnabled: z.boolean().optional(),
    urlFormat: z.enum(["path", "query"]).optional(),
    baseUrl: z.string().trim().max(255).nullable().optional(),
  })
  .strict();

const ResolveVidSrcDownloadSchema = z
  .object({
    id: VidSrcIdSchema.optional(),
    tmdbId: z.number().int().positive().max(999_999_999).optional(),
    imdbId: z
      .string()
      .trim()
      .regex(/^tt\d{5,10}$/i)
      .optional(),
    title: z.string().trim().min(1).max(140).optional(),
    year: z.number().int().min(1888).max(2100).optional(),
    preferredResolution: z.number().int().min(144).max(4320).optional(),
  })
  .strict();

const TestVidSrcSchema = z
  .object({
    type: z.enum(["movie", "tv"]),
    id: VidSrcIdSchema,
    season: z.number().int().positive().max(200).optional(),
    episode: z.number().int().positive().max(5_000).optional(),
    format: z.enum(["path", "query"]).optional(),
    autoplay: z.boolean().optional(),
    autonext: z.boolean().optional(),
    startAt: z.number().min(0).max(86_400).optional(),
    dsLang: z.string().trim().max(24).optional(),
    subUrl: z.string().trim().max(2_048).optional(),
    subFile: z.string().trim().max(2_048).optional(),
    subLabel: z.string().trim().max(60).optional(),
    subLang: z.string().trim().max(8).optional(),
    subInfo: z.string().trim().max(2_048).optional(),
  })
  .strict();

const ContentInfoSchema = z
  .object({
    type: z.enum(["movie", "tv"]),
    id: VidSrcIdSchema,
    season: z.number().int().positive().max(200).optional(),
    episode: z.number().int().positive().max(5_000).optional(),
  })
  .strict();

const LatestFeedSchema = z
  .object({
    kind: z.enum(["movie", "tv", "episode"]),
    type: z.enum(["new", "add"]).optional(),
    page: z.number().int().min(1).max(50_000).optional(),
  })
  .strict();

const ImportLatestSchema = z
  .object({
    kind: z.enum(["movie", "tv"]),
    type: z.enum(["new", "add"]).optional(),
    page: z.number().int().min(1).max(50_000).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const IdListSchema = z
  .object({
    file: z.enum([
      "movie_imdb.txt",
      "movie_tmdb.txt",
      "tv_imdb.txt",
      "tv_tmdb.txt",
      "eps_tmdb.txt",
      "eps_imdb.txt",
    ]),
    offset: z.number().int().min(0).max(5_000_000).optional(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict();

const VidSrcCatalogInputSchema = z
  .object({
    tab: z.enum(["all", "movie", "tv", "episode"]).optional(),
    category: z.enum(["trending", "popular", "top_rated", "new_releases"]).optional(),
    genre: z.string().trim().max(40).optional(),
    query: z.string().trim().max(120).optional(),
    page: z.number().int().min(1).max(5_000).optional(),
  })
  .strict();

const BulkImportTmdbSchema = z
  .object({
    includeMovies: z.boolean().optional(),
    includeTv: z.boolean().optional(),
    categories: z
      .array(z.enum(["trending", "popular", "top_rated", "new_releases"]))
      .max(4)
      .optional(),
    pagesPerCategory: z.number().int().min(1).max(5).optional(),
    includePopularGenres: z.boolean().optional(),
  })
  .strict();

export const getVidSrcPublicConfigFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<VidSrcPublicConfig> => {
    const { getVidSrcConfig, toPublicVidSrcConfig } = await import("./vidsrc.server");
    const cfg = await getVidSrcConfig();
    return toPublicVidSrcConfig(cfg);
  },
);

export const getVidSrcCatalogFn = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => VidSrcCatalogInputSchema.parse(d ?? {}))
  .handler(async ({ data }): Promise<VidSrcCatalogResponse> => {
    const { getVidSrcCatalog } = await import("./vidsrc.server");
    return getVidSrcCatalog({
      tab: data.tab ?? "all",
      category: data.category ?? "trending",
      genre: data.genre ?? "",
      query: data.query ?? "",
      page: data.page ?? 1,
    });
  });

export const importAdminTmdbCatalogFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => BulkImportTmdbSchema.parse(d ?? {}))
  .handler(async ({ context, data }): Promise<TmdbBulkImportSummary> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { importTmdbCategoriesToDb } = await import("./tmdb-catalog.server");

    const summary = await importTmdbCategoriesToDb({
      includeMovies: data.includeMovies ?? true,
      includeTv: data.includeTv ?? true,
      categories: data.categories,
      pagesPerCategory: data.pagesPerCategory ?? 2,
      includePopularGenres: data.includePopularGenres ?? true,
    });

    await logAdminAction({
      actor: admin,
      action: "vidsrc.catalog.import_tmdb_all",
      targetType: "catalog",
      targetId: summary.categoriesProcessed.join(","),
      metadata: {
        moviesDiscovered: summary.moviesDiscovered,
        moviesImported: summary.moviesImported,
        moviesUpdated: summary.moviesUpdated,
        seriesDiscovered: summary.seriesDiscovered,
        seriesImported: summary.seriesImported,
        seriesUpdated: summary.seriesUpdated,
        genresLinked: summary.genresLinked,
      },
    });

    return summary;
  });

export const resolveVidSrcPlaybackFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PlayVidSrcSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcAuthorizedPlaybackResult> => {
    const { authorizeVidSrcPlayback } = await import("./vidsrc.server");
    return authorizeVidSrcPlayback({
      userId: context.userId,
      type: data.type,
      id: data.id,
      tmdbId: data.tmdbId,
      imdbId: data.imdbId,
      season: data.season,
      episode: data.episode,
      format: data.format,
      autoplay: data.autoplay,
      autonext: data.autonext,
      startAt: data.startAt,
      dsLang: data.dsLang,
      subUrl: data.subUrl,
      subFile: data.subFile,
      subLabel: data.subLabel,
      subLang: data.subLang,
      subInfo: data.subInfo,
      movieId: data.movieId,
      seriesId: data.seriesId,
      episodeId: data.episodeId,
    });
  });

export const resolveVidSrcDownloadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ResolveVidSrcDownloadSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcDownloadResolveResult> => {
    const [{ checkRateLimit }, { resolveVidSrcMovieDownload }] = await Promise.all([
      import("./rate-limit.server"),
      import("./vidsrc-download.server"),
    ]);

    const rl = checkRateLimit(`vidsrc-download:${context.userId}`, {
      limit: 20,
      windowMs: 60_000,
    });
    if (!rl.allowed) {
      return {
        ok: false,
        provider: "vidsrc",
        code: "RATE_LIMITED",
        error: "Too many download requests. Please wait a moment and try again.",
        status: 429,
      };
    }

    return resolveVidSrcMovieDownload({
      userId: context.userId,
      id: data.id,
      tmdbId: data.tmdbId,
      imdbId: data.imdbId,
      title: data.title,
      year: data.year,
      preferredResolution: data.preferredResolution,
    });
  });

export type AdminVidSrcDashboardData = {
  config: VidSrcProviderConfig;
  stats: {
    moviesTotal: number;
    moviesWithTmdb: number;
    seriesTotal: number;
    seriesWithTmdb: number;
  };
};

export const getAdminVidSrcDashboardFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminVidSrcDashboardData> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { getVidSrcConfig } = await import("./vidsrc.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [config, moviesTotalRes, moviesTmdbRes, seriesTotalRes, seriesTmdbRes] =
      await Promise.all([
        getVidSrcConfig({ bypassCache: true }),
        supabaseAdmin.from("movies").select("id", { count: "exact", head: true }),
        supabaseAdmin
          .from("movies")
          .select("id", { count: "exact", head: true })
          .not("tmdb_id", "is", null),
        supabaseAdmin.from("series").select("id", { count: "exact", head: true }),
        supabaseAdmin
          .from("series")
          .select("id", { count: "exact", head: true })
          .not("tmdb_id", "is", null),
      ]);

    return {
      config,
      stats: {
        moviesTotal: moviesTotalRes.count ?? 0,
        moviesWithTmdb: moviesTmdbRes.count ?? 0,
        seriesTotal: seriesTotalRes.count ?? 0,
        seriesWithTmdb: seriesTmdbRes.count ?? 0,
      },
    };
  });

export const updateAdminVidSrcConfigFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpdateVidSrcConfigSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcProviderConfig> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { updateVidSrcConfig } = await import("./vidsrc.server");

    const updated = await updateVidSrcConfig({
      enabled: data.enabled,
      movieEnabled: data.movieEnabled,
      tvEnabled: data.tvEnabled,
      downloadsEnabled: data.downloadsEnabled,
      urlFormat: data.urlFormat,
      baseUrl: data.baseUrl,
      updatedBy: admin.userId,
    });

    await logAdminAction({
      actor: admin,
      action: "vidsrc.config.update",
      targetType: "playback_provider_settings",
      targetId: "vidsrc",
      metadata: {
        enabled: updated.enabled,
        movieEnabled: updated.movieEnabled,
        tvEnabled: updated.tvEnabled,
        downloadsEnabled: updated.downloadsEnabled,
        urlFormat: updated.urlFormat,
        baseUrl: updated.baseUrl,
        isCustomDomain: updated.isCustomDomain,
      },
    });

    return updated;
  });

export const testAdminVidSrcIntegrationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => TestVidSrcSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcAuthorizedPlaybackResult> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { authorizeVidSrcPlayback } = await import("./vidsrc.server");

    return authorizeVidSrcPlayback({
      userId: admin.userId,
      type: data.type,
      id: data.id,
      season: data.season,
      episode: data.episode,
      format: data.format,
      autoplay: data.autoplay,
      autonext: data.autonext,
      startAt: data.startAt,
      dsLang: data.dsLang || undefined,
      subUrl: data.subUrl || undefined,
      subFile: data.subFile || undefined,
      subLabel: data.subLabel || undefined,
      subLang: data.subLang || undefined,
      subInfo: data.subInfo || undefined,
      allowAdminTest: true,
    });
  });

export const fetchAdminVidSrcContentInfoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ContentInfoSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcContentInfoResult> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { fetchVidSrcContentInfo, getVidSrcConfig } = await import("./vidsrc.server");
    const cfg = await getVidSrcConfig();

    return fetchVidSrcContentInfo(
      {
        type: data.type,
        id: data.id,
        season: data.season,
        episode: data.episode,
      },
      { baseUrl: cfg.baseUrl },
    );
  });

export const fetchAdminVidSrcLatestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => LatestFeedSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcLatestFeedResult | VidSrcLatestFeedError> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { fetchVidSrcLatestFeed, getVidSrcConfig } = await import("./vidsrc.server");
    const cfg = await getVidSrcConfig();

    return fetchVidSrcLatestFeed(
      {
        kind: data.kind,
        type: data.type,
        page: data.page,
      },
      { baseUrl: cfg.baseUrl },
    );
  });

export const importAdminVidSrcLatestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ImportLatestSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcCatalogImportSummary> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { importVidSrcLatestToDb } = await import("./vidsrc.server");

    const summary = await importVidSrcLatestToDb({
      kind: data.kind,
      type: data.type ?? "new",
      page: data.page ?? 1,
      limit: data.limit ?? 25,
    });

    await logAdminAction({
      actor: admin,
      action: "vidsrc.catalog.import_latest",
      targetType: data.kind === "tv" ? "series" : "movies",
      targetId: `${data.kind}:${summary.feedType}:${data.page ?? 1}`,
      metadata: {
        fetched: summary.fetched,
        moviesImported: summary.moviesImported,
        moviesUpdated: summary.moviesUpdated,
        seriesImported: summary.seriesImported,
        seriesUpdated: summary.seriesUpdated,
        skipped: summary.skipped,
      },
    });

    return summary;
  });

export const fetchAdminVidSrcIdListFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => IdListSchema.parse(d))
  .handler(async ({ context, data }): Promise<VidSrcIdListResult> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { fetchVidSrcIdList, getVidSrcConfig } = await import("./vidsrc.server");
    const cfg = await getVidSrcConfig();

    return fetchVidSrcIdList(
      {
        file: data.file,
        offset: data.offset ?? 0,
        limit: data.limit ?? 100,
      },
      { baseUrl: cfg.baseUrl },
    );
  });
