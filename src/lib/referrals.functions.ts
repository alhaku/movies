import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getPublicSiteOrigin } from "./env.server";
import {
  adminUpdateReferralRewardServer,
  adminUpdateWithdrawalServer,
  getAdminReferralsDataServer,
  getAdminReferralTransactionsServer,
  getAdminReferralWithdrawalsServer,
  getUserReferralDashboard,
  registerReferralAttribution,
  requestReferralWithdrawalServer,
  syncReferralSchemaServer,
  updateReferralSettingsServer,
  validateReferralCodePublic,
  type AdminReferralsDashboardData,
  type PaginatedReferralTransactionsResult,
  type PaginatedReferralWithdrawalsResult,
  type ReferralSchemaSyncResult,
  type UserReferralDashboardData,
} from "./referrals.server";

type AdminCheckContext = {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
};

async function assertAdmin(ctx: AdminCheckContext) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/** Public: validate a referral code shown on `/register?ref=...` without exposing private user data. */
export const validateReferralCodeFn = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ code: z.string().min(1).max(32) }).parse(d))
  .handler(async ({ data }) => validateReferralCodePublic(data.code));

/** Authenticated: attribute a newly created user account to a referral code (strict anti-fraud checks). */
export const claimReferralAtSignupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        referralCode: z.string().min(4).max(32),
        phone: z.string().max(32).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const email = typeof context.claims.email === "string" ? context.claims.email : null;
    return registerReferralAttribution({
      referredUserId: context.userId,
      referralCode: data.referralCode,
      referredEmail: email,
      referredPhone: data.phone ?? null,
    });
  });

/** Authenticated: load the current user's Refer & Earn dashboard (code, link, stats, masked history, withdrawals). */
export const getUserReferralDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<UserReferralDashboardData> => {
    const req = getRequest();
    const origin = getPublicSiteOrigin(req);
    return getUserReferralDashboard(context.userId, origin);
  });

/** Authenticated: submit a Mobile Money (MTN / Airtel) withdrawal request from available referral balance. */
export const requestReferralWithdrawalFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        amount: z.number().int().positive(),
        paymentNetwork: z.enum(["MTN", "AIRTEL"]),
        phoneNumber: z.string().trim().min(9).max(24),
      })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { assertServerFnRateLimit } = await import("./rate-limit.server");
    await assertServerFnRateLimit(
      "referral_withdraw",
      context.userId,
      "Too many withdrawal requests. Please wait before submitting another.",
    );
    return requestReferralWithdrawalServer({
      userId: context.userId,
      amount: data.amount,
      paymentNetwork: data.paymentNetwork,
      phoneNumber: data.phoneNumber,
    });
  });

/** Admin: load Referral Management analytics, settings, plans, and audit logs. */
export const getAdminReferralsDataFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        includeLists: z.boolean().optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<AdminReferralsDashboardData> => {
    await assertAdmin(context);
    return getAdminReferralsDataServer({ includeLists: data?.includeLists ?? false });
  });

/** Admin: server-side paginated referral reward transactions. */
export const getAdminReferralTransactionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(5).max(100).optional(),
        status: z.enum(["all", "pending", "approved", "rejected", "reversed"]).optional(),
        search: z.string().max(120).optional(),
        fromDate: z.string().max(32).optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<PaginatedReferralTransactionsResult> => {
    await assertAdmin(context);
    return getAdminReferralTransactionsServer(data);
  });

/** Admin: server-side paginated referral withdrawal requests. */
export const getAdminReferralWithdrawalsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(5).max(100).optional(),
        status: z.enum(["all", "pending", "approved", "processing", "paid", "rejected"]).optional(),
        search: z.string().max(120).optional(),
      })
      .optional()
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<PaginatedReferralWithdrawalsResult> => {
    await assertAdmin(context);
    return getAdminReferralWithdrawalsServer(data);
  });

/** Admin: force-sync referral PostgreSQL tables & reload Supabase PostgREST schema cache. */
export const syncReferralSchemaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReferralSchemaSyncResult> => {
    await assertAdmin(context);
    return syncReferralSchemaServer(context.userId);
  });

/** Admin: update global referral program settings (immediately applies to Website & Android app). */
export const updateReferralSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        is_enabled: z.boolean().optional(),
        reward_amount: z.number().int().min(0).max(500_000).optional(),
        currency: z.string().min(3).max(8).optional(),
        minimum_withdrawal: z.number().int().min(0).max(5_000_000).optional(),
        withdrawals_enabled: z.boolean().optional(),
        qualifying_subscription_plans: z.array(z.string().max(80)).optional(),
        first_subscription_only: z.boolean().optional(),
        manual_review_required: z.boolean().optional(),
        campaign_start_date: z.string().max(40).nullable().optional(),
        campaign_end_date: z.string().max(40).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const res = await updateReferralSettingsServer(context.userId, data);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.referrals.update_settings",
      targetType: "referral_settings",
      targetId: "default",
      metadata: data,
    });
    return res;
  });

/** Admin: approve, reject, or reverse a referral reward transaction with an audit log record. */
export const adminUpdateReferralRewardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        rewardId: z.string().uuid(),
        action: z.enum(["approve", "reject", "reverse"]),
        reason: z.string().max(400).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const res = await adminUpdateReferralRewardServer({
      adminUserId: context.userId,
      rewardId: data.rewardId,
      action: data.action,
      reason: data.reason,
    });
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: `admin.referrals.reward_${data.action}`,
      targetType: "referral_reward",
      targetId: data.rewardId,
      metadata: { reason: data.reason ?? "" },
    });
    return res;
  });

/** Admin: process a withdrawal request (Approved, Processing, Paid with MoMo reference, or Rejected with reason). */
export const adminUpdateWithdrawalFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        withdrawalId: z.string().uuid(),
        status: z.enum(["approved", "processing", "paid", "rejected"]),
        transactionReference: z.string().max(120).optional(),
        adminNotes: z.string().max(500).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const res = await adminUpdateWithdrawalServer({
      adminUserId: context.userId,
      withdrawalId: data.withdrawalId,
      status: data.status,
      transactionReference: data.transactionReference,
      adminNotes: data.adminNotes,
    });
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: `admin.referrals.withdrawal_${data.status}`,
      targetType: "referral_withdrawal",
      targetId: data.withdrawalId,
      metadata: { transactionReference: data.transactionReference ?? "" },
    });
    return res;
  });
