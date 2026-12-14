import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { BackblazeB2ConnectionTestResult } from "./backblaze-b2.server";
import type {
  SoftwatchB2MediaType,
  SoftwatchB2MirrorStatus,
  SoftwatchBackblazeAutoStatus,
  SoftwatchBackblazeAutoTickResult,
  SoftwatchBackblazeImportItemResult,
  SoftwatchBackblazeMirrorRecord,
} from "./softwatch-backblaze.server";

export type SoftwatchBackblazeFilter =
  | "all"
  | "movies"
  | "episodes"
  | "waiting"
  | "ready"
  | "uploading"
  | "failed";

export type SoftwatchBackblazeDashboardItem = {
  externalId: string;
  mediaType: SoftwatchB2MediaType;
  title: string;
  seriesTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  vjName: string | null;
  posterUrl: string | null;
  description: string | null;
  genres: string[];
  releaseYear: string | number | null;
  quality: string | null;
  reportedSize: string | null;
  hasHealthySourceUrl: boolean;
  mirror: {
    bucket: string;
    videoKey: string;
    videoUrl: string | null;
    posterKey: string | null;
    posterUrl: string | null;
    backdropKey: string | null;
    metadataKey: string | null;
    metadataUrl: string | null;
    bytesUploaded: number;
    contentType: string | null;
    status: SoftwatchB2MirrorStatus;
    progressPct: number;
    lastError: string | null;
    updatedAt: string;
  } | null;
};

export type SoftwatchBackblazeDashboardResponse = {
  config: {
    configured: boolean;
    bucketName: string | null;
    endpointHost: string | null;
    region: string | null;
    publicUrl: string | null;
    softwatchPrefix: string;
    missingVars: string[];
    transport: "s3" | "native-b2";
    keyFormat: string;
    credentialWarning: string | null;
    playbackEnabled: boolean;
    includeEpisodes: boolean;
    autoEnabled: boolean;
    intervalSeconds: number;
    maxBatch: number;
  };
  autoStatus: SoftwatchBackblazeAutoStatus;
  stats: {
    totalUniqueTitles: number;
    totalCatalogMovies: number;
    totalCatalogEpisodes: number;
    duplicatesFiltered: number;
    mirroredTotal: number;
    readyCount: number;
    uploadingCount: number;
    failedCount: number;
    waitingQueueCount: number;
    totalBytesBackedUp: number;
    postersBackedUpCount: number;
    metadataBackedUpCount: number;
  };
  items: SoftwatchBackblazeDashboardItem[];
  page: number;
  pageSize: number;
  totalFiltered: number;
  setupSql: string;
};

type AdminCheckContext = {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
};

