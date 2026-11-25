import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { checkFreePreviewPlaybackAllowed, verifyActiveSubscription } from "./access.server";
import {
  computeDiscountedUgxPrice,
  computePromotionalWindow,
  DEFAULT_PROMO_CODE,
  formatRemainingPromoTime,
  normalizePromoCode,
  PROMO_MESSAGES,
} from "./promo-rules";
import {
  adminCreatePromoCodeServer,
  adminDeletePromoCodeServer,
  adminRevokePromoRedemptionServer,
  adminUpdatePromoCodeServer,
  dismissPromoPopupServer,
  getActiveUserDiscountPromoServer,
  getAdminPromoDashboardServer,
  getUserPromoStatusServer,
  markDiscountPromoAppliedServer,
  markPromoOnboardingPendingServer,
  redeemPromoCodeServer,
} from "./promo.server";

describe("Promo code pure business rules", () => {
  it("normalizes promo codes to uppercase without spaces", () => {
    expect(normalizePromoCode("  wireless  ")).toBe("WIRELESS");
    expect(normalizePromoCode("w i r e l e s s")).toBe("WIRELESS");
    expect(normalizePromoCode("Ug-Promo_2026")).toBe("UG-PROMO_2026");
  });

  it("computes exact 7-day UTC window starting at redemption timestamp", () => {
    const start = new Date("2026-11-25T12:00:00.000Z");
    const { accessStartAt, accessExpiresAt } = computePromotionalWindow(start, 7);
    expect(accessStartAt.toISOString()).toBe("2026-11-25T12:00:00.000Z");
    expect(accessExpiresAt.toISOString()).toBe("2026-12-02T12:00:00.000Z");
  });

  it("computes server-side UGX subscription discounts accurately (with UGX 500 MarzPay floor)", () => {
    expect(computeDiscountedUgxPrice(12000, 25)).toBe(9000);
    expect(computeDiscountedUgxPrice(100000, 10)).toBe(90000);
    expect(computeDiscountedUgxPrice(3000, 0)).toBe(3000);
    expect(computeDiscountedUgxPrice(3000, 100)).toBe(500);
  });

  it("formats remaining promotional time cleanly", () => {
    const now = new Date("2026-11-25T12:00:00.000Z");
    const plus6d5h = new Date(now.getTime() + (6 * 24 + 5) * 3600 * 1000).toISOString();
    expect(formatRemainingPromoTime(plus6d5h, now)).toBe("6 days, 5 hours left");
    expect(formatRemainingPromoTime("2026-11-25T11:00:00.000Z", now)).toBe("Expired");
  });
});

