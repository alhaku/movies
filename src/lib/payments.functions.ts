import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normaliseUgPhone } from "./subscription-rules";

export const initiatePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ planCode: z.string().trim().min(1).max(40), phone: z.string().trim().min(9).max(25) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const phone = normaliseUgPhone(data.phone);
    if (!phone) throw new Error("Enter a valid MTN or Airtel Uganda number, e.g. 0772 123456");
    const { MarzPayError, marzCollect, marzpayConfigured } = await import("./marzpay.server");
    if (!marzpayConfigured()) throw new Error("Payments are not configured yet. Please contact support.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: plan } = await supabaseAdmin.from("subscription_plans").select("*").eq("code", data.planCode).eq("active", true).maybeSingle();
    if (!plan) throw new Error("Plan not found");

    const reference = crypto.randomUUID();
    const { data: payment, error } = await supabaseAdmin
      .from("payments")
      .insert({ user_id: context.userId, plan_id: plan.id, amount_ugx: plan.price_ugx, phone, reference, status: "pending" })
      .select("*")
      .single();
    if (error || !payment) throw new Error("Could not start payment");

    const { getPublicSiteOrigin } = await import("./env.server");
    const origin = getPublicSiteOrigin(getRequest());
    try {
      const res = await marzCollect({
        amount: plan.price_ugx,
        phone,
        reference: payment.reference || reference,
        description: `MovieStream ${plan.name} plan`,
        callbackUrl: `${origin}/api/public/marzpay/webhook`,
      });
      await supabaseAdmin.from("payments").update({ provider_uuid: res.uuid ?? null, provider_reference: res.providerReference ?? null, raw: res.raw }).eq("id", payment.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Payment request failed";
      const raw = e instanceof MarzPayError ? e.raw : null;
      await supabaseAdmin
        .from("payments")
        .update({ status: "failed", failure_reason: msg, raw })
        .eq("id", payment.id);
      throw new Error(msg);
    }
    return { paymentId: payment.id };
  });

export const checkPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ paymentId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    // RLS: user can only see their own payment
    const { data: p } = await context.supabase.from("payments").select("id,status,failure_reason").eq("id", data.paymentId).maybeSingle();
    if (!p) throw new Error("Payment not found");
    if (p.status !== "pending") return { status: p.status, reason: p.failure_reason };
    const { settlePayment } = await import("./payment-settle.server");
    try {
      const status = await settlePayment(p.id);
      return { status, reason: null as string | null };
    } catch {
      return { status: "pending", reason: null as string | null };
    }
  });
