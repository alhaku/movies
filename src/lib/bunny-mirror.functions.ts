import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type {
  BunnyMirrorAutoStatus,
  BunnyMirrorConnectionStatus,
  BunnyMirrorMediaType,
  BunnyMirrorRecord,
  BunnyMirrorStatus,
} from "./bunny-mirror.server";

export type BunnyMirrorFilter =
  | "all"
  | "movies"
  | "episodes"
  | "waiting"
  | "ready"
  | "processing"
  | "failed";

export type BunnyMirrorDashboardItem = {
  externalId: string;
  mediaType: BunnyMirrorMediaType;
  title: string;
  seriesTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  vjName: string | null;
  posterUrl: string | null;
  description: string | null;
  genres: string[];
  releaseYear: string | number | null;
  mirror: {
    bunnyLibraryId: string;
    bunnyVideoId: string;
    bunnyCdnHostname: string | null;
    status: BunnyMirrorStatus;
    encodeProgress: number;
    durationSeconds: number | null;
    availableResolutions: string | null;
    mirroredPosterUrl: string | null;
    bunnyThumbnailSyncedAt: string | null;
    bunnyMetadataSyncedAt: string | null;
    lastError: string | null;
    updatedAt: string;
  } | null;
};

export type BunnyMirrorDashboardResponse = {
  config: {
    configured: boolean;
    libraryId: string | null;
    cdnHostname: string | null;
    tokenAuthEnabled: boolean;
    sharesPrimaryLibraryId: boolean;
    r2PosterMirrorEnabled: boolean;
  };
  autoStatus: BunnyMirrorAutoStatus;
  stats: {
    totalUniqueTitles: number;
    totalCatalogMovies: number;
    totalCatalogEpisodes: number;
    duplicatesFiltered: number;
    mirroredTotal: number;
    readyCount: number;
    processingCount: number;
    failedCount: number;
    waitingQueueCount: number;
    postersSyncedCount: number;
    metadataSyncedCount: number;
  };
  items: BunnyMirrorDashboardItem[];
  page: number;
  pageSize: number;
  totalFiltered: number;
};

type AdminCheckContext = {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
};

