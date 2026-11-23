import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalSupabaseClient } from "@/integrations/supabase/local-client";
import {
  GLOBAL_FREE_PREVIEW_KEY,
  checkFreePreviewPlaybackAllowed,
  clearPreviewGateCache,
  getRemainingPreviewSeconds,
  hasPremiumAccess,
  recordPreviewBeat,
  verifyActiveSubscription,
} from "./access.server";
import { FREE_PREVIEW_SECONDS } from "./subscription-rules";
import { signPlaybackTicket, verifyPlaybackTicket } from "@/routes/api/yocinema/play";

const TEST_DB_FILE = path.join("/tmp", "moviestream-viewing-restriction-test-db.json");

function createTestAdmin() {
  return createLocalSupabaseClient() as unknown as Parameters<typeof verifyActiveSubscription>[0];
}

describe("MovieStream subscription-based viewing restriction", () => {
  const originalDbFile = process.env["MOVIESTREAM_LOCAL_DB_FILE"];

  beforeEach(() => {
    process.env["MOVIESTREAM_LOCAL_DB_FILE"] = TEST_DB_FILE;
    if (fs.existsSync(TEST_DB_FILE)) fs.unlinkSync(TEST_DB_FILE);
    clearPreviewGateCache();
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DB_FILE)) fs.unlinkSync(TEST_DB_FILE);
    if (originalDbFile === undefined) delete process.env["MOVIESTREAM_LOCAL_DB_FILE"];
    else process.env["MOVIESTREAM_LOCAL_DB_FILE"] = originalDbFile;
  });

  it("1. New user without a subscription gets 120s and stops at 2 minutes", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001001";
    const t0 = new Date("2026-06-01T12:00:00Z");

    const access = await verifyActiveSubscription(admin, userId, t0);
    expect(access.hasUnlimitedAccess).toBe(false);
    expect(access.reason).toBe("none");
    expect(await getRemainingPreviewSeconds(admin, userId, t0)).toBe(FREE_PREVIEW_SECONDS);

    // Playback begins -> countdown starts at t0 (0 seconds consumed yet)
    const start = await recordPreviewBeat(admin, userId, "start", t0);
    expect(start).toEqual({ remaining: 120, unlimited: false });

    // Simulate 12 heartbeats of 10 seconds each (= 120 seconds total)
    let latest = start;
    for (let i = 1; i <= 12; i++) {
      latest = await recordPreviewBeat(admin, userId, "tick", new Date(t0.getTime() + i * 10_000));
    }
    expect(latest).toEqual({ remaining: 0, unlimited: false });
    expect(await getRemainingPreviewSeconds(admin, userId, new Date(t0.getTime() + 125_000))).toBe(0);
  });

  it("2. Existing user without a confirmed payment stays restricted to 2 minutes", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001002";
    const paymentId = "00000000-0000-4000-8000-000000002002";
    const now = new Date("2026-06-01T12:00:00Z");

    // Payment is still pending (never confirmed by MarzPay)
    await admin.from("payments").insert({
      id: paymentId,
      user_id: userId,
      plan_id: "plan-monthly",
      amount_ugx: 12000,
      phone: "+256772123456",
      status: "pending",
    });
    await admin.from("subscriptions").insert({
      user_id: userId,
      plan_id: "plan-monthly",
      plan_name: "Monthly",
      payment_id: paymentId,
      starts_at: new Date(now.getTime() - 60_000).toISOString(),
      expires_at: new Date(now.getTime() + 30 * 86400_000).toISOString(),
    });

    const access = await verifyActiveSubscription(admin, userId, now);
    expect(access.hasUnlimitedAccess).toBe(false);
    expect(access.reason).toBe("unconfirmed-payment");
    expect(access.paymentConfirmed).toBe(false);
    expect(await hasPremiumAccess(admin, userId, now)).toBe(false);
  });

  it("3. Active subscriber with confirmed payment gets unlimited streaming (including cancelled-until-expiry)", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001003";
    const cancelledUserId = "00000000-0000-4000-8000-000000001033";
    const pay1 = "00000000-0000-4000-8000-000000002003";
    const pay2 = "00000000-0000-4000-8000-000000002033";
    const now = new Date("2026-06-01T12:00:00Z");

    await admin.from("payments").insert([
      { id: pay1, user_id: userId, plan_id: "plan-monthly", amount_ugx: 12000, phone: "+256772111111", status: "successful" },
      { id: pay2, user_id: cancelledUserId, plan_id: "plan-weekly", amount_ugx: 3000, phone: "+256772222222", status: "successful" },
    ]);
    await admin.from("subscriptions").insert([
      {
        user_id: userId,
        plan_id: "plan-monthly",
        plan_name: "Monthly",
        payment_id: pay1,
        starts_at: new Date(now.getTime() - 3600_000).toISOString(),
        expires_at: new Date(now.getTime() + 29 * 86400_000).toISOString(),
      },
      {
        user_id: cancelledUserId,
        plan_id: "plan-weekly",
        plan_name: "Weekly",
        payment_id: pay2,
        starts_at: new Date(now.getTime() - 3600_000).toISOString(),
        expires_at: new Date(now.getTime() + 5 * 86400_000).toISOString(),
        cancelled_at: new Date(now.getTime() - 600_000).toISOString(),
      },
    ]);

    const activeAccess = await verifyActiveSubscription(admin, userId, now);
    expect(activeAccess.hasUnlimitedAccess).toBe(true);
    expect(activeAccess.reason).toBe("active");
    expect(activeAccess.paymentConfirmed).toBe(true);

    const beatRes = await recordPreviewBeat(admin, userId, "tick", now);
    expect(beatRes.unlimited).toBe(true);

    // Cancelled subscription keeps unlimited access until original expires_at
    const cancelledAccess = await verifyActiveSubscription(admin, cancelledUserId, now);
    expect(cancelledAccess.hasUnlimitedAccess).toBe(true);
    expect(cancelledAccess.reason).toBe("active");
  });

  it("4. Expired subscription automatically reverts user to the 2-minute restriction", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001004";
    const payId = "00000000-0000-4000-8000-000000002004";
    const now = new Date("2026-06-10T12:00:00Z");

    await admin.from("payments").insert({
      id: payId,
      user_id: userId,
      plan_id: "plan-weekly",
      amount_ugx: 3000,
      phone: "+256772333333",
      status: "successful",
    });
    await admin.from("subscriptions").insert({
      user_id: userId,
      plan_id: "plan-weekly",
      plan_name: "Weekly",
      payment_id: payId,
      starts_at: new Date("2026-06-01T12:00:00Z").toISOString(),
      expires_at: new Date("2026-06-08T12:00:00Z").toISOString(),
    });

    const access = await verifyActiveSubscription(admin, userId, now);
    expect(access.hasUnlimitedAccess).toBe(false);
    expect(access.reason).toBe("expired");
    expect(await getRemainingPreviewSeconds(admin, userId, now)).toBe(FREE_PREVIEW_SECONDS);

    const beat1 = await recordPreviewBeat(admin, userId, "start", now);
    const beat2 = await recordPreviewBeat(admin, userId, "tick", new Date(now.getTime() + 10_000));
    expect(beat1.remaining).toBe(120);
    expect(beat2.remaining).toBe(110);
    expect(beat2.unlimited).toBe(false);
  });

  it("5. Refreshing the page or closing the browser cannot reset viewing allowance", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001005";
    const t0 = new Date("2026-06-01T12:00:00Z");

    // Watch for 50 seconds
    await recordPreviewBeat(admin, userId, "start", t0);
    for (let i = 1; i <= 5; i++) {
      await recordPreviewBeat(admin, userId, "tick", new Date(t0.getTime() + i * 10_000));
    }

    // User hard-refreshes 8 seconds later WITHOUT clicking pause
    const refreshTime = new Date(t0.getTime() + 58_000);
    // Server accounts for the un-paused 8s elapsed since last_beat_at
    expect(await getRemainingPreviewSeconds(admin, userId, refreshTime)).toBe(62);

    // Resuming playback after reload continues counting down from 62s, never resets to 120s
    const afterReload = await recordPreviewBeat(admin, userId, "start", refreshTime);
    expect(afterReload.remaining).toBe(62);

    // Pausing freezes the timer while paused
    const pauseTime = new Date(refreshTime.getTime() + 10_000);
    const paused = await recordPreviewBeat(admin, userId, "pause", pauseTime);
    expect(paused.remaining).toBe(52);

    // Reopening browser 10 minutes later preserves the exact 52s remaining (neither reset nor burned while paused)
    const reopenTime = new Date(pauseTime.getTime() + 600_000);
    expect(await getRemainingPreviewSeconds(admin, userId, reopenTime)).toBe(52);
  });

  it("6. Switching movies or episodes shares the single account-wide 2-minute allowance", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001006";
    const t0 = new Date("2026-06-01T12:00:00Z");

    // Watch Movie A for 70 seconds
    await recordPreviewBeat(admin, userId, "start", t0);
    for (let i = 1; i <= 7; i++) {
      await recordPreviewBeat(admin, userId, "tick", new Date(t0.getTime() + i * 10_000));
    }
    await recordPreviewBeat(admin, userId, "pause", new Date(t0.getTime() + 70_000));

    // Switch to Movie B / Episode 1: only 50 seconds left across the account
    expect(await getRemainingPreviewSeconds(admin, userId, new Date(t0.getTime() + 75_000))).toBe(50);

    // Watch Movie B for 50 seconds -> hits 0 remaining
    const tB = new Date(t0.getTime() + 80_000);
    await recordPreviewBeat(admin, userId, "start", tB);
    for (let i = 1; i <= 5; i++) {
      await recordPreviewBeat(admin, userId, "tick", new Date(tB.getTime() + i * 10_000));
    }
    expect(await getRemainingPreviewSeconds(admin, userId, new Date(tB.getTime() + 55_000))).toBe(0);

    // Verify stored under the single global account key
    const { data: rows } = await admin.from("free_previews").select("content_key, seconds_used").eq("user_id", userId);
    expect(rows).toHaveLength(1);
    expect(rows?.[0]?.content_key).toBe(GLOBAL_FREE_PREVIEW_KEY);
    expect(rows?.[0]?.seconds_used).toBe(FREE_PREVIEW_SECONDS);
  });

  it("7. Subscribing after exhausting the 2-minute preview unlocks unlimited streaming immediately", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001007";
    const payId = "00000000-0000-4000-8000-000000002007";
    const t0 = new Date("2026-06-01T12:00:00Z");

    // Exhaust the full 120s free preview
    await admin.from("free_previews").insert({
      user_id: userId,
      content_key: GLOBAL_FREE_PREVIEW_KEY,
      seconds_used: FREE_PREVIEW_SECONDS,
      last_beat_at: null,
    });
    expect(await getRemainingPreviewSeconds(admin, userId, t0)).toBe(0);
    expect((await verifyActiveSubscription(admin, userId, t0)).hasUnlimitedAccess).toBe(false);

    // MarzPay confirms payment & creates subscription
    await admin.from("payments").insert({
      id: payId,
      user_id: userId,
      plan_id: "plan-yearly",
      amount_ugx: 100000,
      phone: "+256772444444",
      status: "successful",
    });
    await admin.from("subscriptions").insert({
      user_id: userId,
      plan_id: "plan-yearly",
      plan_name: "Yearly",
      payment_id: payId,
      starts_at: t0.toISOString(),
      expires_at: new Date(t0.getTime() + 365 * 86400_000).toISOString(),
    });

    // Unlimited access is granted immediately with no restriction
    const access = await verifyActiveSubscription(admin, userId, t0);
    expect(access.hasUnlimitedAccess).toBe(true);
    expect(access.reason).toBe("active");
    const beat = await recordPreviewBeat(admin, userId, "tick", t0);
    expect(beat.unlimited).toBe(true);
  });

  it("8. Free-preview playback tickets carry userId/isFreePreview and reject tampering or expiry", () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const ticket = signPlaybackTicket({
      yocinemaId: "yo_123",
      userId: "00000000-0000-4000-8000-000000001008",
      isFreePreview: true,
      exp,
    });

    const verified = verifyPlaybackTicket(ticket);
    expect(verified).toMatchObject({
      yocinemaId: "yo_123",
      userId: "00000000-0000-4000-8000-000000001008",
      isFreePreview: true,
      exp,
    });

    // Tampering with payload invalidates HMAC signature
    const [, sig] = ticket.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ yocinemaId: "yo_123", isFreePreview: false, exp }),
    ).toString("base64url");
    expect(verifyPlaybackTicket(`${forgedPayload}.${sig}`)).toBeNull();

    // Expired ticket is rejected
    const expired = signPlaybackTicket({
      yocinemaId: "yo_123",
      userId: "00000000-0000-4000-8000-000000001008",
      isFreePreview: true,
      exp: Math.floor(Date.now() / 1000) - 5,
    });
    expect(verifyPlaybackTicket(expired)).toBeNull();
  });

  it("9. Startup Range burst gate coalesces DB checks only with >10s safety margin and never bypasses cutoff", async () => {
    const admin = createTestAdmin();
    const userId = "00000000-0000-4000-8000-000000001009";

    // New user (120s left) -> allowed and coalesced briefly for rapid MP4 startup Range requests
    const first = await checkFreePreviewPlaybackAllowed(admin, userId);
    expect(first).toMatchObject({ allowed: true, unlimited: false, remaining: 120 });

    // Once user reaches <= 10s remaining via heartbeat, cache is immediately invalidated
    await admin.from("free_previews").upsert(
      {
        user_id: userId,
        content_key: GLOBAL_FREE_PREVIEW_KEY,
        seconds_used: FREE_PREVIEW_SECONDS - 5,
        last_beat_at: null,
      },
      { onConflict: "user_id,content_key" },
    );
    await recordPreviewBeat(admin, userId, "pause", new Date());

    const low = await checkFreePreviewPlaybackAllowed(admin, userId);
    expect(low).toMatchObject({ allowed: true, unlimited: false, remaining: 5 });

    // Exhausting those last 5 seconds blocks immediately on the very next Range check (never cached)
    await admin.from("free_previews").upsert(
      {
        user_id: userId,
        content_key: GLOBAL_FREE_PREVIEW_KEY,
        seconds_used: FREE_PREVIEW_SECONDS,
        last_beat_at: null,
      },
      { onConflict: "user_id,content_key" },
    );
    const blocked = await checkFreePreviewPlaybackAllowed(admin, userId);
    expect(blocked).toMatchObject({ allowed: false, unlimited: false, remaining: 0 });
  });
});
