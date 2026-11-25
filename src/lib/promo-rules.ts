/**
 * Pure business rules for MovieStream promo codes, promotional trials,
 * subscription status resolution, and admin analytics.
 * Kept framework-free so every rule can be deterministically unit tested.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PROMO_CODE = "WIRELESS";
export const NEW_USER_ELIGIBILITY_WINDOW_DAYS = 14;

export type PromoBenefitType = "free_premium" | "subscription_discount" | "custom_reward";

export type PromoRedemptionStatus = "active" | "expired" | "revoked" | "applied";

export type PromoAttemptOutcome =
  | "success"
  | "invalid"
  | "inactive"
  | "not_started"
  | "expired"
  | "ineligible"
  | "already_redeemed"
  | "limit_reached"
  | "rate_limited";

export type PromoOnboardingStatus = "pending" | "skipped" | "redeemed";

export type AccountSubscriptionState =
  | "active_paid"
  | "promotional_active"
  | "promo_expired"
  | "paid_expired"
  | "free";

export type PromoCodeRecord = {
  id: string;
  code: string;
  description: string;
  benefit_type: PromoBenefitType;
  access_duration_days: number;
  discount_percentage: number | null;
  custom_reward_label: string | null;
  start_date: string | null;
  expiration_date: string | null;
  max_redemptions: number | null;
  redemption_count: number;
  new_users_only: boolean;
  is_active: boolean;
  deleted_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type PromoRedemptionRecord = {
  id: string;
  promo_code_id: string;
  promo_code_text: string;
  user_id: string;
  user_email: string;
  user_name: string;
  benefit_type: PromoBenefitType;
  access_duration_days: number;
  discount_percentage: number | null;
  custom_reward_label: string | null;
  redeemed_at: string;
  access_start_at: string;
  access_expires_at: string;
  redemption_status: PromoRedemptionStatus;
  subscription_id: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  notes: string | null;
};

export type PromoAttemptRecord = {
  id: string;
  user_id: string;
  promo_code_id: string | null;
  attempted_code: string;
  outcome: PromoAttemptOutcome;
  error_message: string | null;
  created_at: string;
};

export const PROMO_MESSAGES = {
  INVALID: "Invalid promo code. Please check the code and try again.",
  EXPIRED: "This promo code has expired.",
  ALREADY_REDEEMED: "You have already redeemed this promo code.",
  INELIGIBLE_NEW_USERS: "This promo code is only available to eligible new users.",
  LIMIT_REACHED: "This promo code has reached its maximum redemption limit.",
  RATE_LIMITED: "Too many promo code attempts. Please wait a few minutes and try again.",
} as const;

/** Normalizes any user-entered promo code: trims, strips spaces, and uppercases. */
export function normalizePromoCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, "").toUpperCase();
}

/** Validates admin-defined promo code syntax (2-32 chars, letters/digits/hyphens/underscores). */
export function isValidPromoCodeFormat(code: string): boolean {
  const normalized = normalizePromoCode(code);
  return /^[A-Z0-9_-]{2,32}$/.test(normalized);
}

/** Computes exact UTC promotional access window starting immediately at redemption time. */
export function computePromotionalWindow(
  redeemedAt: Date,
  durationDays: number,
): { accessStartAt: Date; accessExpiresAt: Date } {
  const safeDays = Math.max(0, Math.floor(durationDays));
  const accessStartAt = new Date(redeemedAt.getTime());
  const accessExpiresAt = new Date(redeemedAt.getTime() + safeDays * DAY_MS);
  return { accessStartAt, accessExpiresAt };
}

/** Builds the user-facing success message after redeeming a valid promo code. */
export function formatPromoSuccessMessage(promo: {
  benefit_type: PromoBenefitType;
  access_duration_days: number;
  discount_percentage: number | null;
  custom_reward_label?: string | null;
}): string {
  if (promo.benefit_type === "free_premium") {
    const days = Math.max(1, Math.floor(promo.access_duration_days));
    return `Promo code successfully redeemed! You now have ${days} ${days === 1 ? "day" : "days"} of premium access.`;
  }
  if (promo.benefit_type === "subscription_discount") {
    const pct = promo.discount_percentage ?? 0;
    return `Promo code successfully redeemed! You now have ${pct}% off your next MovieStream subscription.`;
  }
  if (promo.access_duration_days > 0) {
    const days = Math.floor(promo.access_duration_days);
    return `Promo code successfully redeemed! You now have ${days} ${days === 1 ? "day" : "days"} of premium access.`;
  }
  const label = promo.custom_reward_label?.trim();
  return label
    ? `Promo code successfully redeemed! ${label} has been applied to your account.`
    : "Promo code successfully redeemed! Your promotional reward has been applied to your account.";
}

