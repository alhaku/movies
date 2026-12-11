import { describe, expect, it } from "vitest";
import { FREE_PREVIEW_SECONDS, durationToDays, nextPreviewUsage, remainingDays } from "./subscription-rules";

const now = new Date("2026-01-01T00:00:00Z");
describe("access rules", () => {
  it("free preview never exceeds 30 minutes", () => {
    expect(FREE_PREVIEW_SECONDS).toBe(1800);
    expect(nextPreviewUsage(1795, new Date(now.getTime() - 10_000), now)).toBe(1800);
  });
  it("one heartbeat can add at most 15 seconds even after a long gap", () => {
    expect(nextPreviewUsage(0, new Date(now.getTime() - 600_000), now)).toBe(15);
  });
  it("first heartbeat adds nothing", () => {
    expect(nextPreviewUsage(30, null, now)).toBe(30);
  });
  it("cancelled sub with 6.2 days left shows 7 days", () => {
    expect(remainingDays(new Date(now.getTime() + 6.2 * 864e5), now)).toBe(7);
  });
  it("expired sub shows 0 days", () => {
    expect(remainingDays(new Date(now.getTime() - 1000), now)).toBe(0);
  });
  it("plan durations convert to days", () => {
    expect(durationToDays(2, "weeks")).toBe(14);
    expect(durationToDays(1, "years")).toBe(365);
    expect(durationToDays(3, "months")).toBe(90);
  });
});
