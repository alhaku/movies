// Settles a payment using MarzPay's own record as the source of truth, then activates the subscription once.
import { marzGetCollection } from "./marzpay.server";
import { computeSubscriptionPeriod, mapMarzPayStatus } from "./subscription-rules";

export async function settlePayment(paymentId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: payment, error } = await supabaseAdmin
    .from("payments")
    .select("*, subscription_plans(duration_days, name)")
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

  const { data: latest } = await supabaseAdmin
    .from("subscriptions")
    .select("expires_at")
    .eq("user_id", payment.user_id)
    .order("expires_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const planRow = payment.subscription_plans as { duration_days: number; name: string } | null;
  const days = planRow?.duration_days ?? 30;
  const { startsAt, expiresAt } = computeSubscriptionPeriod(latest ? new Date(latest.expires_at) : null, new Date(), days);
  const { error: subError } = await supabaseAdmin.from("subscriptions").insert({
    user_id: payment.user_id,
    plan_id: payment.plan_id,
    payment_id: payment.id,
    plan_name: planRow?.name ?? "",
    price_ugx: payment.amount_ugx,
    duration_days: days,
    starts_at: startsAt.toISOString(),
    expires_at: expiresAt.toISOString(),
  });
  if (subError && subError.code !== "23505") {
    console.error("[MarzPay] Failed to activate subscription after confirmed payment", {
      paymentId: payment.id,
      code: subError.code ?? null,
    });
    throw new Error("Payment confirmed but subscription activation failed; retrying.");
  }
  return "successful";
}
