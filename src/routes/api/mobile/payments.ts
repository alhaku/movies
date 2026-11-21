import { createFileRoute } from "@tanstack/react-router";
import { getPublicSiteOrigin } from "@/lib/env.server";
import { normaliseUgPhone } from "@/lib/subscription-rules";
import {
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";

type PaymentActionBody = {
  action?: "initiate" | "status" | "cancel";
  planCode?: string;
  phone?: string;
  paymentId?: string;
};

export const Route = createFileRoute("/api/mobile/payments")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      POST: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }

        let body: PaymentActionBody = {};
        try {
          body = (await request.json()) as PaymentActionBody;
        } catch {
          return mobileJson({ error: "Invalid JSON body" }, 400, request);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        if (body.action === "initiate") {
          const phone = normaliseUgPhone(body.phone ?? "");
          if (!phone) {
            return mobileJson(
              { error: "Enter a valid MTN or Airtel Uganda number, e.g. 0772 123456" },
              400,
              request,
            );
          }

          const { MarzPayError, marzCollect, marzpayConfigured } = await import("@/lib/marzpay.server");
          if (!marzpayConfigured()) {
            return mobileJson(
              { error: "Mobile money payments are not configured on the server yet." },
              503,
              request,
            );
          }

          const { data: plan } = await supabaseAdmin
            .from("subscription_plans")
            .select("*")
            .eq("code", (body.planCode ?? "").trim())
            .eq("active", true)
            .maybeSingle();
          if (!plan) {
            return mobileJson({ error: "Selected subscription plan was not found" }, 404, request);
          }

          const reference = crypto.randomUUID();
          const { data: payment, error } = await supabaseAdmin
            .from("payments")
            .insert({
              user_id: authUser.userId,
              plan_id: plan.id,
              amount_ugx: plan.price_ugx,
              phone,
              reference,
              status: "pending",
            })
            .select("*")
            .single();

          if (error || !payment) {
            return mobileJson({ error: "Could not start payment" }, 500, request);
          }

          const origin = getPublicSiteOrigin(request);

          try {
            const res = await marzCollect({
              amount: plan.price_ugx,
              phone,
              reference: payment.reference || reference,
              description: `MovieStream ${plan.name} plan`,
              callbackUrl: `${origin}/api/public/marzpay/webhook`,
            });
            await supabaseAdmin
              .from("payments")
              .update({
                provider_uuid: res.uuid ?? null,
                provider_reference: res.providerReference ?? null,
                raw: res.raw,
              })
              .eq("id", payment.id);
          } catch (e) {
            const msg = e instanceof Error ? e.message : "Payment request failed";
            const raw = e instanceof MarzPayError ? e.raw : null;
            await supabaseAdmin
              .from("payments")
              .update({ status: "failed", failure_reason: msg, raw })
              .eq("id", payment.id);
            return mobileJson({ error: msg }, 400, request);
          }

          return mobileJson(
            {
              paymentId: payment.id,
              reference: payment.reference,
              amountUgx: plan.price_ugx,
              planName: plan.name,
              status: "pending",
            },
            200,
            request,
          );
        }

        if (body.action === "status") {
          if (!body.paymentId) {
            return mobileJson({ error: "paymentId is required" }, 400, request);
          }
          const { data: p } = await supabaseAdmin
            .from("payments")
            .select("id, user_id, status, failure_reason")
            .eq("id", body.paymentId)
            .eq("user_id", authUser.userId)
            .maybeSingle();
          if (!p) {
            return mobileJson({ error: "Payment not found" }, 404, request);
          }
          if (p.status !== "pending") {
            return mobileJson({ status: p.status, reason: p.failure_reason }, 200, request);
          }

          const { settlePayment } = await import("@/lib/payment-settle.server");
          try {
            const status = await settlePayment(p.id);
            return mobileJson({ status, reason: null }, 200, request);
          } catch {
            return mobileJson({ status: "pending", reason: null }, 200, request);
          }
        }

        if (body.action === "cancel") {
          const { error } = await supabaseAdmin
            .from("subscriptions")
            .update({ cancelled_at: new Date().toISOString() })
            .eq("user_id", authUser.userId)
            .gt("expires_at", new Date().toISOString())
            .is("cancelled_at", null);
          if (error) {
            return mobileJson(
              { error: "Couldn't cancel subscription. Please try again." },
              500,
              request,
            );
          }
          return mobileJson({ ok: true }, 200, request);
        }

        return mobileJson({ error: "Unsupported payments action" }, 400, request);
      },
    },
  },
});
