import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { sanitizeServerError } from "@/lib/env.server";
import { apiErrorResponse } from "@/lib/http-security.server";
import { verifyMarzPayWebhookSignature } from "@/lib/marzpay.server";
import { logSecurityEvent } from "@/lib/security-log.server";
import { MAX_WEBHOOK_JSON_BYTES } from "@/lib/validation.server";

// MarzPay callback.
// 1. Verifies cryptographic HMAC-SHA256 signature + replay timestamp window (when MARZPAY_WEBHOOK_SECRET is configured).
// 2. Deduplicates webhook event deliveries via idempotency keys (in-memory + DB `payment_webhook_events`).
// 3. Never trusts payload status alone: re-verifies transaction reference, exact amount, currency,
//    and status directly with MarzPay's API before activating any subscription.

const TxRef = z
  .object({
    reference: z.string().max(120).optional(),
    uuid: z.string().max(120).optional(),
    status: z.string().max(60).optional(),
  })
  .partial();

const Body = z
  .object({
    event: z.string().max(80).optional(),
    id: z.string().max(120).optional(),
    transaction: TxRef.optional(),
    data: z
      .object({
        transaction: TxRef.optional(),
        reference: z.string().max(120).optional(),
        uuid: z.string().max(120).optional(),
        status: z.string().max(60).optional(),
      })
      .partial()
      .optional(),
    reference: z.string().max(120).optional(),
    uuid: z.string().max(120).optional(),
    status: z.string().max(60).optional(),
  })
  .passthrough();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Bounded in-memory replay cache (10 min TTL) complementing the durable DB unique constraint
const REPLAY_TTL_MS = 10 * 60_000;
const MAX_REPLAY_KEYS = 5_000;
const seenWebhookEvents = new Map<string, number>();

function checkMemoryReplay(eventKey: string): boolean {
  const now = Date.now();
  const prev = seenWebhookEvents.get(eventKey);
  if (prev && prev > now) return true;
  if (seenWebhookEvents.size >= MAX_REPLAY_KEYS) {
    for (const [k, exp] of seenWebhookEvents.entries()) {
      if (exp <= now) seenWebhookEvents.delete(k);
    }
    if (seenWebhookEvents.size >= MAX_REPLAY_KEYS) {
      const oldest = seenWebhookEvents.keys().next().value;
      if (oldest !== undefined) seenWebhookEvents.delete(oldest);
    }
  }
  seenWebhookEvents.set(eventKey, now + REPLAY_TTL_MS);
  return false;
}

export function _resetWebhookReplayCacheForTests(): void {
  seenWebhookEvents.clear();
}

export const Route = createFileRoute("/api/public/marzpay/webhook")({
  server: {
    handlers: {
      GET: async () => new Response("ok", { status: 200 }),
      HEAD: async () => new Response(null, { status: 200 }),
      POST: async ({ request }) => {
        const contentLength = Number.parseInt(request.headers.get("content-length") ?? "", 10);
        if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_JSON_BYTES) {
          return apiErrorResponse("Webhook payload too large.", 413, "PAYLOAD_TOO_LARGE", request);
        }

        const rawBody = await request.text();
        if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_JSON_BYTES) {
          return apiErrorResponse("Webhook payload too large.", 413, "PAYLOAD_TOO_LARGE", request);
        }

        // 1. Cryptographic signature verification BEFORE parsing untrusted JSON
        const sigCheck = verifyMarzPayWebhookSignature(rawBody, request.headers);
        if (!sigCheck.ok) {
          logSecurityEvent({
            event: "payment.webhook_invalid_signature",
            severity: "high",
            request,
            statusCode: 401,
            reason: sigCheck.reason,
          });
          return apiErrorResponse("Invalid webhook signature.", 401, "UNAUTHORIZED", request);
        }

        let parsed: z.infer<typeof Body>;
        try {
          const json: unknown = JSON.parse(rawBody);
          parsed = Body.parse(json);
        } catch {
          return apiErrorResponse("Malformed webhook payload.", 400, "INVALID_JSON", request);
        }

        const reference =
          parsed.transaction?.reference ??
          parsed.data?.transaction?.reference ??
          parsed.data?.reference ??
          parsed.reference;
        const providerUuid =
          parsed.transaction?.uuid ??
          parsed.data?.transaction?.uuid ??
          parsed.data?.uuid ??
          parsed.uuid;
        const reportedStatus =
          parsed.transaction?.status ??
          parsed.data?.transaction?.status ??
          parsed.data?.status ??
          parsed.status ??
          "";

        const validRef = reference && UUID_RE.test(reference) ? reference : null;
        const validUuid = providerUuid && UUID_RE.test(providerUuid) ? providerUuid : null;
        if (!validRef && !validUuid) {
          return new Response(JSON.stringify({ ok: true, ignored: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        // 2. Idempotency & replay guard (unique event key per delivery)
        const eventKey =
          sigCheck.eventKeyHint ||
          parsed.id ||
          crypto
            .createHash("sha256")
            .update(`marzpay:${validRef ?? ""}:${validUuid ?? ""}:${reportedStatus.toLowerCase()}`)
            .digest("hex");

        if (checkMemoryReplay(eventKey)) {
          logSecurityEvent({
            event: "payment.webhook_replay",
            severity: "warn",
            request,
            statusCode: 200,
            reason: "Duplicate webhook event ignored by replay guard",
            details: { reference: validRef, providerUuid: validUuid },
          });
          return new Response(JSON.stringify({ ok: true, duplicate: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // Durable DB idempotency check (ignores table-missing error if migration pending)
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { error: eventErr } = await (supabaseAdmin as any)
            .from("payment_webhook_events")
            .insert({
              provider: "marzpay",
              event_key: eventKey,
              payment_reference: validRef ?? validUuid ?? "",
            });
          if (eventErr && eventErr.code === "23505") {
            logSecurityEvent({
              event: "payment.webhook_replay",
              severity: "warn",
              request,
              statusCode: 200,
              reason: "Duplicate webhook event rejected by database unique key",
              details: { reference: validRef, providerUuid: validUuid },
            });
            return new Response(JSON.stringify({ ok: true, duplicate: true }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
        } catch {
          // Proceed with atomic payments.status === 'pending' flip if table is not yet migrated
        }

        let payment: { id: string; status: string } | null = null;
        if (validRef) {
          const { data } = await supabaseAdmin
            .from("payments")
            .select("id,status")
            .eq("reference", validRef)
            .maybeSingle();
          payment = data;
        }
        if (!payment && validUuid) {
          const { data } = await supabaseAdmin
            .from("payments")
            .select("id,status")
            .eq("provider_uuid", validUuid)
            .maybeSingle();
          payment = data;
        }

        if (!payment || payment.status !== "pending") {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { settlePayment } = await import("@/lib/payment-settle.server");
        try {
          await settlePayment(payment.id);
        } catch (e) {
          const safeMsg = sanitizeServerError(e);
          logSecurityEvent({
            event: "payment.verification_failed",
            severity: "high",
            request,
            statusCode: 500,
            reason: safeMsg,
            details: { paymentId: payment.id },
          });
          return apiErrorResponse("Temporary settlement error; please retry.", 500, "INTERNAL_ERROR", request);
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
});
