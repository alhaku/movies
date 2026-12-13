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
  | "not_mirrored"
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
  releaseYear: string | number | null;
  hasSourceUrl: boolean;
  mirror: {
    bunnyLibraryId: string;
    bunnyVideoId: string;
    bunnyCdnHostname: string | null;
    status: BunnyMirrorStatus;
    encodeProgress: number;
    durationSeconds: number | null;
    availableResolutions: string | null;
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
  };
  autoStatus: BunnyMirrorAutoStatus;
  stats: {
    totalCatalogMovies: number;
    totalCatalogEpisodes: number;
    mirroredTotal: number;
    readyCount: number;
    processingCount: number;
    failedCount: number;
    notMirroredCount: number;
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

const externalIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid external content ID");

const mediaTypeSchema = z.enum(["movie", "episode"]);

/** Admin: load dedicated Bunny Stream mirror configuration, catalog stats, and paginated titles. */
export const getBunnyMirrorDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        filter: z
          .enum(["all", "movies", "episodes", "not_mirrored", "ready", "processing", "failed"])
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
      { ensureBunnyMirrorAutoScheduler, getBunnyMirrorAutoStatus, listAllBunnyMirrors },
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

    const [catalog, mirrorRows] = await Promise.all([
      getSoftwatchCatalogForMirror(isSafeMunowatchMediaUrl),
      listAllBunnyMirrors(4000),
    ]);

    const mirrorByKey = new Map<string, BunnyMirrorRecord>();
    for (const row of mirrorRows) {
      mirrorByKey.set(`${row.media_type}:${row.external_id}`, row);
    }

    let totalCatalogMovies = 0;
    let totalCatalogEpisodes = 0;
    let readyCount = 0;
    let processingCount = 0;
    let failedCount = 0;
    let mirroredTotal = 0;

    const merged: BunnyMirrorDashboardItem[] = catalog.map((entry) => {
      if (entry.mediaType === "movie") totalCatalogMovies += 1;
      else totalCatalogEpisodes += 1;

      const row = mirrorByKey.get(`${entry.mediaType}:${entry.externalId}`) ?? null;
      if (row) {
        mirroredTotal += 1;
        if (row.status === "ready") readyCount += 1;
        else if (row.status === "failed") failedCount += 1;
        else processingCount += 1;
      }

      return {
        externalId: entry.externalId,
        mediaType: entry.mediaType,
        title: entry.title,
        seriesTitle: entry.seriesTitle,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        vjName: entry.vjName,
        posterUrl: entry.posterUrl,
        releaseYear: entry.releaseYear,
        hasSourceUrl: Boolean(entry.sourceUrl),
        mirror: row
          ? {
              bunnyLibraryId: row.bunny_library_id,
              bunnyVideoId: row.bunny_video_id,
              bunnyCdnHostname: row.bunny_cdn_hostname,
              status: row.status,
              encodeProgress: row.encode_progress,
              durationSeconds: row.duration_seconds,
              availableResolutions: row.available_resolutions,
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
      if (data.filter === "not_mirrored" && item.mirror !== null) return false;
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

    // Prioritize movies first, then mirrored/newest, then alphabetical
    filtered.sort((a, b) => {
      if (a.mediaType !== b.mediaType) return a.mediaType === "movie" ? -1 : 1;
      const aScore = a.mirror ? (a.mirror.status === "ready" ? 2 : 1) : 0;
      const bScore = b.mirror ? (b.mirror.status === "ready" ? 2 : 1) : 0;
      if (aScore !== bScore) return bScore - aScore;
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
      },
      autoStatus: getBunnyMirrorAutoStatus(),
      stats: {
        totalCatalogMovies,
        totalCatalogEpisodes,
        mirroredTotal,
        readyCount,
        processingCount,
        failedCount,
        notMirroredCount: Math.max(0, merged.length - mirroredTotal),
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

/**
 * Admin: transfer 1-10 catalog movies or episodes into the dedicated Bunny Stream library
 * using Bunny's server-to-server `/videos/fetch` API (never routes video bytes through this app).
 */
export const enqueueBunnyMirrorBatchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        items: z
          .array(
            z.object({
              externalId: externalIdSchema,
              mediaType: mediaTypeSchema,
            }),
          )
          .min(1)
          .max(10),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const [
      { enqueueRemoteFetchToBunnyMirror },
      { getSoftwatchCatalogForMirror, resolveSoftwatchBackupPlayUrl },
      { isSafeMunowatchMediaUrl },
    ] = await Promise.all([
      import("./bunny-mirror.server"),
      import("./softwatch-backup.server"),
      import("./munowatch.server"),
    ]);

    const catalog = await getSoftwatchCatalogForMirror(isSafeMunowatchMediaUrl);
    const byKey = new Map(catalog.map((c) => [`${c.mediaType}:${c.externalId}`, c]));

    const results: Array<{
      externalId: string;
      mediaType: BunnyMirrorMediaType;
      ok: boolean;
      bunnyVideoId?: string;
      message: string;
    }> = [];

    for (const target of data.items) {
      const entry = byKey.get(`${target.mediaType}:${target.externalId}`);
      if (!entry) {
        results.push({
          externalId: target.externalId,
          mediaType: target.mediaType,
          ok: false,
          message: "Title was not found in the translated catalog.",
        });
        continue;
      }

      try {
        let sourceUrl = entry.sourceUrl;
        if (!sourceUrl) {
          const resolved = await resolveSoftwatchBackupPlayUrl(
            target.externalId,
            isSafeMunowatchMediaUrl,
          );
          sourceUrl = resolved?.resolvedUrl ?? null;
        }
        if (!sourceUrl) {
          results.push({
            externalId: target.externalId,
            mediaType: target.mediaType,
            ok: false,
            message: "No playable source link available to transfer.",
          });
          continue;
        }

        const saved = await enqueueRemoteFetchToBunnyMirror({
          externalId: entry.externalId,
          mediaType: entry.mediaType,
          title: entry.title,
          seriesTitle: entry.seriesTitle,
          seasonNumber: entry.seasonNumber,
          episodeNumber: entry.episodeNumber,
          vjName: entry.vjName,
          posterUrl: entry.posterUrl,
          sourceUrl,
        });

        results.push({
          externalId: entry.externalId,
          mediaType: entry.mediaType,
          ok: true,
          bunnyVideoId: saved.bunny_video_id,
          message: "Sent to Bunny Stream for HLS transcoding.",
        });
      } catch (err) {
        results.push({
          externalId: target.externalId,
          mediaType: target.mediaType,
          ok: false,
          message: err instanceof Error ? err.message : "Transfer failed.",
        });
      }
    }

    const startedCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - startedCount;
    return { startedCount, failedCount, results };
  });

/** Admin: manually link an existing Bunny Video ID from the dedicated library to a catalog title. */
export const linkManualBunnyMirrorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        externalId: externalIdSchema,
        mediaType: mediaTypeSchema,
        bunnyVideoId: z.string().trim().min(7).max(64),
        bunnyLibraryId: z
          .string()
          .trim()
          .regex(/^\d{1,15}$/, "Library ID must be numeric")
          .optional()
          .or(z.literal("")),
        bunnyCdnHostname: z.string().trim().max(180).optional().or(z.literal("")),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);

    const [
      { linkManualBunnyMirrorRecord },
      { getSoftwatchCatalogForMirror },
      { isSafeMunowatchMediaUrl },
    ] = await Promise.all([
      import("./bunny-mirror.server"),
      import("./softwatch-backup.server"),
      import("./munowatch.server"),
    ]);

    const catalog = await getSoftwatchCatalogForMirror(isSafeMunowatchMediaUrl);
    const entry = catalog.find(
      (c) => c.externalId === data.externalId && c.mediaType === data.mediaType,
    );

    const saved = await linkManualBunnyMirrorRecord({
      externalId: data.externalId,
      mediaType: data.mediaType,
      title: entry?.title ?? `Title #${data.externalId}`,
      seriesTitle: entry?.seriesTitle ?? null,
      seasonNumber: entry?.seasonNumber ?? null,
      episodeNumber: entry?.episodeNumber ?? null,
      vjName: entry?.vjName ?? null,
      posterUrl: entry?.posterUrl ?? null,
      bunnyVideoId: data.bunnyVideoId,
      bunnyLibraryId: data.bunnyLibraryId || null,
      bunnyCdnHostname: data.bunnyCdnHostname || null,
    });

    return {
      ok: true,
      status: saved.status,
      bunnyLibraryId: saved.bunny_library_id,
      bunnyVideoId: saved.bunny_video_id,
    };
  });

/** Admin: refresh Bunny Stream encoding statuses for all in-progress mirrored videos. */
export const syncBunnyMirrorStatusesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(50).default(25),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { syncPendingBunnyMirrorStatuses } = await import("./bunny-mirror.server");
    return syncPendingBunnyMirrorStatuses(data.limit);
  });

