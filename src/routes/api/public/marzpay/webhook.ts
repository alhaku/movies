import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// MarzPay callback. We never trust the payload's status: we look the payment up by our own
// reference (or provider_uuid) and re-verify it directly with MarzPay before activating anything.
const TxRef = z
  .object({
    reference: z.string().optional(),
    uuid: z.string().optional(),
  })
  .partial();

const Body = z
  .object({
    transaction: TxRef.optional(),
    data: z
      .object({
        transaction: TxRef.optional(),
        reference: z.string().optional(),
        uuid: z.string().optional(),
      })
      .partial()
      .optional(),
    reference: z.string().optional(),
    uuid: z.string().optional(),
  })
  .passthrough();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/api/public/marzpay/webhook")({
  server: {
    handlers: {
      GET: async () => new Response("ok", { status: 200 }),
      HEAD: async () => new Response(null, { status: 200 }),
      POST: async ({ request }) => {
        let parsed: z.infer<typeof Body>;
        try {
          parsed = Body.parse(await request.json());
        } catch {
          return new Response("Bad request", { status: 400 });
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

        const validRef = reference && UUID_RE.test(reference) ? reference : null;
        const validUuid = providerUuid && UUID_RE.test(providerUuid) ? providerUuid : null;
        if (!validRef && !validUuid) return new Response("ok");

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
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

        if (!payment || payment.status !== "pending") return new Response("ok");

        const { settlePayment } = await import("@/lib/payment-settle.server");
        try {
          await settlePayment(payment.id);
        } catch (e) {
          console.error("MarzPay webhook settle failed", e);
          return new Response("retry", { status: 500 });
        }
        return new Response("ok");
      },
    },
  },
});
