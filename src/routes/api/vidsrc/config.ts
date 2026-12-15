// VidSrc Provider Configuration API Endpoint: GET & POST /api/vidsrc/config
//
// - GET: Returns non-sensitive provider availability (enabled, movieEnabled, tvEnabled, allowedOrigin).
// - POST: Admin-only mutation to update VidSrc settings in Supabase `playback_provider_settings`.
//         Enforces Bearer JWT auth, admin role/MFA checks, CSRF origin check, and audit logging.

import { createFileRoute } from "@tanstack/react-router";
import { logAdminAction, requireAdminAccess } from "@/lib/admin-auth.server";
import { buildStrictCorsHeaders, verifyCsrfOrigin } from "@/lib/http-security.server";
import { resolveMobileBearerUser } from "@/lib/mobile-auth.server";
import {
  getVidSrcConfig,
  toPublicVidSrcConfig,
  updateVidSrcConfig,
} from "@/lib/vidsrc.server";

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

export async function handleVidSrcConfigRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
    });
  }

  if (request.method === "GET") {
    const cfg = await getVidSrcConfig();
    return configJson(
      {
        success: true,
        ...toPublicVidSrcConfig(cfg),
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
    if (
      body["downloadsEnabled"] !== undefined &&
      typeof body["downloadsEnabled"] !== "boolean"
    ) {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "downloadsEnabled must be a boolean." },
        400,
        request,
      );
    }
    if (
      body["urlFormat"] !== undefined &&
      body["urlFormat"] !== "path" &&
      body["urlFormat"] !== "query"
    ) {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "urlFormat must be 'path' or 'query'." },
        400,
        request,
      );
    }
    if (
      body["baseUrl"] !== undefined &&
      body["baseUrl"] !== null &&
      typeof body["baseUrl"] !== "string"
    ) {
      return configJson(
        { success: false, code: "VALIDATION_ERROR", error: "baseUrl must be a string or null." },
        400,
        request,
      );
    }

    let updated;
    try {
      updated = await updateVidSrcConfig({
        enabled: body["enabled"] as boolean | undefined,
        movieEnabled: body["movieEnabled"] as boolean | undefined,
        tvEnabled: body["tvEnabled"] as boolean | undefined,
        downloadsEnabled: body["downloadsEnabled"] as boolean | undefined,
        urlFormat: body["urlFormat"] as "path" | "query" | undefined,
        baseUrl: body["baseUrl"] as string | null | undefined,
        updatedBy: admin.userId,
      });
    } catch (err) {
      return configJson(
        {
          success: false,
          code: "INVALID_DOMAIN",
          error: err instanceof Error ? err.message : "Invalid custom domain.",
        },
        400,
        request,
      );
    }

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

export const Route = createFileRoute("/api/vidsrc/config")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleVidSrcConfigRequest(request),
      GET: async ({ request }) => handleVidSrcConfigRequest(request),
      POST: async ({ request }) => handleVidSrcConfigRequest(request),
    },
  },
});