/** Admin: unlink a Bunny Stream mirror record (and optionally delete the video from Bunny Stream). */
export const deleteBunnyMirrorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        externalId: externalIdSchema,
        mediaType: mediaTypeSchema,
        deleteFromBunny: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { deleteBunnyMirrorRecord } = await import("./bunny-mirror.server");
    await deleteBunnyMirrorRecord({
      externalId: data.externalId,
      mediaType: data.mediaType,
      deleteFromBunny: data.deleteFromBunny,
    });
    return { ok: true };
  });

/** Admin: trigger an immediate automatic Bunny Stream mirror cycle right now. */
export const runBunnyMirrorAutoTickFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { ensureBunnyMirrorAutoScheduler, runBunnyMirrorAutoTick } = await import(
      "./bunny-mirror.server"
    );
    ensureBunnyMirrorAutoScheduler();
    return runBunnyMirrorAutoTick({ trigger: "manual" });
  });

/** Admin: pause or resume automatic background Bunny Stream uploads. */
export const setBunnyMirrorAutoPausedFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        paused: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { ensureBunnyMirrorAutoScheduler, setBunnyMirrorAutoPaused } = await import(
      "./bunny-mirror.server"
    );
    if (!data.paused) {
      ensureBunnyMirrorAutoScheduler();
    }
    return setBunnyMirrorAutoPaused(data.paused);
  });
