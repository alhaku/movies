// Pure referral business rules, balance calculations, anti-fraud validation, and analytics helpers.
// Safe to import in both server modules and client UI components (no secrets or Node-only imports).

import { normaliseUgPhone } from "./subscription-rules";

export type ReferralRewardStatus = "pending" | "approved" | "paid" | "rejected" | "reversed";
export type ReferralWithdrawalStatus = "pending" | "approved" | "processing" | "paid" | "rejected";
export type MobileMoneyNetwork = "MTN" | "AIRTEL";
export type ReferralSubscriptionStatus = "registered" | "subscribed" | "expired";

export type ReferralSettings = {
  id: string;
  is_enabled: boolean;
  reward_amount: number;
  currency: string;
  minimum_withdrawal: number;
  withdrawals_enabled: boolean;
  qualifying_subscription_plans: string[];
  first_subscription_only: boolean;
  manual_review_required: boolean;
  campaign_start_date: string | null;
  campaign_end_date: string | null;
  updated_at: string;
};

export type ReferralCodeRow = {
  id: string;
  user_id: string;
  referral_code: string;
  created_at: string;
};

export type ReferralRow = {
  id: string;
  referrer_user_id: string;
  referred_user_id: string;
  referral_code: string;
  registration_date: string;
  subscription_status: ReferralSubscriptionStatus;
  created_at: string;
};

export type ReferralRewardRow = {
  id: string;
  referrer_user_id: string;
  referred_user_id: string;
  subscription_id: string;
  payment_id?: string | null;
  amount: number;
  currency: string;
  status: ReferralRewardStatus;
  notes?: string | null;
  created_at: string;
  paid_at: string | null;
};

export type ReferralWithdrawalRow = {
  id: string;
  user_id: string;
  amount: number;
  payment_network: MobileMoneyNetwork;
  phone_number: string;
  status: ReferralWithdrawalStatus;
  transaction_reference: string | null;
  admin_notes: string | null;
  created_at: string;
  processed_at: string | null;
};

export type ReferralAuditDetailValue = string | number | boolean | null | Array<string | number | boolean | null>;

export type ReferralAuditLogRow = {
  id: string;
  actor_user_id: string;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, ReferralAuditDetailValue>;
  created_at: string;
};

export const DEFAULT_REFERRAL_SETTINGS: ReferralSettings = {
  id: "default",
  is_enabled: true,
  reward_amount: 500,
  currency: "UGX",
  minimum_withdrawal: 2000,
  withdrawals_enabled: true,
  qualifying_subscription_plans: [],
  first_subscription_only: true,
  manual_review_required: false,
  campaign_start_date: null,
  campaign_end_date: null,
  updated_at: new Date(0).toISOString(),
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeReferralCode(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);
}

export function isValidReferralCodeFormat(code: string): boolean {
  return /^[A-Z0-9]{4,16}$/.test(code);
}

/**
 * Generates a readable, uppercase referral code such as `YUSY2026` or `ALEX7K4M`.
 */
export function buildReferralCodeCandidate(
  seedName: string | null | undefined,
  randomBytes: Uint8Array,
): string {
  const letters = (seedName ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 4);
  const prefix = (letters.length >= 2 ? letters : "MR").padEnd(4, "X").slice(0, 4);
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    const byte = randomBytes[i] ?? (i * 37 + 11);
    suffix += CODE_ALPHABET[byte % CODE_ALPHABET.length]!;
  }
  return `${prefix}${suffix}`;
}

