import { describe, expect, it } from "vitest";
import { computeSubscriptionPeriod, isSubscriptionActive, mapMarzPayStatus, normaliseUgPhone } from "./subscription-rules";

const now = new Date("2026-01-01T00:00:00Z");

describe("subscription rules", () => {
  it("weekly plan gives 7 days from now when no active access", () => {
    const { expiresAt } = computeSubscriptionPeriod(null, now, 7);
    expect(expiresAt.toISOString()).toBe("2026-01-08T00:00:00.000Z");
  });
  it("monthly plan gives 30 days", () => {
    expect(computeSubscriptionPeriod(null, now, 30).expiresAt.toISOString()).toBe("2026-01-31T00:00:00.000Z");
  });
  it("renewal while active extends from current expiry", () => {
    const current = new Date("2026-01-05T00:00:00Z");
    const { startsAt, expiresAt } = computeSubscriptionPeriod(current, now, 7);
    expect(startsAt.toISOString()).toBe("2026-01-05T00:00:00.000Z");
    expect(expiresAt.toISOString()).toBe("2026-01-12T00:00:00.000Z");
  });
  it("expired access starts fresh from now", () => {
    const { startsAt } = computeSubscriptionPeriod(new Date("2025-12-01T00:00:00Z"), now, 365);
    expect(startsAt.toISOString()).toBe(now.toISOString());
  });
  it("expiry in the past is not active", () => {
    expect(isSubscriptionActive("2025-12-31T23:59:59Z", now)).toBe(false);
    expect(isSubscriptionActive("2026-01-02T00:00:00Z", now)).toBe(true);
  });
  it("only confirmed MarzPay statuses count as successful", () => {
    expect(mapMarzPayStatus("successful")).toBe("successful");
    expect(mapMarzPayStatus("failed")).toBe("failed");
    expect(mapMarzPayStatus("sandbox")).toBe("pending");
    expect(mapMarzPayStatus("processing")).toBe("pending");
  });
  it("normalises Ugandan phone numbers", () => {
    expect(normaliseUgPhone("0772 123456")).toBe("+256772123456");
    expect(normaliseUgPhone("+256 701 234 567")).toBe("+256701234567");
    expect(normaliseUgPhone("+256 0772 123456")).toBe("+256772123456");
    expect(normaliseUgPhone("12345")).toBeNull();
  });
});
