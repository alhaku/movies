import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { runBunnyMirrorAutoTick } from "@/lib/bunny-mirror.server";
import { getServerEnv } from "@/lib/env.server";
import { logSecurityEvent } from "@/lib/security-log.server";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyCronAuthorization(
  request: Request,
): { ok: true } | { ok: false; status: number; error: string } {
  const activeSecrets = [
    getServerEnv("CRON_SECRET"),
    getServerEnv("CRON_SECRET_PREVIOUS"),
  ].filter((s): s is string => Boolean(s && s.trim().length > 0));

  if (activeSecrets.length === 0) {
    return { ok: false, status: 503, error: "CRON_SECRET is not configured on the server." };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() ?? "";
  const headerSecret = request.headers.get("x-cron-secret")?.trim() ?? "";
  const candidate = bearer || headerSecret;

  if (!candidate) {
    return { ok: false, status: 401, error: "Missing cron authorization token." };
  }

  const matched = activeSecrets.some((secret) => timingSafeEquals(candidate, secret));
  if (!matched) {
    return { ok: false, status: 401, error: "Invalid cron authorization token." };
  }

  return { ok: true };
}

async function handleBunnyMirrorCron(request: Request): Promise<Response> {
  const auth = verifyCronAuthorization(request);
  if (!auth.ok) {
    logSecurityEvent({
      event: "auth.unauthorized",
      severity: "warn",
      request,
      statusCode: auth.status,
      reason: "bunny_mirror_cron_unauthorized",
    });
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  try {
    const url = new URL(request.url);
    const rawMaxBatch = Number(url.searchParams.get("batch"));
    const maxBatch =
      Number.isFinite(rawMaxBatch) && rawMaxBatch >= 1
        ? Math.min(10, Math.floor(rawMaxBatch))
        : undefined;

    const result = await runBunnyMirrorAutoTick({
      trigger: "cron",
      ...(maxBatch !== undefined ? { maxBatch } : {}),
    });

    return jsonResponse({ ok: result.ok, result }, result.ok ? 200 : 503);
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Automatic Bunny mirror tick failed.",
      },
      500,
    );
  }
}

export const Route = createFileRoute("/api/cron/bunny-mirror")({
  server: {
    handlers: {
      POST: async ({ request }) => handleBunnyMirrorCron(request),
      GET: async ({ request }) => handleBunnyMirrorCron(request),
    },
  },
});