export type PromoEligibilityContext = {
  now: Date;
  alreadyRedeemedByUser: boolean;
  hasPriorPaidSubscription: boolean;
  userCreatedAt: string | null;
};

export type PromoValidationResult =
  | { ok: true }
  | { ok: false; outcome: PromoAttemptOutcome; message: string };

/**
 * Pure server-side promo code validation matching all MovieStream rules:
 * 1. Exists & not deleted
 * 2. Active status
 * 3. Start date reached (if configured)
 * 4. Expiration date not passed (if configured)
 * 5. Not already redeemed by this user
 * 6. Max redemption limit not exceeded
 * 7. New-user eligibility check (when `new_users_only` is enabled)
 */
export function evaluatePromoRedemption(
  promo: PromoCodeRecord | null | undefined,
  ctx: PromoEligibilityContext,
): PromoValidationResult {
  if (!promo || promo.deleted_at) {
    return { ok: false, outcome: "invalid", message: PROMO_MESSAGES.INVALID };
  }

  const nowMs = ctx.now.getTime();

  // Check explicit expiration date before generic inactive error so expired codes show the clear message
  if (promo.expiration_date) {
    const expMs = new Date(promo.expiration_date).getTime();
    if (Number.isFinite(expMs) && nowMs >= expMs) {
      return { ok: false, outcome: "expired", message: PROMO_MESSAGES.EXPIRED };
    }
  }

  if (!promo.is_active) {
    return { ok: false, outcome: "inactive", message: PROMO_MESSAGES.INVALID };
  }

  if (promo.start_date) {
    const startMs = new Date(promo.start_date).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return { ok: false, outcome: "not_started", message: PROMO_MESSAGES.INVALID };
    }
  }

  if (ctx.alreadyRedeemedByUser) {
    return { ok: false, outcome: "already_redeemed", message: PROMO_MESSAGES.ALREADY_REDEEMED };
  }

  if (promo.max_redemptions !== null && promo.redemption_count >= promo.max_redemptions) {
    return { ok: false, outcome: "limit_reached", message: PROMO_MESSAGES.LIMIT_REACHED };
  }

  if (promo.new_users_only) {
    if (ctx.hasPriorPaidSubscription) {
      return { ok: false, outcome: "ineligible", message: PROMO_MESSAGES.INELIGIBLE_NEW_USERS };
    }
    if (ctx.userCreatedAt) {
      const createdMs = new Date(ctx.userCreatedAt).getTime();
      if (
        Number.isFinite(createdMs) &&
        nowMs - createdMs > NEW_USER_ELIGIBILITY_WINDOW_DAYS * DAY_MS
      ) {
        return { ok: false, outcome: "ineligible", message: PROMO_MESSAGES.INELIGIBLE_NEW_USERS };
      }
    }
  }

  return { ok: true };
}

/** Computes effective redemption status against current server time without mutating input. */
export function resolveEffectiveRedemptionStatus(
  redemption: Pick<PromoRedemptionRecord, "redemption_status" | "access_expires_at" | "revoked_at" | "benefit_type">,
  now = new Date(),
): PromoRedemptionStatus {
  if (redemption.revoked_at || redemption.redemption_status === "revoked") {
    return "revoked";
  }
  if (redemption.redemption_status === "applied") {
    return "applied";
  }
  if (redemption.benefit_type === "subscription_discount") {
    const expMs = new Date(redemption.access_expires_at).getTime();
    if (Number.isFinite(expMs) && expMs <= now.getTime()) return "expired";
    return redemption.redemption_status === "expired" ? "expired" : "active";
  }
  const expMs = new Date(redemption.access_expires_at).getTime();
  if (!Number.isFinite(expMs) || expMs <= now.getTime()) {
    return "expired";
  }
  return "active";
}

