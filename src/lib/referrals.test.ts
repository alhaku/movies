import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  buildReferralLink,
  buildWhatsAppShareUrl,
  computeReferralBalances,
  DEFAULT_REFERRAL_SETTINGS,
  evaluateReferralRewardEligibility,
  maskReferredUserLabel,
  normalizeReferralCode,
  validateWithdrawalRequest,
} from "./referral-rules";
import {
  _resetReferralSchemaCacheForTests,
  adminUpdateReferralRewardServer,
  adminUpdateWithdrawalServer,
  ensureReferralSchema,
  getAdminReferralsDataServer,
  getOrCreateUserReferralCode,
  getReferralSettings,
  getUserReferralDashboard,
  processReferralRewardForSubscription,
  REFERRAL_SETUP_SQL,
  registerReferralAttribution,
  requestReferralWithdrawalServer,
  REQUIRED_REFERRAL_TABLES,
  syncReferralSchemaServer,
  updateReferralSettingsServer,
  validateReferralCodePublic,
} from "./referrals.server";

describe("Refer & Earn pure rules & anti-fraud helpers", () => {
  it("normalizes codes, builds referral & WhatsApp share URLs, and masks referred user PII", () => {
    expect(normalizeReferralCode(" yusy-2026! ")).toBe("YUSY2026");
    expect(buildReferralLink("https://moviestream.uk/", "YUSY2026")).toBe(
      "https://moviestream.uk/register?ref=YUSY2026",
    );
    const wa = buildWhatsAppShareUrl("https://moviestream.uk/register?ref=YUSY2026", 500);
    expect(wa).toContain("https://wa.me/?text=");
    expect(decodeURIComponent(wa)).toContain("YUSY2026");

    const masked = maskReferredUserLabel("Sarah Kaggwa", "12345678-abcd-ef00");
    expect(masked).not.toContain("Kaggwa");
    expect(masked).toBe("Sa*** K.");
  });

  it("enforces reward eligibility rules (confirmed payment, first subscription, campaign window, qualifying plans)", () => {
    const base = {
      settings: { ...DEFAULT_REFERRAL_SETTINGS, reward_amount: 500 },
      referrerUserId: "user-a",
      referredUserId: "user-b",
      planId: "plan-monthly",
      planCode: "monthly",
      paymentConfirmed: true,
      existingRewardCountForReferredUser: 0,
      existingRewardForSubscription: false,
      now: new Date("2026-11-23T12:00:00Z"),
    };

    expect(evaluateReferralRewardEligibility(base)).toEqual({
      eligible: true,
      reason: "ok",
      rewardAmount: 500,
      initialStatus: "approved",
    });

    expect(
      evaluateReferralRewardEligibility({ ...base, paymentConfirmed: false }).eligible,
    ).toBe(false);

    expect(
      evaluateReferralRewardEligibility({ ...base, existingRewardCountForReferredUser: 1 }).eligible,
    ).toBe(false);

    expect(
      evaluateReferralRewardEligibility({
        ...base,
        settings: { ...base.settings, qualifying_subscription_plans: ["yearly"] },
      }).eligible,
    ).toBe(false);

    expect(
      evaluateReferralRewardEligibility({
        ...base,
        settings: { ...base.settings, manual_review_required: true },
      }),
    ).toEqual({
      eligible: true,
      reason: "ok",
      rewardAmount: 500,
      initialStatus: "pending",
    });
  });

  it("validates withdrawal amounts, balances, MTN/Airtel Uganda phone numbers, and duplicate pending guard", () => {
    const settings = { ...DEFAULT_REFERRAL_SETTINGS, minimum_withdrawal: 2000 };

    expect(
      validateWithdrawalRequest({
        settings,
        availableBalance: 2500,
        amount: 2000,
        paymentNetwork: "MTN Mobile Money",
        phoneNumber: "0772123456",
        hasActivePendingWithdrawal: false,
      }).ok,
    ).toBe(true);

    expect(
      validateWithdrawalRequest({
        settings,
        availableBalance: 1500,
        amount: 1500,
        paymentNetwork: "Airtel Money",
        phoneNumber: "+256752123456",
        hasActivePendingWithdrawal: false,
      }).ok,
    ).toBe(false);

    expect(
      validateWithdrawalRequest({
        settings,
        availableBalance: 5000,
        amount: 2500,
        paymentNetwork: "MTN Mobile Money",
        phoneNumber: "0772123456",
        hasActivePendingWithdrawal: true,
      }).ok,
    ).toBe(false);

    const summary = computeReferralBalances(
      [
        { amount: 500, status: "approved" },
        { amount: 500, status: "pending" },
      ],
      [{ amount: 300, status: "pending" }],
    );
    expect(summary.totalEarned).toBe(500);
    expect(summary.pendingRewards).toBe(500);
    expect(summary.reservedWithdrawals).toBe(300);
    expect(summary.availableBalance).toBe(200);
  });
});