export function buildReferralLink(origin: string, referralCode: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/register?ref=${encodeURIComponent(normalizeReferralCode(referralCode))}`;
}

export function buildWhatsAppShareUrl(referralLink: string, rewardAmountUgx = 500): string {
  const message = `Join Movie Room using my referral link and stream movies & series in Uganda! Sign up here: ${referralLink}`;
  void rewardAmountUgx;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/**
 * Masks referred user identity so referrers can recognize activity without ever seeing
 * another customer's email address, phone number, or payment details.
 */
export function maskReferredUserLabel(fullName?: string | null, fallbackId?: string | null): string {
  const clean = (fullName ?? "").trim().replace(/\s+/g, " ");
  if (clean.length >= 2) {
    const parts = clean.split(" ");
    const first = parts[0]!;
    const maskedFirst =
      first.length <= 2 ? `${first[0]}*` : `${first.slice(0, 2)}${"*".repeat(Math.min(4, first.length - 2))}`;
    if (parts.length > 1 && parts[1]) {
      return `${maskedFirst} ${parts[1][0]!.toUpperCase()}.`;
    }
    return maskedFirst;
  }
  const shortId = (fallbackId ?? "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase();
  return shortId ? `Member #${shortId}` : "Movie Room Member";
}

export type ReferralBalanceSummary = {
  totalEarned: number;
  pendingRewards: number;
  reservedWithdrawals: number;
  totalWithdrawn: number;
  availableBalance: number;
};

/**
 * Computes authoritative referral reward balances from reward & withdrawal ledgers.
 * - `approved` and `paid` rewards count toward `totalEarned`.
 * - `pending` rewards count toward `pendingRewards` (not yet withdrawable).
 * - `rejected` and `reversed` rewards do not count toward earnings or balance.
 * - `pending`, `approved`, and `processing` withdrawals reserve funds immediately.
 * - `paid` withdrawals count toward `totalWithdrawn`.
 * - `rejected` withdrawals return funds to `availableBalance`.
 */
export function computeReferralBalances(
  rewards: Array<Pick<ReferralRewardRow, "amount" | "status">>,
  withdrawals: Array<Pick<ReferralWithdrawalRow, "amount" | "status">>,
): ReferralBalanceSummary {
  let totalEarned = 0;
  let pendingRewards = 0;
  for (const r of rewards) {
    const amt = Math.max(0, Math.floor(Number(r.amount) || 0));
    if (r.status === "approved" || r.status === "paid") {
      totalEarned += amt;
    } else if (r.status === "pending") {
      pendingRewards += amt;
    }
  }

  let reservedWithdrawals = 0;
  let totalWithdrawn = 0;
  for (const w of withdrawals) {
    const amt = Math.max(0, Math.floor(Number(w.amount) || 0));
    if (w.status === "pending" || w.status === "approved" || w.status === "processing") {
      reservedWithdrawals += amt;
    } else if (w.status === "paid") {
      totalWithdrawn += amt;
    }
  }

  const availableBalance = Math.max(0, totalEarned - reservedWithdrawals - totalWithdrawn);
  return {
    totalEarned,
    pendingRewards,
    reservedWithdrawals,
    totalWithdrawn,
    availableBalance,
  };
}

