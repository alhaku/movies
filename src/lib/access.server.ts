// Server-only subscription verification & free-preview tracking.
// Cancelled subscriptions keep access until expires_at.
import { FREE_PREVIEW_SECONDS, nextPreviewUsage } from "./subscription-rules";

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

/**
 * Account-wide cumulative free-preview key stored in `public.free_previews`.
 * Using a single key per account prevents non-subscribers from resetting their
 * 2-minute (120s) allowance by switching movies, episodes, or reloading.
 */
export const GLOBAL_FREE_PREVIEW_KEY = "global:free_preview";

export type PreviewBeatAction = "start" | "tick" | "pause";

export type SubscriptionVerification = {
  hasUnlimitedAccess: boolean;
  reason: "admin" | "active" | "expired" | "unconfirmed-payment" | "none";
  subscriptionId: string | null;
  planName: string | null;
  expiresAt: string | null;
  paymentConfirmed: boolean;
};

type SubscriptionRow = {
  id: string;
  plan_id: string;
  plan_name: string;
  payment_id: string | null;
  starts_at: string;
  expires_at: string;
  cancelled_at: string | null;
};

/**
 * Authoritative server-side subscription verification.
 *
 * A subscription grants unlimited viewing ONLY when:
 * - The user is an admin, OR
 * - There is a subscription row in `public.subscriptions` whose start date has passed
 *   (`starts_at <= now`) and whose expiry date is in the future (`expires_at > now`), AND
 * - If the subscription is linked to a payment (`payment_id != null`), that payment's
 *   status in `public.payments` is confirmed `"successful"`.
 *
 * Cancelled subscriptions (`cancelled_at != null`) remain valid until their original `expires_at`.
 */
export async function verifyActiveSubscription(
  admin: Admin,
  userId: string,
  now = new Date(),
): Promise<SubscriptionVerification> {
  const [{ data: isAdmin }, { data: subs }] = await Promise.all([
    admin.rpc("has_role", { _user_id: userId, _role: "admin" }),
    admin
      .from("subscriptions")
      .select("id, plan_id, plan_name, payment_id, starts_at, expires_at, cancelled_at")
      .eq("user_id", userId)
      .order("expires_at", { ascending: false })
      .limit(20),
  ]);

  if (isAdmin) {
    return {
      hasUnlimitedAccess: true,
      reason: "admin",
      subscriptionId: null,
      planName: null,
      expiresAt: null,
      paymentConfirmed: true,
    };
  }

  const rows = (subs ?? []) as SubscriptionRow[];
  if (rows.length === 0) {
    return {
      hasUnlimitedAccess: false,
      reason: "none",
      subscriptionId: null,
      planName: null,
      expiresAt: null,
      paymentConfirmed: false,
    };
  }

  const nowMs = now.getTime();
  const inWindow = rows.filter((row) => {
    const expiresMs = new Date(row.expires_at).getTime();
    const startsMs = row.starts_at ? new Date(row.starts_at).getTime() : 0;
    return Number.isFinite(expiresMs) && expiresMs > nowMs && (!Number.isFinite(startsMs) || startsMs <= nowMs);
  });

  if (inWindow.length === 0) {
    const latest = rows[0]!;
    return {
      hasUnlimitedAccess: false,
      reason: "expired",
      subscriptionId: latest.id,
      planName: latest.plan_name,
      expiresAt: latest.expires_at,
      paymentConfirmed: false,
    };
  }

  // Verify linked payments on the server so unconfirmed/pending/failed payments never grant access.
  const paymentChecks = await Promise.all(
    inWindow.map(async (sub) => {
      if (!sub.payment_id) {
        // Admin-granted / comped subscription without a MarzPay payment row
        return { sub, confirmed: true };
      }
      const { data: payment } = await admin
        .from("payments")
        .select("status")
        .eq("id", sub.payment_id)
        .maybeSingle();
      return { sub, confirmed: payment?.status === "successful" };
    }),
  );

  const valid = paymentChecks.find((entry) => entry.confirmed);
  if (valid) {
    return {
      hasUnlimitedAccess: true,
      reason: "active",
      subscriptionId: valid.sub.id,
      planName: valid.sub.plan_name,
      expiresAt: valid.sub.expires_at,
      paymentConfirmed: true,
    };
  }

  const unconfirmed = inWindow[0]!;
  return {
    hasUnlimitedAccess: false,
    reason: "unconfirmed-payment",
    subscriptionId: unconfirmed.id,
    planName: unconfirmed.plan_name,
    expiresAt: unconfirmed.expires_at,
    paymentConfirmed: false,
  };
}

