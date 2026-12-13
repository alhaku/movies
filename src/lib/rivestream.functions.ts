// TanStack Start server functions for RiveStream playback provider & Admin controls.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type {
  BackblazeB2ConnectionTestResult,
  BackblazeB2PublicStatus,
} from "./backblaze-b2.server";
import type { BackblazeRiveStreamSyncSummary } from "./rivestream-backblaze.server";
import type {
  RiveStreamAuthorizedPlaybackResult,
  RiveStreamCatalogImportSummary,
  RiveStreamCatalogItem,
  RiveStreamCatalogResponse,
  RiveStreamContentType,
  RiveStreamPlaybackMode,
  RiveStreamProviderConfig,
  RiveStreamPublicConfig,
  TmdbMatchReviewRecord,
  TmdbSearchCandidate,
} from "./rivestream.server";

export type {
  BackblazeB2ConnectionTestResult,
  BackblazeB2PublicStatus,
  BackblazeRiveStreamSyncSummary,
  RiveStreamAuthorizedPlaybackResult,
  RiveStreamCatalogImportSummary,
  RiveStreamCatalogItem,
  RiveStreamCatalogResponse,
  RiveStreamContentType,
  RiveStreamPlaybackMode,
  RiveStreamProviderConfig,
  RiveStreamPublicConfig,
  TmdbMatchReviewRecord,
  TmdbSearchCandidate,
};

const PlayInputSchema = z
  .object({
    type: z.enum(["movie", "tv"]),
    tmdbId: z.number().int().positive().max(999_999_999).optional(),
    mode: z.enum(["standard", "aggregator", "torrent"]).optional(),
    season: z.number().int().positive().max(200).optional(),
    episode: z.number().int().positive().max(5_000).optional(),
    movieId: z.string().uuid().optional(),
    seriesId: z.string().uuid().optional(),
    episodeId: z.string().uuid().optional(),
  })
  .strict();

const UpdateConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    defaultMode: z.enum(["standard", "aggregator", "torrent"]).optional(),
    movieEnabled: z.boolean().optional(),
    tvEnabled: z.boolean().optional(),
    downloadsEnabled: z.boolean().optional(),
  })
  .strict();

const TestIntegrationSchema = z
  .object({
    type: z.enum(["movie", "tv"]),
    tmdbId: z.number().int().positive().max(999_999_999),
    mode: z.enum(["standard", "aggregator", "torrent"]).optional(),
    season: z.number().int().positive().max(200).optional(),
    episode: z.number().int().positive().max(5_000).optional(),
  })
  .strict();

const RunBatchMatchSchema = z
  .object({
    mediaType: z.enum(["movie", "tv"]),
    limit: z.number().int().min(1).max(40).optional(),
    offset: z.number().int().min(0).max(50_000).optional(),
  })
  .strict();

const ImportCatalogSchema = z
  .object({
    includeMovies: z.boolean().optional(),
    includeSeries: z.boolean().optional(),
  })
  .strict();

const ReviewActionSchema = z
  .object({
    reviewId: z.string().uuid(),
    action: z.enum(["approve", "reject"]),
    tmdbId: z.number().int().positive().max(999_999_999).optional(),
  })
  .strict();

const ManualAssignTmdbSchema = z
  .object({
    mediaType: z.enum(["movie", "tv"]),
    recordId: z.string().uuid(),
    tmdbId: z.number().int().positive().max(999_999_999),
    allowOverwrite: z.boolean().optional(),
  })
  .strict();

const SearchCatalogForTmdbSchema = z
  .object({
    mediaType: z.enum(["movie", "tv"]),
    query: z.string().trim().max(120).optional(),
    onlyMissing: z.boolean().optional(),
  })
  .strict();

const CatalogInputSchema = z
  .object({
    type: z.enum(["all", "movie", "tv"]).optional(),
    query: z.string().trim().max(120).optional(),
  })
  .strict();

const BackblazeSyncInputSchema = z
  .object({
    includeMovies: z.boolean().optional(),
    includeSeries: z.boolean().optional(),
    maxItems: z.number().int().min(1).max(80).optional(),
    offset: z.number().int().min(0).max(50_000).optional(),
    uploadImages: z.boolean().optional(),
    syncToDatabase: z.boolean().optional(),
  })
  .strict();

