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
  supabase: {
    rpc: (
      fn: "has_role",
      args: { _user_id: string; _role: "admin" },
    ) => PromiseLike<{ data: boolean | null }>;
  };
  userId: string;
};

async function assertAdmin(ctx: AdminCheckContext): Promise<void> {
  const { data } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "admin",
  });
  if (!data) throw new Error("Forbidden");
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
    z.object({ code: z.string().min(1).max(64) }).parse(d),
  )
  .handler(async ({ data, context }): Promise<RedeemPromoCodeResult> => {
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
    await assertAdmin(context);
    return adminCreatePromoCodeServer(context.userId, data);
  });

/** Admin: update an existing promo code (or toggle active/inactive status). */
export const adminUpdatePromoCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    promoMutationSchema.partial().extend({ id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { id, ...patch } = data;
    return adminUpdatePromoCodeServer(id, patch);
  });

/** Admin: safely soft-delete a promo code while preserving redemption audit records. */
export const adminDeletePromoCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    return adminDeletePromoCodeServer(data.id);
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
    await assertAdmin(context);
    return adminRevokePromoRedemptionServer(context.userId, data.redemptionId, data.reason);
  });