async function assertAdmin(ctx: AdminCheckContext) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/** Admin: read live status and paginated catalog for SoftWatch -> Backblaze B2 pipeline. */
export const getSoftwatchBackblazeDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        filter: z
          .enum(["all", "movies", "episodes", "waiting", "ready", "uploading", "failed"])
          .default("all"),
        search: z.string().max(120).optional(),
        page: z.number().int().min(1).max(500).default(1),
        pageSize: z.number().int().min(10).max(50).default(25),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<SoftwatchBackblazeDashboardResponse> => {
    await assertAdmin(context);

    const [
      {
        SOFTWATCH_BACKBLAZE_MIRRORS_SETUP_SQL,
        buildSoftwatchB2DedupeKey,
        deduplicateSoftwatchCatalogEntries,
        ensureSoftwatchBackblazeAutoScheduler,
        getSoftwatchBackblazeAutoStatus,
        getSoftwatchBackblazePublicConfig,
        isSafeSoftwatchMediaUrl,
        listAllSoftwatchBackblazeMirrors,
      },
      { getSoftwatchCatalogForMirror, isKnownOfflineBackupMediaUrl },
    ] = await Promise.all([
      import("./softwatch-backblaze.server"),
      import("./softwatch-backup.server"),
    ]);

    ensureSoftwatchBackblazeAutoScheduler();

    const cfg = getSoftwatchBackblazePublicConfig();
    const [rawCatalog, mirrorRows] = await Promise.all([
      getSoftwatchCatalogForMirror(isSafeSoftwatchMediaUrl),
      listAllSoftwatchBackblazeMirrors(6000),
    ]);

    const { unique: catalog, duplicateCount: duplicatesFiltered } =
      deduplicateSoftwatchCatalogEntries(rawCatalog);

    const byId = new Map<string, SoftwatchBackblazeMirrorRecord>();
    const byDedupe = new Map<string, SoftwatchBackblazeMirrorRecord>();
    for (const row of mirrorRows) {
      byId.set(`${row.media_type}:${row.external_id}`, row);
      if (row.dedupe_key) byDedupe.set(row.dedupe_key, row);
    }

    let totalCatalogMovies = 0;
    let totalCatalogEpisodes = 0;
    let mirroredTotal = 0;
    let readyCount = 0;
    let uploadingCount = 0;
    let failedCount = 0;
    let totalBytesBackedUp = 0;
    let postersBackedUpCount = 0;
    let metadataBackedUpCount = 0;

    const merged: SoftwatchBackblazeDashboardItem[] = catalog.map((entry) => {
      if (entry.mediaType === "movie") totalCatalogMovies += 1;
      else totalCatalogEpisodes += 1;

      const dedupeKey = buildSoftwatchB2DedupeKey(entry);
      const row =
        byId.get(`${entry.mediaType}:${entry.externalId}`) ?? byDedupe.get(dedupeKey) ?? null;

      if (row) {
        mirroredTotal += 1;
        if (row.status === "ready") {
          readyCount += 1;
          totalBytesBackedUp += Number(row.bytes_uploaded) || 0;
        } else if (row.status === "failed") {
          failedCount += 1;
        } else {
          uploadingCount += 1;
        }
        if (row.b2_poster_key) postersBackedUpCount += 1;
        if (row.b2_metadata_key && row.status === "ready") metadataBackedUpCount += 1;
      }

      const hasHealthySourceUrl = Boolean(
        entry.sourceUrl && !isKnownOfflineBackupMediaUrl(entry.sourceUrl),
      );

      return {
        externalId: entry.externalId,
        mediaType: entry.mediaType,
        title: entry.title,
        seriesTitle: entry.seriesTitle,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        vjName: entry.vjName,
        posterUrl: row?.b2_poster_url || entry.posterUrl,
        description: row?.description || entry.description,
        genres: row?.genres?.length ? row.genres : entry.genres,
        releaseYear: entry.releaseYear,
        quality: row?.quality || entry.quality,
        reportedSize: row?.file_size || entry.size,
        hasHealthySourceUrl,
        mirror: row
          ? {
              bucket: row.b2_bucket,
              videoKey: row.b2_video_key,
              videoUrl: row.b2_video_url,
              posterKey: row.b2_poster_key,
              posterUrl: row.b2_poster_url,
              backdropKey: row.b2_backdrop_key,
              metadataKey: row.b2_metadata_key,
              metadataUrl: row.b2_metadata_url,
              bytesUploaded: Number(row.bytes_uploaded) || 0,
              contentType: row.content_type,
              status: row.status,
              progressPct: row.progress_pct,
              lastError: row.last_error,
              updatedAt: row.updated_at,
            }
          : null,
      };
    });

    const q = data.search?.trim().toLowerCase() ?? "";
    const filtered = merged.filter((item) => {
      if (data.filter === "movies" && item.mediaType !== "movie") return false;
      if (data.filter === "episodes" && item.mediaType !== "episode") return false;
      if (data.filter === "waiting" && item.mirror !== null) return false;
      if (data.filter === "ready" && item.mirror?.status !== "ready") return false;
      if (
        data.filter === "uploading" &&
        (!item.mirror || (item.mirror.status !== "uploading" && item.mirror.status !== "queued"))
      ) {
        return false;
      }
      if (data.filter === "failed" && item.mirror?.status !== "failed") return false;

      if (q) {
        const haystack = [
          item.externalId,
          item.title,
          item.seriesTitle ?? "",
          item.vjName ?? "",
          item.mirror?.videoKey ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const statusPriority = (item: SoftwatchBackblazeDashboardItem): number => {
      if (!item.mirror) return 1;
      if (item.mirror.status === "uploading" || item.mirror.status === "queued") return 3;
      if (item.mirror.status === "ready") return 2;
      return 0;
    };

    filtered.sort((a, b) => {
      const diff = statusPriority(b) - statusPriority(a);
      if (diff !== 0) return diff;
      if (a.mediaType !== b.mediaType) return a.mediaType === "movie" ? -1 : 1;
      return a.title.localeCompare(b.title);
    });

    const totalFiltered = filtered.length;
    const start = (data.page - 1) * data.pageSize;
    const items = filtered.slice(start, start + data.pageSize);

    return {
      config: {
        configured: cfg.configured,
        bucketName: cfg.bucketName,
        endpointHost: cfg.endpointHost,
        region: cfg.region,
        publicUrl: cfg.publicUrl,
        softwatchPrefix: cfg.softwatchPrefix,
        missingVars: cfg.missingVars,
        transport: cfg.transport,
        keyFormat: cfg.keyFormat,
        credentialWarning: cfg.credentialWarning ?? null,
        playbackEnabled: cfg.playbackEnabled,
        includeEpisodes: cfg.includeEpisodes,
        autoEnabled: cfg.autoEnabled,
        intervalSeconds: cfg.intervalSeconds,
        maxBatch: cfg.maxBatch,
      },
      autoStatus: getSoftwatchBackblazeAutoStatus(),
      stats: {
        totalUniqueTitles: merged.length,
        totalCatalogMovies,
        totalCatalogEpisodes,
        duplicatesFiltered,
        mirroredTotal,
        readyCount,
        uploadingCount,
        failedCount,
        waitingQueueCount: Math.max(0, merged.length - mirroredTotal),
        totalBytesBackedUp,
        postersBackedUpCount,
        metadataBackedUpCount,
      },
      items,
      page: data.page,
      pageSize: data.pageSize,
      totalFiltered,
      setupSql: SOFTWATCH_BACKBLAZE_MIRRORS_SETUP_SQL,
    };
  });

/** Admin: test live Backblaze B2 bucket connectivity. */
export const testSoftwatchBackblazeConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BackblazeB2ConnectionTestResult> => {
    await assertAdmin(context);
    const { testSoftwatchBackblazeConnection } = await import("./softwatch-backblaze.server");
    return testSoftwatchBackblazeConnection();
  });

/** Admin: trigger an immediate automatic SoftWatch -> Backblaze B2 batch import. */
export const runSoftwatchBackblazeBatchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        maxBatch: z.number().int().min(1).max(10).optional(),
        includeEpisodes: z.boolean().optional(),
        retryFailed: z.boolean().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<SoftwatchBackblazeAutoTickResult> => {
    await assertAdmin(context);
    const { runSoftwatchBackblazeAutoTick } = await import("./softwatch-backblaze.server");
    return runSoftwatchBackblazeAutoTick({
      trigger: "manual",
      ...(data.maxBatch !== undefined ? { maxBatch: data.maxBatch } : {}),
      ...(data.includeEpisodes !== undefined ? { includeEpisodes: data.includeEpisodes } : {}),
      ...(data.retryFailed !== undefined ? { retryFailed: data.retryFailed } : {}),
    });
  });

/** Admin: import or retry a specific SoftWatch movie/episode into Backblaze B2 immediately. */
export const importSingleSoftwatchToBackblazeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        externalId: z.string().trim().min(1).max(120),
        mediaType: z.enum(["movie", "episode"]),
        forceReimport: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<SoftwatchBackblazeImportItemResult> => {
    await assertAdmin(context);
    const [
      {
        importSoftwatchItemToBackblaze,
        isSafeSoftwatchMediaUrl,
        syncSoftwatchBackblazeCatalogIndex,
      },
      { getSoftwatchCatalogForMirror },
    ] = await Promise.all([
      import("./softwatch-backblaze.server"),
      import("./softwatch-backup.server"),
    ]);

    const catalog = await getSoftwatchCatalogForMirror(isSafeSoftwatchMediaUrl);
    const entry = catalog.find(
      (item) => item.externalId === data.externalId && item.mediaType === data.mediaType,
    );
    if (!entry) {
      return {
        ok: false,
        action: "failed",
        externalId: data.externalId,
        mediaType: data.mediaType,
        title: data.externalId,
        videoKey: null,
        metadataKey: null,
        bytesUploaded: 0,
        error: "Title not found in SoftWatch catalog.",
      };
    }

    const result = await importSoftwatchItemToBackblaze({
      entry,
      forceReimport: data.forceReimport,
    });
    if (result.ok && (result.action === "imported" || result.action === "adopted")) {
      await syncSoftwatchBackblazeCatalogIndex().catch(() => {});
    }
    return result;
  });

/** Admin: regenerate and publish `{prefix}/catalog/index.json` in Backblaze B2. */
export const syncSoftwatchBackblazeIndexFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { syncSoftwatchBackblazeCatalogIndex } = await import("./softwatch-backblaze.server");
    return syncSoftwatchBackblazeCatalogIndex();
  });