/**
 * Returns non-sensitive RiveStream provider availability for watch pages.
 */
export const getRiveStreamPublicConfigFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<RiveStreamPublicConfig> => {
    const { getRiveStreamConfig, toPublicRiveStreamConfig } = await import("./rivestream.server");
    const cfg = await getRiveStreamConfig();
    return toPublicRiveStreamConfig(cfg);
  },
);

/**
 * Returns the playable RiveStream catalog (MovieStream DB matches, live TMDB, and verified featured titles).
 */
export const getRiveStreamCatalogFn = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => CatalogInputSchema.parse(d ?? {}))
  .handler(async ({ data }): Promise<RiveStreamCatalogResponse> => {
    const { getRiveStreamCatalog } = await import("./rivestream.server");
    return getRiveStreamCatalog({
      type: data.type ?? "all",
      query: data.query ?? "",
    });
  });

/**
 * Resolves an authorized RiveStream embed URL for an authenticated user,
 * respecting active subscription & free preview viewing limits.
 */
export const resolveRiveStreamPlaybackFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PlayInputSchema.parse(d))
  .handler(async ({ context, data }): Promise<RiveStreamAuthorizedPlaybackResult> => {
    const { authorizeRiveStreamPlayback } = await import("./rivestream.server");
    return authorizeRiveStreamPlayback({
      userId: context.userId,
      type: data.type,
      tmdbId: data.tmdbId,
      mode: data.mode,
      season: data.season,
      episode: data.episode,
      movieId: data.movieId,
      seriesId: data.seriesId,
      episodeId: data.episodeId,
    });
  });

export type AdminRiveStreamDashboardData = {
  config: RiveStreamProviderConfig;
  tmdbApiConfigured: boolean;
  tmdbLookupSource: "tmdb-api" | "public-catalog";
  backblazeStatus: BackblazeB2PublicStatus;
  stats: {
    moviesTotal: number;
    moviesWithTmdb: number;
    seriesTotal: number;
    seriesWithTmdb: number;
    pendingReviews: number;
  };
  pendingReviews: TmdbMatchReviewRecord[];
  unmatchedMovies: Array<{ id: string; title: string; release_year: number; tmdb_id: number | null }>;
  unmatchedSeries: Array<{ id: string; title: string; release_year: number; tmdb_id: number | null }>;
};

export const getAdminRiveStreamDashboardFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminRiveStreamDashboardData> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { ensureRiveStreamSchema, getRiveStreamConfig, getTmdbLookupSource } = await import(
      "./rivestream.server"
    );
    const { getBackblazeB2ConfigStatus } = await import("./backblaze-b2.server");
    await ensureRiveStreamSchema();

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [
      config,
      moviesTotalRes,
      moviesTmdbRes,
      seriesTotalRes,
      seriesTmdbRes,
      reviewsRes,
      unmatchedMoviesRes,
      unmatchedSeriesRes,
    ] = await Promise.all([
      getRiveStreamConfig({ bypassCache: true }),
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
      supabaseAdmin
        .from("tmdb_match_reviews")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(40),
      supabaseAdmin
        .from("movies")
        .select("id, title, release_year, tmdb_id")
        .is("tmdb_id", null)
        .order("created_at", { ascending: false })
        .limit(20),
      supabaseAdmin
        .from("series")
        .select("id, title, release_year, tmdb_id")
        .is("tmdb_id", null)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    const pendingReviews: TmdbMatchReviewRecord[] = Array.isArray(reviewsRes.data)
      ? reviewsRes.data.map((r) => ({
          id: r.id,
          mediaType: r.media_type === "tv" ? "tv" : "movie",
          recordId: r.record_id,
          recordTitle: r.record_title,
          recordYear: r.record_year,
          status:
            r.status === "approved" || r.status === "rejected" ? r.status : "pending",
          selectedTmdbId: r.selected_tmdb_id,
          candidates: Array.isArray(r.candidates)
            ? (r.candidates as unknown as TmdbSearchCandidate[])
            : [],
          confidence: r.confidence,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        }))
      : [];

    const unmatchedMovies = Array.isArray(unmatchedMoviesRes.data)
      ? unmatchedMoviesRes.data.map((m) => ({
          id: m.id,
          title: m.title,
          release_year: m.release_year,
          tmdb_id: (m as { tmdb_id?: number | null }).tmdb_id ?? null,
        }))
      : [];

    const unmatchedSeries = Array.isArray(unmatchedSeriesRes.data)
      ? unmatchedSeriesRes.data.map((s) => ({
          id: s.id,
          title: s.title,
          release_year: s.release_year,
          tmdb_id: (s as { tmdb_id?: number | null }).tmdb_id ?? null,
        }))
      : [];

    return {
      config,
      tmdbApiConfigured: true,
      tmdbLookupSource: getTmdbLookupSource(),
      backblazeStatus: getBackblazeB2ConfigStatus(),
      stats: {
        moviesTotal: moviesTotalRes.count ?? 0,
        moviesWithTmdb: moviesTmdbRes.count ?? 0,
        seriesTotal: seriesTotalRes.count ?? 0,
        seriesWithTmdb: seriesTmdbRes.count ?? 0,
        pendingReviews: pendingReviews.length,
      },
      pendingReviews,
      unmatchedMovies,
      unmatchedSeries,
    };
  });

export const updateAdminRiveStreamConfigFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpdateConfigSchema.parse(d))
  .handler(async ({ context, data }): Promise<RiveStreamProviderConfig> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { updateRiveStreamConfig } = await import("./rivestream.server");

    const updated = await updateRiveStreamConfig({
      enabled: data.enabled,
      defaultMode: data.defaultMode,
      movieEnabled: data.movieEnabled,
      tvEnabled: data.tvEnabled,
      downloadsEnabled: data.downloadsEnabled,
      updatedBy: admin.userId,
    });

    await logAdminAction({
      actor: admin,
      action: "rivestream.config.update",
      targetType: "playback_provider_settings",
      targetId: "rivestream",
      metadata: {
        enabled: updated.enabled,
        defaultMode: updated.defaultMode,
        movieEnabled: updated.movieEnabled,
        tvEnabled: updated.tvEnabled,
        downloadsEnabled: updated.downloadsEnabled,
      },
    });

    return updated;
  });

export const testAdminRiveStreamIntegrationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => TestIntegrationSchema.parse(d))
  .handler(async ({ context, data }): Promise<RiveStreamAuthorizedPlaybackResult> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { authorizeRiveStreamPlayback } = await import("./rivestream.server");

    return authorizeRiveStreamPlayback({
      userId: admin.userId,
      type: data.type,
      tmdbId: data.tmdbId,
      mode: data.mode,
      season: data.season,
      episode: data.episode,
      allowAdminTest: true,
    });
  });

export const runAdminTmdbBatchMatchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RunBatchMatchSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { runSafeTmdbBatchMatching } = await import("./rivestream.server");

    const summary = await runSafeTmdbBatchMatching({
      mediaType: data.mediaType,
      ...(data.limit !== undefined ? { limit: data.limit } : {}),
      ...(data.offset !== undefined ? { offset: data.offset } : {}),
    });

    await logAdminAction({
      actor: admin,
      action: "rivestream.tmdb.batch_match",
      targetType: data.mediaType === "tv" ? "series" : "movies",
      targetId: data.mediaType,
      metadata: summary,
    });

    return summary;
  });

export const importAdminRiveStreamCatalogFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ImportCatalogSchema.parse(d ?? {}))
  .handler(async ({ context, data }): Promise<RiveStreamCatalogImportSummary> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { importRiveStreamCatalogToDb } = await import("./rivestream.server");

    const summary = await importRiveStreamCatalogToDb({
      includeMovies: data.includeMovies !== false,
      includeSeries: data.includeSeries !== false,
    });

    await logAdminAction({
      actor: admin,
      action: "rivestream.catalog.import_db_only",
      targetType: "catalog",
      targetId: "rivestream",
      metadata: summary,
    });

    return summary;
  });

export const resolveAdminTmdbReviewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ReviewActionSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { assignTmdbIdToCatalogRecord } = await import("./rivestream.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: review, error } = await supabaseAdmin
      .from("tmdb_match_reviews")
      .select("*")
      .eq("id", data.reviewId)
      .maybeSingle();

    if (error || !review) {
      return { ok: false as const, error: "Review item not found." };
    }

    if (data.action === "reject") {
      const nowIso = new Date().toISOString();
      await supabaseAdmin
        .from("tmdb_match_reviews")
        .update({
          status: "rejected",
          reviewed_by: admin.userId,
          reviewed_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", data.reviewId);

      await logAdminAction({
        actor: admin,
        action: "rivestream.tmdb.review_reject",
        targetType: "tmdb_match_reviews",
        targetId: data.reviewId,
      });

      return { ok: true as const };
    }

    const chosenTmdbId = data.tmdbId ?? review.selected_tmdb_id;
    if (!chosenTmdbId) {
      return { ok: false as const, error: "Please select a TMDB candidate to approve." };
    }

    const mediaType: RiveStreamContentType = review.media_type === "tv" ? "tv" : "movie";
    const assigned = await assignTmdbIdToCatalogRecord({
      mediaType,
      recordId: review.record_id,
      tmdbId: chosenTmdbId,
      allowOverwrite: false,
      reviewId: data.reviewId,
      reviewedBy: admin.userId,
    });

    if (assigned.ok) {
      await logAdminAction({
        actor: admin,
        action: "rivestream.tmdb.review_approve",
        targetType: mediaType === "tv" ? "series" : "movies",
        targetId: review.record_id,
        metadata: { tmdbId: chosenTmdbId, reviewId: data.reviewId },
      });
    }

    return assigned;
  });

export const manualAssignAdminTmdbIdFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ManualAssignTmdbSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { assignTmdbIdToCatalogRecord } = await import("./rivestream.server");

    const res = await assignTmdbIdToCatalogRecord({
      mediaType: data.mediaType,
      recordId: data.recordId,
      tmdbId: data.tmdbId,
      allowOverwrite: data.allowOverwrite ?? false,
      reviewedBy: admin.userId,
    });

    if (res.ok) {
      await logAdminAction({
        actor: admin,
        action: "rivestream.tmdb.manual_assign",
        targetType: data.mediaType === "tv" ? "series" : "movies",
        targetId: data.recordId,
        metadata: { tmdbId: data.tmdbId },
      });
    }

    return res;
  });

export const searchAdminCatalogForTmdbFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SearchCatalogForTmdbSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { sanitizePostgrestSearch } = await import("./admin-pagination");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const table = data.mediaType === "tv" ? "series" : "movies";
    let query = supabaseAdmin
      .from(table)
      .select("id, title, release_year, tmdb_id")
      .order("created_at", { ascending: false })
      .limit(25);

    if (data.onlyMissing) {
      query = query.is("tmdb_id", null);
    }
    const cleanSearch = sanitizePostgrestSearch(data.query ?? "");
    if (cleanSearch) {
      query = query.ilike("title", `%${cleanSearch}%`);
    }

    const { data: rows } = await query;
    return Array.isArray(rows)
      ? rows.map((r) => ({
          id: r.id,
          title: r.title,
          release_year: r.release_year,
          tmdb_id: (r as { tmdb_id?: number | null }).tmdb_id ?? null,
        }))
      : [];
  });

export const testAdminBackblazeConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BackblazeB2ConnectionTestResult> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { testBackblazeB2Connection } = await import("./backblaze-b2.server");
    return testBackblazeB2Connection();
  });

export const syncAdminRiveStreamToBackblazeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => BackblazeSyncInputSchema.parse(d ?? {}))
  .handler(async ({ context, data }): Promise<BackblazeRiveStreamSyncSummary> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { syncRiveStreamCatalogToBackblaze } = await import("./rivestream-backblaze.server");

    const summary = await syncRiveStreamCatalogToBackblaze({
      includeMovies: data.includeMovies !== false,
      includeSeries: data.includeSeries !== false,
      maxItems: data.maxItems ?? 25,
      offset: data.offset ?? 0,
      uploadImages: data.uploadImages !== false,
      syncToDatabase: data.syncToDatabase !== false,
    });

    await logAdminAction({
      actor: admin,
      action: "rivestream.backblaze.sync",
      targetType: "backblaze_b2",
      targetId: summary.bucketName,
      metadata: {
        batchOffset: summary.batchOffset,
        batchProcessed: summary.batchProcessed,
        moviesSynced: summary.moviesSynced,
        seriesSynced: summary.seriesSynced,
        metadataFilesUploaded: summary.metadataFilesUploaded,
        imagesUploaded: summary.imagesUploaded,
        dbImported: summary.dbImported,
        dbUpdated: summary.dbUpdated,
      },
    });

    return summary;
  });