describe("Refer & Earn end-to-end server workflows", () => {
  const adminUserId = crypto.randomUUID();
  const userA = crypto.randomUUID();
  const userB = crypto.randomUUID();
  const userC = crypto.randomUUID();
  const userD = crypto.randomUUID();
  const oldExistingUser = crypto.randomUUID();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabaseAdmin as any;

  beforeAll(async () => {
    const nowIso = new Date().toISOString();
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();

    await db.from("profiles").insert([
      {
        id: adminUserId,
        email: "admin-ref@moviestream.ug",
        full_name: "Super Admin",
        phone: "+256770000001",
        created_at: nowIso,
      },
      {
        id: userA,
        email: "yusuf@moviestream.ug",
        full_name: "Yusuf Kato",
        phone: "+256772111001",
        created_at: nowIso,
      },
      {
        id: userB,
        email: "sarah@moviestream.ug",
        full_name: "Sarah Namukasa",
        phone: "+256752111002",
        created_at: nowIso,
      },
      {
        id: userC,
        email: "david@moviestream.ug",
        full_name: "David Okello",
        phone: "+256782111003",
        created_at: nowIso,
      },
      {
        id: userD,
        email: "grace@moviestream.ug",
        full_name: "Grace Akello",
        phone: "+256702111004",
        created_at: nowIso,
      },
      {
        id: oldExistingUser,
        email: "veteran@moviestream.ug",
        full_name: "Old Member",
        phone: "+256772999888",
        created_at: tenDaysAgo,
      },
    ]);
  });

  it("1-6. generates code, attributes new signup, issues UGX 500 ONLY on confirmed subscription, blocks duplicates/failed/self-referrals, and completes withdrawal lifecycle", async () => {
    // 1. User A receives unique referral code
    const codeRow = await getOrCreateUserReferralCode(userA);
    expect(codeRow.referral_code.length).toBeGreaterThanOrEqual(6);
    const sameCode = await getOrCreateUserReferralCode(userA);
    expect(sameCode.referral_code).toBe(codeRow.referral_code);

    const validation = await validateReferralCodePublic(codeRow.referral_code);
    expect(validation.valid).toBe(true);
    expect(validation.rewardAmount).toBe(500);

    // 9a. Anti-fraud: self-referral blocked
    const selfRef = await registerReferralAttribution({
      referredUserId: userA,
      referralCode: codeRow.referral_code,
    });
    expect(selfRef.ok).toBe(false);
    expect(selfRef.reason).toBe("self-referral-blocked");

    // 9b. Anti-fraud: existing old account blocked from claiming referral late
    const oldRef = await registerReferralAttribution({
      referredUserId: oldExistingUser,
      referralCode: codeRow.referral_code,
    });
    expect(oldRef.ok).toBe(false);
    expect(oldRef.reason).toBe("existing-account-too-old");

    // 2. User B registers using User A's referral code (no reward yet!)
    const attrB = await registerReferralAttribution({
      referredUserId: userB,
      referralCode: codeRow.referral_code,
      referredEmail: "sarah@moviestream.ug",
      referredPhone: "+256752111002",
    });
    expect(attrB.ok).toBe(true);

    const dashBeforePay = await getUserReferralDashboard(userA, "https://moviestream.uk");
    expect(dashBeforePay.stats.totalReferrals).toBe(1);
    expect(dashBeforePay.stats.successfulSubscriptions).toBe(0);
    expect(dashBeforePay.stats.totalEarned).toBe(0);

    // 8. Failed / pending payment generates ZERO reward
    const failedPayId = crypto.randomUUID();
    const failedSubId = crypto.randomUUID();
    await db.from("payments").insert({
      id: failedPayId,
      user_id: userB,
      amount_ugx: 12000,
      status: "failed",
      created_at: new Date().toISOString(),
    });
    const failedReward = await processReferralRewardForSubscription({
      referredUserId: userB,
      subscriptionId: failedSubId,
      paymentId: failedPayId,
      planId: "plan-monthly",
      planCode: "monthly",
      paymentStatus: "failed",
    });
    expect(failedReward.issued).toBe(false);

    // 3. Confirmed subscription payment -> User A earns UGX 500
    const confirmedPayId = crypto.randomUUID();
    const confirmedSubId = crypto.randomUUID();
    await db.from("payments").insert({
      id: confirmedPayId,
      user_id: userB,
      amount_ugx: 12000,
      status: "successful",
      created_at: new Date().toISOString(),
    });

    const issuedB = await processReferralRewardForSubscription({
      referredUserId: userB,
      subscriptionId: confirmedSubId,
      paymentId: confirmedPayId,
      planId: "plan-monthly",
      planCode: "monthly",
      paymentStatus: "successful",
    });
    expect(issuedB.issued).toBe(true);
    expect(issuedB.amount).toBe(500);

    // 7. Duplicate callback / renewal for same referred user blocked (first-subscription-only)
    const dupSameSub = await processReferralRewardForSubscription({
      referredUserId: userB,
      subscriptionId: confirmedSubId,
      paymentId: confirmedPayId,
      planId: "plan-monthly",
      planCode: "monthly",
      paymentStatus: "successful",
    });
    expect(dupSameSub.issued).toBe(false);

    const secondPayId = crypto.randomUUID();
    const secondSubId = crypto.randomUUID();
    await db.from("payments").insert({
      id: secondPayId,
      user_id: userB,
      amount_ugx: 12000,
      status: "successful",
      created_at: new Date().toISOString(),
    });
    const renewalAttempt = await processReferralRewardForSubscription({
      referredUserId: userB,
      subscriptionId: secondSubId,
      paymentId: secondPayId,
      planId: "plan-monthly",
      planCode: "monthly",
      paymentStatus: "successful",
    });
    expect(renewalAttempt.issued).toBe(false);

    // 4. Dashboard displays earnings and masks User B's PII
    const dashAfterB = await getUserReferralDashboard(userA, "https://moviestream.uk");
    expect(dashAfterB.stats.successfulSubscriptions).toBe(1);
    expect(dashAfterB.stats.totalEarned).toBe(500);
    expect(dashAfterB.stats.availableBalance).toBe(500);
    expect(dashAfterB.history[0]?.referredUserLabel).not.toContain("sarah@moviestream.ug");
    expect(dashAfterB.history[0]?.referredUserLabel).not.toContain("Namukasa");

    // 5. Lower minimum withdrawal to 500 via Admin settings, then User A requests MTN MoMo withdrawal
    await updateReferralSettingsServer(adminUserId, { minimum_withdrawal: 500 });
    const updatedSettings = await getReferralSettings();
    expect(updatedSettings.minimum_withdrawal).toBe(500);

    const wdRes = await requestReferralWithdrawalServer({
      userId: userA,
      amount: 500,
      paymentNetwork: "MTN Mobile Money",
      phoneNumber: "0772111001",
    });
    expect(wdRes.withdrawal.status).toBe("pending");
    expect(wdRes.availableBalanceAfter).toBe(0);

    // Duplicate pending withdrawal blocked
    await expect(
      requestReferralWithdrawalServer({
        userId: userA,
        amount: 500,
        paymentNetwork: "MTN Mobile Money",
        phoneNumber: "0772111001",
      }),
    ).rejects.toThrow();

    // 6. Admin approves -> processing -> paid with MoMo reference
    await adminUpdateWithdrawalServer({
      adminUserId,
      withdrawalId: wdRes.withdrawal.id,
      status: "approved",
    });
    await adminUpdateWithdrawalServer({
      adminUserId,
      withdrawalId: wdRes.withdrawal.id,
      status: "processing",
    });
    const paidWd = await adminUpdateWithdrawalServer({
      adminUserId,
      withdrawalId: wdRes.withdrawal.id,
      status: "paid",
      transactionReference: "MOMO-UG-20261123",
    });
    expect(paidWd.status).toBe("paid");
    expect(paidWd.transaction_reference).toBe("MOMO-UG-20261123");

    // 10. Admin reverses a fraudulent reward & rejects a withdrawal returning funds to balance
    await registerReferralAttribution({
      referredUserId: userC,
      referralCode: codeRow.referral_code,
    });
    const payC = crypto.randomUUID();
    const subC = crypto.randomUUID();
    await db.from("payments").insert({
      id: payC,
      user_id: userC,
      amount_ugx: 12000,
      status: "successful",
      created_at: new Date().toISOString(),
    });
    const rewardC = await processReferralRewardForSubscription({
      referredUserId: userC,
      subscriptionId: subC,
      paymentId: payC,
      planId: "plan-monthly",
      planCode: "monthly",
      paymentStatus: "successful",
    });
    expect(rewardC.issued).toBe(true);

    // Request withdrawal of User C's reward, then admin rejects -> balance returns to 500
    const wd2 = await requestReferralWithdrawalServer({
      userId: userA,
      amount: 500,
      paymentNetwork: "Airtel Money",
      phoneNumber: "0752999888",
    });
    await adminUpdateWithdrawalServer({
      adminUserId,
      withdrawalId: wd2.withdrawal.id,
      status: "rejected",
      adminNotes: "Incorrect Airtel number provided",
    });
    const afterReject = await getUserReferralDashboard(userA, "https://moviestream.uk");
    expect(afterReject.stats.availableBalance).toBe(500);

    // Reverse reward C with required reason -> balance drops back to 0 and audit log recorded
    await expect(
      adminUpdateReferralRewardServer({
        adminUserId,
        rewardId: rewardC.rewardId!,
        action: "reverse",
        reason: "",
      }),
    ).rejects.toThrow();

    await adminUpdateReferralRewardServer({
      adminUserId,
      rewardId: rewardC.rewardId!,
      action: "reverse",
      reason: "Chargeback on friend payment",
    });

    const afterReverse = await getUserReferralDashboard(userA, "https://moviestream.uk");
    expect(afterReverse.stats.availableBalance).toBe(0);

    const adminData = await getAdminReferralsDataServer();
    expect(adminData.analytics.totalRegisteredReferrals).toBeGreaterThanOrEqual(2);
    expect(adminData.auditLogs.length).toBeGreaterThanOrEqual(5);

    // Also verify User D with disabled program cannot attribute
    await updateReferralSettingsServer(adminUserId, { is_enabled: false });
    const disabledAttr = await registerReferralAttribution({
      referredUserId: userD,
      referralCode: codeRow.referral_code,
    });
    expect(disabledAttr.ok).toBe(false);
    expect(disabledAttr.reason).toBe("program-disabled");

    // Restore default settings for cleanliness
    await updateReferralSettingsServer(adminUserId, {
      is_enabled: true,
      minimum_withdrawal: 2000,
    });
  });

  it("verifies idempotent referral SQL DDL, PostgREST schema reload, and force-sync recovery", async () => {
    for (const table of REQUIRED_REFERRAL_TABLES) {
      expect(REFERRAL_SETUP_SQL).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
      expect(REFERRAL_SETUP_SQL).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
    }
    expect(REFERRAL_SETUP_SQL).toContain("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
    expect(REFERRAL_SETUP_SQL).toContain("ADD COLUMN IF NOT EXISTS manual_review_required");
    expect(REFERRAL_SETUP_SQL).toContain("NOTIFY pgrst, 'reload schema';");

    _resetReferralSchemaCacheForTests();
    const ready = await ensureReferralSchema({ force: true });
    expect(ready).toBe(true);

    const syncRes = await syncReferralSchemaServer(adminUserId);
    expect(syncRes.tablesReady).toBe(true);
    expect(syncRes.missingTables).toEqual([]);
    expect(syncRes.syncError).toBeNull();
  });
});
