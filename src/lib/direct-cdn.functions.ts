// Admin server functions for Direct CDN Streaming management (/admin/streaming).
// SECURITY: Every handler enforces requireSupabaseAuth + requireAdminAccess (RBAC + AAL2 MFA)
// and records privileged actions to admin_audit_logs.

import fs from "node:fs";
import path from "node:path";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const dashboardFilterSchema = z
  .object({
    filter: z
      .enum(["all", "valid", "missing", "preview_only", "invalid", "duplicate", "mismatch", "matched"])
      .optional(),
    domain: z.string().trim().max(160).optional(),
    search: z.string().trim().max(160).optional(),
    page: z.number().int().min(1).max(10_000).optional(),
    pageSize: z.number().int().min(10).max(100).optional(),
  })
  .strict();

const importFileSchema = z
  .object({
    useSuppliedFile: z.boolean().optional(),
    filename: z.string().trim().min(1).max(160).optional(),
    content: z.string().max(15_000_000).optional(),
    dryRun: z.boolean().optional(),
    forceOverwrite: z.boolean().optional(),
  })
  .strict();

const verifyUrlSchema = z
  .object({
    url: z.string().trim().min(1).max(1500),
    externalMovieId: z.string().trim().max(64).optional().nullable(),
  })
  .strict();

const batchVerifySchema = z
  .object({
    items: z
      .array(
        z.object({
          url: z.string().trim().min(1).max(1500),
          externalMovieId: z.string().trim().max(64).optional().nullable(),
        }),
      )
      .min(1)
      .max(20),
  })
  .strict();

const manualCorrectionSchema = z
  .object({
    movieId: z.string().uuid().optional().nullable(),
    externalMovieId: z.string().trim().max(64).optional().nullable(),
    newUrl: z.string().trim().min(1).max(1500),
    verifyFirst: z.boolean().optional(),
  })
  .strict();

const resolveFailureSchema = z
  .object({
    failureId: z.string().uuid(),
  })
  .strict();

export const getStreamingDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => dashboardFilterSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { getStreamingDashboardDataServer } = await import("./direct-cdn.server");
    return getStreamingDashboardDataServer(data);
  });

export const importMoviesLinksFileFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => importFileSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const {
      SUPPLIED_MOVIESLINKS_FILENAME,
      SUPPLIED_MOVIESLINKS_RELATIVE_PATH,
      importMoviesLinksDatabase,
    } = await import("./direct-cdn.server");

    let rawText = data.content ?? "";
    let filename = data.filename ?? "uploaded_movieslinks.txt";

    if (data.useSuppliedFile) {
      const fullPath = path.resolve(process.cwd(), SUPPLIED_MOVIESLINKS_RELATIVE_PATH);
      if (!fs.existsSync(fullPath)) {
        throw new Error("Supplied movieslinks.txt database file was not found on the server.");
      }
      rawText = fs.readFileSync(fullPath, "utf8");
      filename = SUPPLIED_MOVIESLINKS_FILENAME;
    }

    if (!rawText.trim()) {
      throw new Error("No movie link content provided for import.");
    }

    const summary = await importMoviesLinksDatabase({
      rawText,
      filename,
      triggeredBy: admin.userId,
      triggeredByEmail: admin.email,
      dryRun: Boolean(data.dryRun),
      forceOverwrite: Boolean(data.forceOverwrite),
    });

    await logAdminAction({
      actor: admin,
      action: data.dryRun ? "streaming.import_dry_run" : "streaming.import_links",
      targetType: "streaming_import_run",
      targetId: summary.id,
      metadata: {
        filename: summary.filename,
        parsedRecords: summary.parsedRecords,
        matchedCount: summary.matchedCount,
        updatedCount: summary.updatedCount,
        skippedVerifiedCount: summary.skippedVerifiedCount,
        missingUrlCount: summary.missingUrlCount,
        invalidUrlCount: summary.invalidUrlCount,
        titleMismatchCount: summary.titleMismatchCount,
      },
    });

    return summary;
  });

export const verifyStreamingUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => verifyUrlSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { recordVerificationOutcomeInCache, verifyStreamUrlServer } = await import(
      "./direct-cdn.server"
    );

    const result = await verifyStreamUrlServer(data.url);
    if (data.externalMovieId) {
      recordVerificationOutcomeInCache(data.externalMovieId, result);
    }
    return result;
  });

export const batchVerifyStreamingUrlsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => batchVerifySchema.parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { recordVerificationOutcomeInCache, verifyStreamUrlServer } = await import(
      "./direct-cdn.server"
    );

    const results = await Promise.all(
      data.items.map(async (item) => {
        const res = await verifyStreamUrlServer(item.url);
        if (item.externalMovieId) {
          recordVerificationOutcomeInCache(item.externalMovieId, res);
        }
        return { externalMovieId: item.externalMovieId ?? null, ...res };
      }),
    );

    return {
      ok: true,
      checked: results.length,
      valid: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  });

export const correctMoviePlaybackUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => manualCorrectionSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { correctMoviePlaybackUrlServer } = await import("./direct-cdn.server");

    const res = await correctMoviePlaybackUrlServer({
      movieId: data.movieId ?? null,
      externalMovieId: data.externalMovieId ?? null,
      newUrl: data.newUrl,
      verifyFirst: data.verifyFirst ?? true,
    });

    if (res.ok) {
      await logAdminAction({
        actor: admin,
        action: "streaming.manual_url_correction",
        targetType: "movie",
        targetId: data.movieId ?? data.externalMovieId ?? "unknown",
        metadata: {
          externalMovieId: data.externalMovieId ?? null,
          cdnDomain: res.cdnDomain ?? null,
          verifiedLive: Boolean(data.verifyFirst),
        },
      });
    }

    return res;
  });

export const resolvePlaybackFailureFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => resolveFailureSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { markPlaybackFailureResolvedServer } = await import("./direct-cdn.server");

    await markPlaybackFailureResolvedServer(data.failureId);
    await logAdminAction({
      actor: admin,
      action: "streaming.resolve_failure_report",
      targetType: "playback_failure_report",
      targetId: data.failureId,
    });

    return { ok: true };
  });
