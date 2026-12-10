import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { getServerEnv, sanitizeServerError } from "@/lib/env.server";
import { reconcilePayments } from "@/lib/payment-settle.server";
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

async function handleReconcileCron(request: Request): Promise<Response> {
  const auth = verifyCronAuthorization(request);
  if (!auth.ok) {
    logSecurityEvent({
      event: "auth.unauthorized",
      severity: "warn",
      request,
      statusCode: auth.status,
      reason: "payments_reconcile_cron_unauthorized",
    });
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  try {
    const url = new URL(request.url);
    const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "40", 10);
    const rawDays = Number.parseInt(url.searchParams.get("days") ?? "30", 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, rawLimit), 100) : 40;
    const lookbackDays = Number.isFinite(rawDays) ? Math.min(Math.max(1, rawDays), 180) : 30;

    const result = await reconcilePayments({ limit, lookbackDays });
    return jsonResponse({ ok: true, result }, 200);
  } catch (err) {
    return jsonResponse(
      { ok: false, error: sanitizeServerError(err, "Payment reconciliation failed.") },
      500,
    );
  }
}

export const Route = createFileRoute("/api/cron/reconcile-payments")({
  server: {
    handlers: {
      POST: async ({ request }) => handleReconcileCron(request),
      GET: async ({ request }) => handleReconcileCron(request),
    },
  },
});