export async function hasPremiumAccess(admin: Admin, userId: string, now = new Date()): Promise<boolean> {
  const result = await verifyActiveSubscription(admin, userId, now);
  return result.hasUnlimitedAccess;
}

/**
 * Returns the remaining free-preview seconds (0..FREE_PREVIEW_SECONDS) for an account
 * using server-side database state. If an active playback session was interrupted (e.g.
 * browser refresh without pausing), elapsed wall time since `last_beat_at` is accounted for.
 */
export async function getRemainingPreviewSeconds(
  admin: Admin,
  userId: string,
  now = new Date(),
): Promise<number> {
  const { data: row } = await admin
    .from("free_previews")
    .select("seconds_used, last_beat_at")
    .eq("user_id", userId)
    .eq("content_key", GLOBAL_FREE_PREVIEW_KEY)
    .maybeSingle();

  if (!row) return FREE_PREVIEW_SECONDS;

  const lastBeat = row.last_beat_at ? new Date(row.last_beat_at) : null;
  const effectiveUsed = lastBeat
    ? nextPreviewUsage(row.seconds_used ?? 0, lastBeat, now)
    : Math.min(FREE_PREVIEW_SECONDS, row.seconds_used ?? 0);

  return Math.max(0, FREE_PREVIEW_SECONDS - effectiveUsed);
}

/**
 * Records a server-authoritative free-preview playback heartbeat for the user.
 *
 * - `"start"`: Marks playback as active; if a previous session was still open (`last_beat_at != null`),
 *   counts elapsed seconds first so rapid refreshes or switching titles cannot reset the timer.
 * - `"tick"`: Counts real server-clock elapsed seconds since `last_beat_at` and refreshes `last_beat_at`.
 * - `"pause"`: Flushes elapsed seconds and clears `last_beat_at` so pausing does not consume time.
 */
export async function recordPreviewBeat(
  admin: Admin,
  userId: string,
  action: PreviewBeatAction = "tick",
  now = new Date(),
): Promise<{ remaining: number; unlimited: boolean }> {
  const access = await verifyActiveSubscription(admin, userId, now);
  if (access.hasUnlimitedAccess) {
    return { remaining: Number.MAX_SAFE_INTEGER, unlimited: true };
  }

  const { data: row } = await admin
    .from("free_previews")
    .select("seconds_used, last_beat_at")
    .eq("user_id", userId)
    .eq("content_key", GLOBAL_FREE_PREVIEW_KEY)
    .maybeSingle();

  const lastBeat = row?.last_beat_at ? new Date(row.last_beat_at) : null;
  const used = nextPreviewUsage(row?.seconds_used ?? 0, lastBeat, now);
  const exhausted = used >= FREE_PREVIEW_SECONDS;
  const nextLastBeatAt = action === "pause" || exhausted ? null : now.toISOString();

  await admin.from("free_previews").upsert(
    {
      user_id: userId,
      content_key: GLOBAL_FREE_PREVIEW_KEY,
      seconds_used: used,
      last_beat_at: nextLastBeatAt,
    },
    { onConflict: "user_id,content_key" },
  );

  return {
    remaining: Math.max(0, FREE_PREVIEW_SECONDS - used),
    unlimited: false,
  };
}

export const contentKey = (d: { movieId: string } | { episodeId: string }) =>
  "movieId" in d ? `movie:${d.movieId}` : `episode:${d.episodeId}`;
