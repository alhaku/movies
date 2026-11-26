import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  adminCreatePromoCodeServer,
  adminDeletePromoCodeServer,
  adminRevokePromoRedemptionServer,
  adminUpdatePromoCodeServer,
  dismissPromoPopupServer,
  getAdminPromoDashboardServer,
  getUserPromoStatusServer,
  markPromoOnboardingPendingServer,
  redeemPromoCodeServer,
  syncPromoSchemaServer,
  type AdminPromoDashboardData,
  type PromoSchemaSyncResult,
  type RedeemPromoCodeResult,
  type UserPromoSubscriptionSummary,
} from "./promo.server";

type AdminCheckContext = {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
};

async function assertAdmin(ctx: AdminCheckContext) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

const promoBenefitEnum = z.enum(["free_premium", "subscription_discount", "custom_reward"]);

const promoMutationSchema = z.object({
  code: z.string().trim().min(2).max(32),
  description: z.string().max(300).default(""),
  benefit_type: promoBenefitEnum,
  access_duration_days: z.number().int().min(0).max(3650),
  discount_percentage: z.number().int().min(1).max(100).nullable(),
  custom_reward_label: z.string().max(120).nullable(),
  start_date: z.string().nullable(),
  expiration_date: z.string().nullable(),
  max_redemptions: z.number().int().min(1).max(10_000_000).nullable(),
  new_users_only: z.boolean(),
  is_active: z.boolean(),
});

/** Authenticated: fetch the current user's server-verified subscription & promotional access status. */
export const getMyPromoStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<UserPromoSubscriptionSummary> => {
    return getUserPromoStatusServer(context.userId);
  });

/** Authenticated: mark post-registration welcome promo popup as pending (never auto-applies any code). */
export const markPromoOnboardingPendingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await markPromoOnboardingPendingServer(context.userId);
    return { ok: true };
  });

/** Authenticated: dismiss/skip the optional promo popup so it is never repeatedly shown. */
export const dismissPromoPopupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => dismissPromoPopupServer(context.userId));

/** Authenticated: manually redeem a promo code with strict server-side validation. */
export const redeemPromoCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ code: z.string().trim().min(1).max(64) }).strict().parse(d),
  )
  .handler(async ({ data, context }): Promise<RedeemPromoCodeResult> => {
    const { assertServerFnRateLimit } = await import("./rate-limit.server");
    await assertServerFnRateLimit(
      "promo_redeem",
      context.userId,
      "Too many promo code attempts. Please wait before trying again.",
    );
    const email = typeof context.claims.email === "string" ? context.claims.email : null;
    return redeemPromoCodeServer({
      userId: context.userId,
      rawCode: data.code,
      userEmail: email,
    });
  });

/** Admin: load full promo code management dashboard, analytics, redemptions, and failed attempts. */
export const getAdminPromoDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminPromoDashboardData> => {
    await assertAdmin(context);
    return getAdminPromoDashboardServer();
  });

/** Admin: force-sync promo PostgreSQL tables & reload PostgREST schema cache. */
export const syncPromoSchemaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PromoSchemaSyncResult> => {
    await assertAdmin(context);
    return syncPromoSchemaServer();
  });

/** Admin: create a new promo code. */
export const adminCreatePromoCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => promoMutationSchema.parse(d))
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const created = await adminCreatePromoCodeServer(context.userId, data);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.promo.create",
      targetType: "promo_code",
      targetId: created.id,
      metadata: { code: created.code, benefit_type: created.benefit_type },
    });
    return created;
  });

/** Admin: update an existing promo code (or toggle active/inactive status). */
export const adminUpdatePromoCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    promoMutationSchema.partial().extend({ id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const { id, ...patch } = data;
    const updated = await adminUpdatePromoCodeServer(id, patch);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.promo.update",
      targetType: "promo_code",
      targetId: id,
      metadata: { is_active: patch.is_active },
    });
    return updated;
  });

/** Admin: safely soft-delete a promo code while preserving redemption audit records. */
export const adminDeletePromoCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const res = await adminDeletePromoCodeServer(data.id);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.promo.delete",
      targetType: "promo_code",
      targetId: data.id,
    });
    return res;
  });

/** Admin: explicitly revoke a user's active promotional access. */
export const adminRevokePromoRedemptionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        redemptionId: z.string().uuid(),
        reason: z.string().max(240).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const res = await adminRevokePromoRedemptionServer(context.userId, data.redemptionId, data.reason);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.promo.revoke_redemption",
      targetType: "promo_code_redemption",
      targetId: data.redemptionId,
      metadata: { reason: data.reason ?? "" },
    });
    return res;
  });
