// Settles a payment using MarzPay's own record as the source of truth, then activates the subscription once.
import { marzGetCollection } from "./marzpay.server";
import { computeSubscriptionPeriod, mapMarzPayStatus } from "./subscription-rules";

export async function settlePayment(paymentId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: payment, error } = await supabaseAdmin
    .from("payments")
    .select("*, subscription_plans(duration_days, name, code)")
    .eq("id", paymentId)
    .single();
  if (error || !payment) throw new Error("Payment not found");
  if (payment.status !== "pending" || !payment.provider_uuid) return payment.status;

  const remote = await marzGetCollection(payment.provider_uuid);
  const status = mapMarzPayStatus(remote.status);
  if (status === "pending") return "pending";

  if (status === "successful" && Number.isFinite(remote.amount) && remote.amount < payment.amount_ugx) {
    await supabaseAdmin.from("payments").update({ status: "failed", failure_reason: "Amount mismatch", raw: remote.raw, updated_at: new Date().toISOString() }).eq("id", payment.id).eq("status", "pending");
    return "failed";
  }

  // Only the request that flips pending -> final continues (idempotent under concurrent webhooks/polls).
  const { data: flipped } = await supabaseAdmin
    .from("payments")
    .update({
      status,
      provider_reference: remote.providerReference ?? payment.provider_reference,
      failure_reason: status === "failed" ? `MarzPay status: ${remote.status}` : null,
      raw: remote.raw,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id)
    .eq("status", "pending")
    .select("id");
  if (!flipped?.length || status !== "successful") return status;

  const { data: existingSubs } = await supabaseAdmin
    .from("subscriptions")
    .select("expires_at, payment_id")
    .eq("user_id", payment.user_id)
    .order("expires_at", { ascending: false })
    .limit(10);
  // Only stack onto prior paid subscriptions so promotional access never delays or alters paid subscription dates
  const latestPaid = (existingSubs ?? []).find((s) => Boolean(s.payment_id)) ?? null;
  const planRow = payment.subscription_plans as { duration_days: number; name: string; code?: string } | null;
  const days = planRow?.duration_days ?? 30;
  const { startsAt, expiresAt } = computeSubscriptionPeriod(
    latestPaid ? new Date(latestPaid.expires_at) : null,
    new Date(),
    days,
  );
  const { data: insertedSub, error: subError } = await supabaseAdmin
    .from("subscriptions")
    .insert({
      user_id: payment.user_id,
      plan_id: payment.plan_id,
      payment_id: payment.id,
      plan_name: planRow?.name ?? "",
      price_ugx: payment.amount_ugx,
      duration_days: days,
      starts_at: startsAt.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .select("id")
    .maybeSingle();
  if (subError && subError.code !== "23505") {
    console.error("[MarzPay] Failed to activate subscription after confirmed payment", {
      paymentId: payment.id,
      code: subError.code ?? null,
    });
    throw new Error("Payment confirmed but subscription activation failed; retrying.");
  }

  // If a subscription_discount promo code was applied to this payment, mark it as used now that payment succeeded.
  const rawMeta = payment.raw as Record<string, unknown> | null;
  const appliedPromoRedemptionId =
    rawMeta && typeof rawMeta["appliedPromoRedemptionId"] === "string"
      ? rawMeta["appliedPromoRedemptionId"]
      : null;
  if (appliedPromoRedemptionId) {
    try {
      const { markDiscountPromoAppliedServer } = await import("./promo.server");
      await markDiscountPromoAppliedServer(appliedPromoRedemptionId);
    } catch {
      // Non-fatal
    }
  }

  // Issue referral reward ONLY after MarzPay confirms payment and subscription is activated.
  if (insertedSub?.id) {
    try {
      const { processReferralRewardForSubscription } = await import("./referrals.server");
      await processReferralRewardForSubscription({
        referredUserId: payment.user_id,
        subscriptionId: insertedSub.id,
        paymentId: payment.id,
        planId: payment.plan_id,
        planCode: planRow?.code ?? null,
        paymentStatus: "successful",
      });
    } catch (refErr) {
      console.error("[Referrals] Non-fatal referral reward processing error after settlement", {
        paymentId: payment.id,
        message: refErr instanceof Error ? refErr.message : String(refErr),
      });
    }
  }

  return "successful";
}