describe("MovieStream Promo Code, Free Trial & Subscription Management System", () => {
  const adminUserId = crypto.randomUUID();
  const skipUserId = crypto.randomUUID();
  const redeemUserId = crypto.randomUUID();
  const oldUserId = crypto.randomUUID();
  const paidUserId = crypto.randomUUID();
  const discountUserId = crypto.randomUUID();
  const limitUser1Id = crypto.randomUUID();
  const limitUser2Id = crypto.randomUUID();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabaseAdmin as any;

  beforeAll(async () => {
    const now = new Date();
    const nowIso = now.toISOString();
    const fortyDaysAgoIso = new Date(now.getTime() - 40 * 24 * 3600 * 1000).toISOString();

    await db.from("profiles").insert([
      { id: adminUserId, email: "promo-admin@moviestream.ug", full_name: "Promo Admin", created_at: fortyDaysAgoIso },
      { id: skipUserId, email: "skip-user@moviestream.ug", full_name: "Sarah K", created_at: nowIso },
      { id: redeemUserId, email: "redeem-user@moviestream.ug", full_name: "David M", created_at: nowIso },
      { id: oldUserId, email: "old-user@moviestream.ug", full_name: "Old Member", created_at: fortyDaysAgoIso },
      { id: paidUserId, email: "paid-user@moviestream.ug", full_name: "Paid Member", created_at: nowIso },
      { id: discountUserId, email: "discount-user@moviestream.ug", full_name: "Discount User", created_at: nowIso },
      { id: limitUser1Id, email: "limit1@moviestream.ug", full_name: "Limit One", created_at: nowIso },
      { id: limitUser2Id, email: "limit2@moviestream.ug", full_name: "Limit Two", created_at: nowIso },
    ]);

    // Seed watchlist & watch history for redeemUserId to verify data survives promo expiration
    await db.from("watchlist").insert({
      user_id: redeemUserId,
      movie_id: crypto.randomUUID(),
      created_at: nowIso,
    });
    await db.from("watch_history").insert({
      user_id: redeemUserId,
      movie_id: crypto.randomUUID(),
      progress_seconds: 620,
      duration_seconds: 5400,
      updated_at: nowIso,
    });

    // Seed a confirmed MarzPay payment + active paid subscription for paidUserId
    const paidPaymentId = crypto.randomUUID();
    const paidPlanId = crypto.randomUUID();
    const paidExpires = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
    await db.from("payments").insert({
      id: paidPaymentId,
      user_id: paidUserId,
      plan_id: paidPlanId,
      amount_ugx: 12000,
      phone: "+256772123456",
      reference: `ref-${paidPaymentId}`,
      status: "successful",
      created_at: nowIso,
    });
    await db.from("subscriptions").insert({
      user_id: paidUserId,
      plan_id: paidPlanId,
      payment_id: paidPaymentId,
      plan_name: "Monthly",
      price_ugx: 12000,
      duration_days: 30,
      starts_at: nowIso,
      expires_at: paidExpires,
      cancelled_at: null,
      subscription_type: "paid",
      subscription_status: "active",
    });
  });

  it("1. Seeds default WIRELESS promo code (7 days, new users only, active, unlimited) and never auto-applies on registration", async () => {
    const dashboard = await getAdminPromoDashboardServer();
    expect(dashboard.schemaReady).toBe(true);
    const wireless = dashboard.promoCodes.find((c) => c.code === DEFAULT_PROMO_CODE);
    expect(wireless).toBeDefined();
    expect(wireless?.benefit_type).toBe("free_premium");
    expect(wireless?.access_duration_days).toBe(7);
    expect(wireless?.new_users_only).toBe(true);
    expect(wireless?.is_active).toBe(true);
    expect(wireless?.max_redemptions).toBeNull();
    expect(wireless?.expiration_date).toBeNull();

    // Newly registered user does NOT automatically receive WIRELESS or premium access
    await markPromoOnboardingPendingServer(skipUserId);
    const status = await getUserPromoStatusServer(skipUserId);
    expect(status.accountState).toBe("free");
    expect(status.hasUnlimitedAccess).toBe(false);
    expect(status.promotionalAccess).toBeNull();
    expect(status.shouldShowWelcomePopup).toBe(true);
  });

  it("2. Skipping the welcome popup permanently dismisses it without activating promotional access", async () => {
    await dismissPromoPopupServer(skipUserId);
    const status = await getUserPromoStatusServer(skipUserId);
    expect(status.shouldShowWelcomePopup).toBe(false);
    expect(status.onboardingStatus).toBe("skipped");
    expect(status.accountState).toBe("free");
    expect(status.hasUnlimitedAccess).toBe(false);

    // Calling markPromoOnboardingPendingServer again must not reopen popup once skipped
    await markPromoOnboardingPendingServer(skipUserId);
    const afterReLogin = await getUserPromoStatusServer(skipUserId);
    expect(afterReLogin.shouldShowWelcomePopup).toBe(false);
  });

  it("3 & 4. Manually redeems WIRELESS (normalizing spaces/case), grants 7 days from redemption UTC time, and blocks duplicate redemption", async () => {
    const redemptionTime = new Date();
    const res = await redeemPromoCodeServer({
      userId: redeemUserId,
      rawCode: "  wireless ",
      userEmail: "redeem-user@moviestream.ug",
      now: redemptionTime,
    });

    expect(res.ok).toBe(true);
    expect(res.message).toBe(
      "Promo code successfully redeemed! You now have 7 days of premium access.",
    );
    expect(res.redemption?.promoCode).toBe("WIRELESS");
    expect(res.redemption?.accessStartAt).toBe(redemptionTime.toISOString());
    expect(res.redemption?.accessExpiresAt).toBe(
      new Date(redemptionTime.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
    );

    // Server-side subscription gate immediately grants unlimited access
    const accessNow = await verifyActiveSubscription(db, redeemUserId, redemptionTime);
    expect(accessNow.hasUnlimitedAccess).toBe(true);
    expect(accessNow.reason).toBe("promotional");
    expect(accessNow.accessType).toBe("promotional");
    expect(accessNow.promoCode).toBe("WIRELESS");

    // User dashboard reflects active promotional access & never shows popup again
    const summary = await getUserPromoStatusServer(redeemUserId, redemptionTime);
    expect(summary.accountState).toBe("promotional_active");
    expect(summary.shouldShowWelcomePopup).toBe(false);
    expect(summary.promotionalAccess?.promoCode).toBe("WIRELESS");
    expect(summary.promotionalAccess?.status).toBe("active");

    // Duplicate redemption by same user MUST be rejected with exact message
    const dup = await redeemPromoCodeServer({
      userId: redeemUserId,
      rawCode: "WIRELESS",
      now: redemptionTime,
    });
    expect(dup.ok).toBe(false);
    expect(dup.outcome).toBe("already_redeemed");
    expect(dup.message).toBe(PROMO_MESSAGES.ALREADY_REDEEMED);
  });

  it("5. Rejects invalid codes and ineligible existing/paid users with exact messages", async () => {
    const invalidRes = await redeemPromoCodeServer({
      userId: skipUserId,
      rawCode: "DOESNOTEXIST99",
    });
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.outcome).toBe("invalid");
    expect(invalidRes.message).toBe(PROMO_MESSAGES.INVALID);

    // Old account (40 days old) cannot redeem new-users-only WIRELESS
    const oldUserRes = await redeemPromoCodeServer({
      userId: oldUserId,
      rawCode: "WIRELESS",
    });
    expect(oldUserRes.ok).toBe(false);
    expect(oldUserRes.outcome).toBe("ineligible");
    expect(oldUserRes.message).toBe(PROMO_MESSAGES.INELIGIBLE_NEW_USERS);

    // Paid subscriber cannot redeem new-users-only WIRELESS
    const paidUserRes = await redeemPromoCodeServer({
      userId: paidUserId,
      rawCode: "WIRELESS",
    });
    expect(paidUserRes.ok).toBe(false);
    expect(paidUserRes.outcome).toBe("ineligible");
    expect(paidUserRes.message).toBe(PROMO_MESSAGES.INELIGIBLE_NEW_USERS);
  });

  it("6. Automatically expires promotional access after 7 days server-side while keeping account, watchlist, and watch history intact", async () => {
    const after8Days = new Date(Date.now() + 8 * 24 * 3600 * 1000);

    const accessAfter = await verifyActiveSubscription(db, redeemUserId, after8Days);
    expect(accessAfter.hasUnlimitedAccess).toBe(false);
    expect(accessAfter.reason).toBe("promo-expired");
    expect(accessAfter.accessType).toBe("none");

    // Direct stream playback gate also blocks expired promotional users from bypassing paywall
    const playbackAfter = await checkFreePreviewPlaybackAllowed(db, redeemUserId, after8Days);
    expect(playbackAfter.allowed).toBe(false);
    expect(playbackAfter.unlimited).toBe(false);

    const summaryAfter = await getUserPromoStatusServer(redeemUserId, after8Days);
    expect(summaryAfter.accountState).toBe("promo_expired");
    expect(summaryAfter.promotionalAccess?.status).toBe("expired");

    // Verify account, watchlist, and watch_history were NOT deleted
    const { data: prof } = await db.from("profiles").select("id").eq("id", redeemUserId).maybeSingle();
    const { data: wl } = await db.from("watchlist").select("id").eq("user_id", redeemUserId);
    const { data: wh } = await db.from("watch_history").select("id").eq("user_id", redeemUserId);
    expect(prof?.id).toBe(redeemUserId);
    expect((wl ?? []).length).toBeGreaterThanOrEqual(1);
    expect((wh ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it("7. Admin CRUD: create custom promo, enforce max redemptions, disable code while keeping existing redeemer access, revoke, and safe-delete preserving audit logs", async () => {
    // Create a custom 14-day promo code open to all users with max_redemptions = 1
    const created = await adminCreatePromoCodeServer(adminUserId, {
      code: "kampala14",
      description: "14-day Kampala Launch Special",
      benefit_type: "free_premium",
      access_duration_days: 14,
      discount_percentage: null,
      custom_reward_label: null,
      start_date: null,
      expiration_date: null,
      max_redemptions: 1,
      new_users_only: false,
      is_active: true,
    });
    expect(created.code).toBe("KAMPALA14");
    expect(created.access_duration_days).toBe(14);

    // User 1 redeems successfully
    const r1 = await redeemPromoCodeServer({
      userId: limitUser1Id,
      rawCode: "KAMPALA14",
    });
    expect(r1.ok).toBe(true);
    expect(r1.message).toBe(
      "Promo code successfully redeemed! You now have 14 days of premium access.",
    );

    // User 2 hits max_redemptions limit
    const r2 = await redeemPromoCodeServer({
      userId: limitUser2Id,
      rawCode: "KAMPALA14",
    });
    expect(r2.ok).toBe(false);
    expect(r2.outcome).toBe("limit_reached");
    expect(r2.message).toBe(PROMO_MESSAGES.LIMIT_REACHED);

    // Admin raises limit to 5 and then disables the code
    const edited = await adminUpdatePromoCodeServer(created.id, {
      max_redemptions: 5,
      is_active: false,
    });
    expect(edited.is_active).toBe(false);
    expect(edited.max_redemptions).toBe(5);

    // New user CANNOT redeem disabled code
    const r2AfterDisable = await redeemPromoCodeServer({
      userId: limitUser2Id,
      rawCode: "KAMPALA14",
    });
    expect(r2AfterDisable.ok).toBe(false);
    expect(r2AfterDisable.outcome).toBe("inactive");

    // Existing redeemer (limitUser1Id) STILL retains promotional access until original expiry!
    const existingAccess = await verifyActiveSubscription(db, limitUser1Id);
    expect(existingAccess.hasUnlimitedAccess).toBe(true);
    expect(existingAccess.reason).toBe("promotional");

    // Explicit admin revoke immediately removes limitUser1Id's promotional access
    await adminRevokePromoRedemptionServer(adminUserId, r1.redemption!.id, "Test revoke");
    const accessAfterRevoke = await verifyActiveSubscription(db, limitUser1Id);
    expect(accessAfterRevoke.hasUnlimitedAccess).toBe(false);

    // Safe soft-delete removes code from active list while preserving audit redemptions
    const delRes = await adminDeletePromoCodeServer(created.id);
    expect(delRes.ok).toBe(true);
    expect(delRes.preservedRedemptions).toBe(1);

    const dash = await getAdminPromoDashboardServer();
    expect(dash.promoCodes.some((c) => c.id === created.id)).toBe(false);
    expect(dash.redemptions.some((r) => r.promo_code_id === created.id)).toBe(true);
    expect(dash.analytics.failedRedemptionAttempts).toBeGreaterThanOrEqual(4);
  });

  it("8. Expired promo code returns exact expired message", async () => {
    const pastIso = new Date(Date.now() - 3600 * 1000).toISOString();
    await adminCreatePromoCodeServer(adminUserId, {
      code: "OLDLAUNCH",
      description: "Expired campaign",
      benefit_type: "free_premium",
      access_duration_days: 3,
      discount_percentage: null,
      custom_reward_label: null,
      start_date: null,
      expiration_date: pastIso,
      max_redemptions: null,
      new_users_only: false,
      is_active: true,
    });

    const res = await redeemPromoCodeServer({
      userId: skipUserId,
      rawCode: "OLDLAUNCH",
    });
    expect(res.ok).toBe(false);
    expect(res.outcome).toBe("expired");
    expect(res.message).toBe(PROMO_MESSAGES.EXPIRED);
  });

  it("9. Active paid subscription ALWAYS takes priority over promotional access and survives promo revocation", async () => {
    const allUsersPromo = await adminCreatePromoCodeServer(adminUserId, {
      code: "LOYAL7",
      description: "7-day loyalty bonus",
      benefit_type: "free_premium",
      access_duration_days: 7,
      discount_percentage: null,
      custom_reward_label: null,
      start_date: null,
      expiration_date: null,
      max_redemptions: null,
      new_users_only: false,
      is_active: true,
    });
    expect(allUsersPromo.code).toBe("LOYAL7");

    // Paid user redeems an all-users promo code
    const redeemed = await redeemPromoCodeServer({
      userId: paidUserId,
      rawCode: "LOYAL7",
    });
    expect(redeemed.ok).toBe(true);

    // Paid subscription MUST still take priority over promotional access
    const access = await verifyActiveSubscription(db, paidUserId);
    expect(access.hasUnlimitedAccess).toBe(true);
    expect(access.reason).toBe("active");
    expect(access.accessType).toBe("paid");

    const summary = await getUserPromoStatusServer(paidUserId);
    expect(summary.accountState).toBe("active_paid");
    expect(summary.paidSubscription?.active).toBe(true);

    // Revoking the promo leaves the paid subscription completely untouched
    await adminRevokePromoRedemptionServer(adminUserId, redeemed.redemption!.id);
    const accessStillPaid = await verifyActiveSubscription(db, paidUserId);
    expect(accessStillPaid.hasUnlimitedAccess).toBe(true);
    expect(accessStillPaid.accessType).toBe("paid");
  });

  it("10. Subscription discount promo code activates for server-side checkout pricing and marks applied on payment confirmation", async () => {
    await adminCreatePromoCodeServer(adminUserId, {
      code: "SAVE25",
      description: "25% off any subscription",
      benefit_type: "subscription_discount",
      access_duration_days: 14,
      discount_percentage: 25,
      custom_reward_label: null,
      start_date: null,
      expiration_date: null,
      max_redemptions: null,
      new_users_only: false,
      is_active: true,
    });

    const redeemRes = await redeemPromoCodeServer({
      userId: discountUserId,
      rawCode: "save25",
    });
    expect(redeemRes.ok).toBe(true);

    const activeDiscount = await getActiveUserDiscountPromoServer(discountUserId);
    expect(activeDiscount?.promoCode).toBe("SAVE25");
    expect(activeDiscount?.discountPercentage).toBe(25);
    expect(computeDiscountedUgxPrice(12000, activeDiscount!.discountPercentage)).toBe(9000);

    // Once MarzPay confirms payment, discount is marked applied and no longer reusable
    await markDiscountPromoAppliedServer(activeDiscount!.redemptionId);
    const afterApply = await getActiveUserDiscountPromoServer(discountUserId);
    expect(afterApply).toBeNull();
  });
});