/** Applies a percentage discount to a UGX plan price safely on the server. */
export function computeDiscountedUgxPrice(basePriceUgx: number, discountPercentage: number | null | undefined): number {
  const safeBase = Math.max(0, Math.round(basePriceUgx));
  if (!discountPercentage || discountPercentage <= 0) return safeBase;
  const clampedPct = Math.min(100, Math.max(0, discountPercentage));
  return Math.max(500, Math.round((safeBase * (100 - clampedPct)) / 100));
}

/** Formats remaining promotional time nicely (e.g., "6 days, 23 hours left" or "45 minutes left"). */
export function formatRemainingPromoTime(expiresAt: string | Date, now = new Date()): string {
  const diffMs = new Date(expiresAt).getTime() - now.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return "Expired";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    const dLabel = `${days} ${days === 1 ? "day" : "days"}`;
    if (hours > 0) {
      return `${dLabel}, ${hours} ${hours === 1 ? "hour" : "hours"} left`;
    }
    return `${dLabel} left`;
  }
  if (hours > 0) {
    const hLabel = `${hours} ${hours === 1 ? "hour" : "hours"}`;
    if (minutes > 0) {
      return `${hLabel}, ${minutes} ${minutes === 1 ? "min" : "mins"} left`;
    }
    return `${hLabel} left`;
  }
  return `${Math.max(1, minutes)} ${minutes <= 1 ? "minute" : "minutes"} left`;
}

export type PromoAnalyticsSummary = {
  totalPromoCodes: number;
  activePromoCodes: number;
  inactivePromoCodes: number;
  totalRedemptions: number;
  successfulRedemptions: number;
  failedRedemptionAttempts: number;
  activePromotionalUsers: number;
  expiredPromotionalUsers: number;
};

/** Computes admin dashboard promo code analytics deterministically. */
export function computePromoAnalytics(
  codes: PromoCodeRecord[],
  redemptions: PromoRedemptionRecord[],
  attempts: PromoAttemptRecord[],
  now = new Date(),
): PromoAnalyticsSummary {
  const nonDeleted = codes.filter((c) => !c.deleted_at);
  const nowMs = now.getTime();

  let activePromoCodes = 0;
  let inactivePromoCodes = 0;
  for (const c of nonDeleted) {
    const expMs = c.expiration_date ? new Date(c.expiration_date).getTime() : null;
    const isExpiredByDate = expMs !== null && Number.isFinite(expMs) && nowMs >= expMs;
    if (c.is_active && !isExpiredByDate) {
      activePromoCodes++;
    } else {
      inactivePromoCodes++;
    }
  }

  const activeUserIds = new Set<string>();
  const expiredCandidateUserIds = new Set<string>();

  for (const r of redemptions) {
    const effective = resolveEffectiveRedemptionStatus(r, now);
    if (r.benefit_type === "free_premium" || r.access_duration_days > 0) {
      if (effective === "active") {
        activeUserIds.add(r.user_id);
      } else if (effective === "expired") {
        expiredCandidateUserIds.add(r.user_id);
      }
    }
  }

  for (const uid of activeUserIds) {
    expiredCandidateUserIds.delete(uid);
  }

  const failedRedemptionAttempts = attempts.filter((a) => a.outcome !== "success").length;
  const successfulAttemptsCount = attempts.filter((a) => a.outcome === "success").length;
  const successfulRedemptions = Math.max(redemptions.length, successfulAttemptsCount);

  return {
    totalPromoCodes: nonDeleted.length,
    activePromoCodes,
    inactivePromoCodes,
    totalRedemptions: redemptions.length,
    successfulRedemptions,
    failedRedemptionAttempts,
    activePromotionalUsers: activeUserIds.size,
    expiredPromotionalUsers: expiredCandidateUserIds.size,
  };
}

/** Human-readable account subscription state label matching MovieStream's dashboard specs. */
export function getSubscriptionStateLabel(state: AccountSubscriptionState): string {
  switch (state) {
    case "active_paid":
      return "Active Paid Subscription";
    case "promotional_active":
      return "Promotional Access";
    case "promo_expired":
      return "Expired Promotional Access";
    case "paid_expired":
      return "Expired Subscription";
    case "free":
    default:
      return "Free Account";
  }
}
