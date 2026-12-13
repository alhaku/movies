// Admin-only Backblaze B2 RiveStream Storage Sync API: GET & POST /api/rivestream/backblaze
//
// - GET: Returns non-sensitive Backblaze B2 configuration status & live connection diagnostics.
// - POST: Runs connection test (`action: "test"`) or syncs RiveStream movies & TV shows with full
//         metadata + posters + backdrops into the configured Backblaze B2 bucket (`action: "sync"`).
//
// SECURITY:
// - Strictly admin-only (Bearer JWT + `requireAdminAccess` + CSRF origin check on POST).
// - Never accepts or returns Backblaze credentials (keys live exclusively in server `process.env`).

import { createFileRoute } from "@tanstack/react-router";
import { logAdminAction, requireAdminAccess } from "@/lib/admin-auth.server";
import {
  getBackblazeB2ConfigStatus,
  testBackblazeB2Connection,
} from "@/lib/backblaze-b2.server";
import { sanitizeServerError } from "@/lib/env.server";
import { buildStrictCorsHeaders, verifyCsrfOrigin } from "@/lib/http-security.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";
import { syncRiveStreamCatalogToBackblaze } from "@/lib/rivestream-backblaze.server";

function b2Json(body: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      ...buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    },
  });
}

export async function handleRiveStreamBackblazeRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    });
  }

  if (request.method === "POST") {
    const csrf = verifyCsrfOrigin(request);
    if (!csrf.ok) {
      return b2Json({ success: false, code: "FORBIDDEN", error: csrf.reason }, 403, request);
    }
  }

  const authUser = await resolveMobileBearerUser(request);
  if (!authUser) {
    return b2Json(
      { success: false, code: "UNAUTHORIZED", error: "Authentication required." },
      401,
      request,
    );
  }

  let admin;
  try {
    admin = await requireAdminAccess({
      userId: authUser.userId,
      claims: { email: authUser.email ?? undefined },
    });
  } catch {
    return b2Json(
      { success: false, code: "FORBIDDEN", error: "Administrator access required." },
      403,
      request,
    );
  }

  if (request.method === "GET") {
    const status = getBackblazeB2ConfigStatus();
    return b2Json({ success: true, status }, 200, request);
  }

  if (request.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed !== null && (typeof parsed !== "object" || Array.isArray(parsed))) {
        return b2Json(
          { success: false, code: "VALIDATION_ERROR", error: "Body must be a JSON object." },
          400,
          request,
        );
      }
      body = (parsed as Record<string, unknown>) ?? {};
    } catch {
      return b2Json(
        { success: false, code: "VALIDATION_ERROR", error: "Invalid JSON body." },
        400,
        request,
      );
    }

    const action = typeof body["action"] === "string" ? body["action"].trim().toLowerCase() : "test";

    if (action === "test") {
      const result = await testBackblazeB2Connection();
      return b2Json({ success: result.ok, result }, result.ok ? 200 : 503, request);
    }

    if (action === "sync") {
      const maxItemsRaw = body["maxItems"];
      const offsetRaw = body["offset"];
      const maxItems =
        typeof maxItemsRaw === "number" && Number.isInteger(maxItemsRaw)
          ? Math.max(1, Math.min(80, maxItemsRaw))
          : 25;
      const offset =
        typeof offsetRaw === "number" && Number.isInteger(offsetRaw)
          ? Math.max(0, Math.min(50_000, offsetRaw))
          : 0;
      const includeMovies = body["includeMovies"] !== false;
      const includeSeries = body["includeSeries"] !== false;
      const uploadImages = body["uploadImages"] !== false;
      const syncToDatabase = body["syncToDatabase"] !== false;

      try {
        const summary = await syncRiveStreamCatalogToBackblaze({
          includeMovies,
          includeSeries,
          maxItems,
          offset,
          uploadImages,
          syncToDatabase,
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

        return b2Json({ success: true, summary }, 200, request);
      } catch (err) {
        return b2Json(
          {
            success: false,
            code: "SYNC_FAILED",
            error: sanitizeServerError(err, "Backblaze B2 sync failed."),
          },
          500,
          request,
        );
      }
    }

    return b2Json(
      {
        success: false,
        code: "VALIDATION_ERROR",
        error: "Invalid action. Expected 'test' or 'sync'.",
      },
      400,
      request,
    );
  }

  return b2Json(
    { success: false, code: "METHOD_NOT_ALLOWED", error: "Method not allowed." },
    405,
    request,
  );
}

export const Route = createFileRoute("/api/rivestream/backblaze")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleRiveStreamBackblazeRequest(request),
      GET: async ({ request }) => handleRiveStreamBackblazeRequest(request),
      POST: async ({ request }) => handleRiveStreamBackblazeRequest(request),
    },
  },
});
