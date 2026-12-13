// RiveStream Provider Configuration API Endpoint: GET & POST /api/rivestream/config
//
// - GET: Returns non-sensitive provider availability (enabled, defaultMode, movieEnabled, tvEnabled,
//        allowedOrigin) so the playback UI can display only enabled providers.
//        Never exposes admin metadata or secrets to regular users.
// - POST: Admin-only mutation to update RiveStream settings in Supabase `playback_provider_settings`.
//         Enforces Bearer JWT auth, admin role/MFA checks, CSRF origin check, and audit logging.

import { createFileRoute } from "@tanstack/react-router";
import { logAdminAction, requireAdminAccess } from "@/lib/admin-auth.server";
import { buildStrictCorsHeaders, verifyCsrfOrigin } from "@/lib/http-security.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";
import {
  getRiveStreamConfig,
  normalizeRiveStreamMode,
  toPublicRiveStreamConfig,
  updateRiveStreamConfig,
} from "@/lib/rivestream.server";

function configJson(body: unknown, status: number, request: Request, cachePublic = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cachePublic
        ? "public, max-age=15, stale-while-revalidate=30"
        : "private, no-store, no-cache, must-revalidate",
      ...buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    },
  });
}

export async function handleRiveStreamConfigRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    });
  }

  if (request.method === "GET") {
    const cfg = await getRiveStreamConfig();
    return configJson(
      {
        success: true,
        ...toPublicRiveStreamConfig(cfg),
      },
      200,
      request,
      true,
    );
  }

  if (request.method === "POST") {
    const csrf = verifyCsrfOrigin(request);
    if (!csrf.ok) {
      return configJson(
        { success: false, code: "FORBIDDEN", error: csrf.reason },
        403,
        request,
      );
    }

    const authUser = await resolveMobileBearerUser(request);
    if (!authUser) {
      return configJson(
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
      return configJson(
        { success: false, code: "FORBIDDEN", error: "Administrator access required." },
        403,
        request,
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = (await request.json()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return configJson(
          { success: false, code: "VALIDATION_ERROR", error: "Body must be a JSON object." },
          400,
          request,
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "Invalid JSON body." },
        400,
        request,
      );
    }

    const defaultMode =
      body["defaultMode"] !== undefined
        ? normalizeRiveStreamMode(body["defaultMode"])
        : undefined;
    if (body["defaultMode"] !== undefined && !defaultMode) {
      return configJson(
        {
          success: false,
          code: "INVALID_MODE",
          error: "defaultMode must be 'standard', 'aggregator', or 'torrent'.",
        },
        400,
        request,
      );
    }

    if (body["enabled"] !== undefined && typeof body["enabled"] !== "boolean") {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "enabled must be a boolean." },
        400,
        request,
      );
    }
    if (body["movieEnabled"] !== undefined && typeof body["movieEnabled"] !== "boolean") {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "movieEnabled must be a boolean." },
        400,
        request,
      );
    }
    if (body["tvEnabled"] !== undefined && typeof body["tvEnabled"] !== "boolean") {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "tvEnabled must be a boolean." },
        400,
        request,
      );
    }
    if (body["downloadsEnabled"] !== undefined && typeof body["downloadsEnabled"] !== "boolean") {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "downloadsEnabled must be a boolean." },
        400,
        request,
      );
    }

    const updated = await updateRiveStreamConfig({
      enabled: body["enabled"] as boolean | undefined,
      defaultMode: defaultMode ?? undefined,
      movieEnabled: body["movieEnabled"] as boolean | undefined,
      tvEnabled: body["tvEnabled"] as boolean | undefined,
      downloadsEnabled: body["downloadsEnabled"] as boolean | undefined,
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

    return configJson(
      {
        success: true,
        config: updated,
      },
      200,
      request,
    );
  }

  return configJson(
    { success: false, code: "METHOD_NOT_ALLOWED", error: "Method not allowed." },
    405,
    request,
  );
}

export const Route = createFileRoute("/api/rivestream/config")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleRiveStreamConfigRequest(request),
      GET: async ({ request }) => handleRiveStreamConfigRequest(request),
      POST: async ({ request }) => handleRiveStreamConfigRequest(request),
    },
  },
});