async function assertAdmin(ctx: AdminCheckContext) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/** Admin: read-only monitor of automatic Bunny Stream upload progress (zero manual uploads). */
export const getBunnyMirrorDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        filter: z
          .enum(["all", "movies", "episodes", "waiting", "ready", "processing", "failed"])
          .default("all"),
        search: z.string().max(120).optional(),
        page: z.number().int().min(1).max(500).default(1),
        pageSize: z.number().int().min(10).max(50).default(25),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<BunnyMirrorDashboardResponse> => {
    await assertAdmin(context);

    const [
      { getBunnyMirrorServerConfig, getBunnyServerConfig },
      {
        buildBunnyMirrorDedupeKey,
        deduplicateMirrorCatalogEntries,
        ensureBunnyMirrorAutoScheduler,
        getBunnyMirrorAutoStatus,
        isR2PosterMirrorEnabled,
        listAllBunnyMirrors,
      },
      { getSoftwatchCatalogForMirror },
      { isSafeMunowatchMediaUrl },
    ] = await Promise.all([
      import("./bunny-stream.server"),
      import("./bunny-mirror.server"),
      import("./softwatch-backup.server"),
      import("./munowatch.server"),
    ]);

    ensureBunnyMirrorAutoScheduler();

    const mirrorCfg = getBunnyMirrorServerConfig();
    const primaryCfg = getBunnyServerConfig();

    const [rawCatalog, mirrorRows] = await Promise.all([
      getSoftwatchCatalogForMirror(isSafeMunowatchMediaUrl),
      listAllBunnyMirrors(6000),
    ]);

    const { unique: catalog, duplicateCount: duplicatesFiltered } =
      deduplicateMirrorCatalogEntries(rawCatalog);

    const mirrorByIdKey = new Map<string, BunnyMirrorRecord>();
    const mirrorByDedupeKey = new Map<string, BunnyMirrorRecord>();
    for (const row of mirrorRows) {
      mirrorByIdKey.set(`${row.media_type}:${row.external_id}`, row);
      if (row.dedupe_key) {
        mirrorByDedupeKey.set(row.dedupe_key, row);
      }
    }

    let totalCatalogMovies = 0;
    let totalCatalogEpisodes = 0;
    let readyCount = 0;
    let processingCount = 0;
    let failedCount = 0;
    let mirroredTotal = 0;
    let postersSyncedCount = 0;
    let metadataSyncedCount = 0;

    const merged: BunnyMirrorDashboardItem[] = catalog.map((entry) => {
      if (entry.mediaType === "movie") totalCatalogMovies += 1;
      else totalCatalogEpisodes += 1;

      const dedupeKey = buildBunnyMirrorDedupeKey(entry);
      const row =
        mirrorByIdKey.get(`${entry.mediaType}:${entry.externalId}`) ??
        mirrorByDedupeKey.get(dedupeKey) ??
        null;

      if (row) {
        mirroredTotal += 1;
        if (row.status === "ready") readyCount += 1;
        else if (row.status === "failed") failedCount += 1;
        else processingCount += 1;
        if (row.bunny_thumbnail_synced_at) postersSyncedCount += 1;
        if (row.bunny_metadata_synced_at) metadataSyncedCount += 1;
      }

      return {
        externalId: entry.externalId,
        mediaType: entry.mediaType,
        title: entry.title,
        seriesTitle: entry.seriesTitle,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        vjName: entry.vjName,
        posterUrl: row?.mirrored_poster_url || entry.posterUrl,
        description: row?.description || entry.description,
        genres: row?.genres?.length ? row.genres : entry.genres,
        releaseYear: entry.releaseYear,
        mirror: row
          ? {
              bunnyLibraryId: row.bunny_library_id,
              bunnyVideoId: row.bunny_video_id,
              bunnyCdnHostname: row.bunny_cdn_hostname,
              status: row.status,
              encodeProgress: row.encode_progress,
              durationSeconds: row.duration_seconds,
              availableResolutions: row.available_resolutions,
              mirroredPosterUrl: row.mirrored_poster_url ?? null,
              bunnyThumbnailSyncedAt: row.bunny_thumbnail_synced_at ?? null,
              bunnyMetadataSyncedAt: row.bunny_metadata_synced_at ?? null,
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
        data.filter === "processing" &&
        (!item.mirror ||
          (item.mirror.status !== "queued" &&
            item.mirror.status !== "processing" &&
            item.mirror.status !== "transcoding"))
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
          item.mirror?.bunnyVideoId ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    // Show currently encoding first, then Ready HLS, then waiting queue (movies before episodes)
    const statusPriority = (item: BunnyMirrorDashboardItem): number => {
      if (!item.mirror) return 1;
      if (
        item.mirror.status === "queued" ||
        item.mirror.status === "processing" ||
        item.mirror.status === "transcoding"
      ) {
        return 3;
      }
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
        configured: mirrorCfg.configured,
        libraryId: mirrorCfg.libraryId,
        cdnHostname: mirrorCfg.cdnHostname,
        tokenAuthEnabled: Boolean(mirrorCfg.tokenAuthKey),
        sharesPrimaryLibraryId: Boolean(
          mirrorCfg.libraryId &&
            primaryCfg.defaultLibraryId &&
            mirrorCfg.libraryId === primaryCfg.defaultLibraryId,
        ),
        r2PosterMirrorEnabled: isR2PosterMirrorEnabled(),
      },
      autoStatus: getBunnyMirrorAutoStatus(),
      stats: {
        totalUniqueTitles: merged.length,
        totalCatalogMovies,
        totalCatalogEpisodes,
        duplicatesFiltered,
        mirroredTotal,
        readyCount,
        processingCount,
        failedCount,
        waitingQueueCount: Math.max(0, merged.length - mirroredTotal),
        postersSyncedCount,
        metadataSyncedCount,
      },
      items,
      page: data.page,
      pageSize: data.pageSize,
      totalFiltered,
    };
  });

/** Admin: test live connectivity to the dedicated BUNNY_MIRROR_* Bunny Stream library. */
export const testBunnyMirrorConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BunnyMirrorConnectionStatus> => {
    await assertAdmin(context);
    const { testBunnyMirrorConnection } = await import("./bunny-mirror.server");
    return testBunnyMirrorConnection();
  });
