import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// MarzPay callback. We never trust the payload's status: we look the payment up by our own
// reference and re-verify it directly with MarzPay before activating anything.
const Body = z
  .object({
    transaction: z.object({ reference: z.string().optional(), uuid: z.string().optional() }).partial().optional(),
    reference: z.string().optional(),
    uuid: z.string().optional(),
  })
  .passthrough();

export const Route = createFileRoute("/api/public/marzpay/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let parsed: z.infer<typeof Body>;
        try {
          parsed = Body.parse(await request.json());
        } catch {
          return new Response("Bad request", { status: 400 });
        }
        const reference = parsed.transaction?.reference ?? parsed.reference;
        if (!reference || !/^[0-9a-f-]{36}$/i.test(reference)) return new Response("ok");

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: payment } = await supabaseAdmin.from("payments").select("id,status").eq("reference", reference).maybeSingle();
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