export function isWithinCampaignWindow(
  settings: Pick<ReferralSettings, "campaign_start_date" | "campaign_end_date">,
  now = new Date(),
): boolean {
  const nowMs = now.getTime();
  if (settings.campaign_start_date) {
    const startMs = new Date(settings.campaign_start_date).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (settings.campaign_end_date) {
    // Allow end-of-day inclusive when stored as YYYY-MM-DD
    const rawEnd = settings.campaign_end_date.trim();
    const endIso = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? `${rawEnd}T23:59:59.999Z` : rawEnd;
    const endMs = new Date(endIso).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

export function doesPlanQualifyForReferral(
  settings: Pick<ReferralSettings, "qualifying_subscription_plans">,
  planId: string | null | undefined,
  planCode?: string | null,
): boolean {
  const allowed = (settings.qualifying_subscription_plans ?? [])
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  const candidates = [planId, planCode]
    .map((x) => (x ?? "").trim().toLowerCase())
    .filter(Boolean);
  return candidates.some((c) => allowed.includes(c));
}

export function evaluateReferralRewardEligibility(params: {
  settings: ReferralSettings;
  referrerUserId: string;
  referredUserId: string;
  planId: string | null;
  planCode?: string | null | undefined;
  paymentConfirmed: boolean;
  existingRewardCountForReferredUser: number;
  existingRewardForSubscription: boolean;
  now?: Date | undefined;
}): { eligible: boolean; reason: string; rewardAmount: number; initialStatus: ReferralRewardStatus } {
  const { settings } = params;
  if (!settings.is_enabled) {
    return { eligible: false, reason: "program-disabled", rewardAmount: 0, initialStatus: "rejected" };
  }
  if (!params.paymentConfirmed) {
    return { eligible: false, reason: "payment-unconfirmed", rewardAmount: 0, initialStatus: "rejected" };
  }
  if (!params.referrerUserId || !params.referredUserId || params.referrerUserId === params.referredUserId) {
    return { eligible: false, reason: "self-referral-blocked", rewardAmount: 0, initialStatus: "rejected" };
  }
  if (!isWithinCampaignWindow(settings, params.now)) {
    return { eligible: false, reason: "outside-campaign-window", rewardAmount: 0, initialStatus: "rejected" };
  }
  if (!doesPlanQualifyForReferral(settings, params.planId, params.planCode)) {
    return { eligible: false, reason: "plan-not-qualifying", rewardAmount: 0, initialStatus: "rejected" };
  }
  if (params.existingRewardForSubscription) {
    return { eligible: false, reason: "duplicate-subscription-reward", rewardAmount: 0, initialStatus: "rejected" };
  }
  if (settings.first_subscription_only && params.existingRewardCountForReferredUser > 0) {
    return { eligible: false, reason: "first-subscription-only", rewardAmount: 0, initialStatus: "rejected" };
  }
  const rewardAmount = Math.max(0, Math.floor(Number(settings.reward_amount) || 0));
  if (rewardAmount <= 0) {
    return { eligible: false, reason: "zero-reward-amount", rewardAmount: 0, initialStatus: "rejected" };
  }
  return {
    eligible: true,
    reason: "ok",
    rewardAmount,
    initialStatus: settings.manual_review_required ? "pending" : "approved",
  };
}

export function normalizeMobileMoneyNetwork(raw: string | null | undefined): MobileMoneyNetwork | null {
  const upper = (raw ?? "").trim().toUpperCase();
  if (upper === "MTN" || upper === "MTN MOBILE MONEY" || upper === "MTN_MOMO") return "MTN";
  if (upper === "AIRTEL" || upper === "AIRTEL MONEY" || upper === "AIRTEL_MONEY") return "AIRTEL";
  return null;
}

export function validateWithdrawalRequest(params: {
  settings: ReferralSettings;
  availableBalance: number;
  hasActivePendingWithdrawal: boolean;
  amount: number;
  paymentNetwork: string;
  phoneNumber: string;
}): { ok: true; amount: number; network: MobileMoneyNetwork; phone: string } | { ok: false; error: string } {
  if (!params.settings.is_enabled) {
    return { ok: false, error: "The referral program is currently paused." };
  }
  if (!params.settings.withdrawals_enabled) {
    return { ok: false, error: "Withdrawals are currently disabled by the administrator." };
  }
  if (params.hasActivePendingWithdrawal) {
    return {
      ok: false,
      error: "You already have a withdrawal request being processed. Wait for it to finish before submitting another.",
    };
  }
  const network = normalizeMobileMoneyNetwork(params.paymentNetwork);
  if (!network) {
    return { ok: false, error: "Select MTN Mobile Money or Airtel Money." };
  }
  const phone = normaliseUgPhone(params.phoneNumber);
  if (!phone) {
    return { ok: false, error: "Enter a valid Ugandan Mobile Money number (e.g. 0772 123456)." };
  }
  const amount = Math.floor(Number(params.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Enter a valid withdrawal amount in UGX." };
  }
  const minWithdrawal = Math.max(0, Math.floor(Number(params.settings.minimum_withdrawal) || 0));
  if (amount < minWithdrawal) {
    return {
      ok: false,
      error: `Minimum withdrawal amount is UGX ${minWithdrawal.toLocaleString("en-UG")}.`,
    };
  }
  if (amount > params.availableBalance) {
    return {
      ok: false,
      error: `Insufficient available balance. You have UGX ${params.availableBalance.toLocaleString("en-UG")} available.`,
    };
  }
  return { ok: true, amount, network, phone };
}

export type ReferralAnalytics = {
  totalRegisteredReferrals: number;
  totalSuccessfulReferrals: number;
  conversionRatePercent: number;
  totalRewardsIssuedUgx: number;
  totalPendingRewardsUgx: number;
  totalWithdrawalsPaidUgx: number;
  totalWithdrawalsPendingUgx: number;
  topReferrers: Array<{
    userId: string;
    name: string;
    email: string;
    referralCode: string;
    totalReferrals: number;
    successfulReferrals: number;
    totalEarnedUgx: number;
  }>;
};

export function computeReferralAnalytics(params: {
  referrals: ReferralRow[];
  rewards: ReferralRewardRow[];
  withdrawals: ReferralWithdrawalRow[];
  codes: ReferralCodeRow[];
  profilesById: Map<string, { full_name?: string | null | undefined; email?: string | null | undefined }>;
}): ReferralAnalytics {
  const totalRegisteredReferrals = params.referrals.length;
  const subscribedUserIds = new Set(
    params.referrals.filter((r) => r.subscription_status === "subscribed").map((r) => r.referred_user_id),
  );
  const totalSuccessfulReferrals = subscribedUserIds.size;
  const conversionRatePercent =
    totalRegisteredReferrals > 0
      ? Math.round((totalSuccessfulReferrals / totalRegisteredReferrals) * 1000) / 10
      : 0;

  let totalRewardsIssuedUgx = 0;
  let totalPendingRewardsUgx = 0;
  const earnedByReferrer = new Map<string, number>();

  for (const r of params.rewards) {
    const amt = Math.max(0, Math.floor(Number(r.amount) || 0));
    if (r.status === "approved" || r.status === "paid") {
      totalRewardsIssuedUgx += amt;
      earnedByReferrer.set(r.referrer_user_id, (earnedByReferrer.get(r.referrer_user_id) ?? 0) + amt);
    } else if (r.status === "pending") {
      totalPendingRewardsUgx += amt;
    }
  }

  let totalWithdrawalsPaidUgx = 0;
  let totalWithdrawalsPendingUgx = 0;
  for (const w of params.withdrawals) {
    const amt = Math.max(0, Math.floor(Number(w.amount) || 0));
    if (w.status === "paid") totalWithdrawalsPaidUgx += amt;
    else if (w.status === "pending" || w.status === "approved" || w.status === "processing") {
      totalWithdrawalsPendingUgx += amt;
    }
  }

  const refCountByReferrer = new Map<string, { total: number; successful: number }>();
  for (const r of params.referrals) {
    const cur = refCountByReferrer.get(r.referrer_user_id) ?? { total: 0, successful: 0 };
    cur.total += 1;
    if (r.subscription_status === "subscribed") cur.successful += 1;
    refCountByReferrer.set(r.referrer_user_id, cur);
  }

  const codeByUserId = new Map(params.codes.map((c) => [c.user_id, c.referral_code]));
  const allReferrerIds = new Set<string>([
    ...refCountByReferrer.keys(),
    ...earnedByReferrer.keys(),
  ]);

  const topReferrers = Array.from(allReferrerIds)
    .map((userId) => {
      const counts = refCountByReferrer.get(userId) ?? { total: 0, successful: 0 };
      const profile = params.profilesById.get(userId);
      return {
        userId,
        name: profile?.full_name?.trim() || "Movie Room User",
        email: profile?.email?.trim() || "",
        referralCode: codeByUserId.get(userId) ?? "",
        totalReferrals: counts.total,
        successfulReferrals: counts.successful,
        totalEarnedUgx: earnedByReferrer.get(userId) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.totalEarnedUgx - a.totalEarnedUgx ||
        b.successfulReferrals - a.successfulReferrals ||
        b.totalReferrals - a.totalReferrals,
    )
    .slice(0, 15);

  return {
    totalRegisteredReferrals,
    totalSuccessfulReferrals,
    conversionRatePercent,
    totalRewardsIssuedUgx,
    totalPendingRewardsUgx,
    totalWithdrawalsPaidUgx,
    totalWithdrawalsPendingUgx,
    topReferrers,
  };
}
