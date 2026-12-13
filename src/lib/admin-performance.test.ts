import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  aggregateOverviewStats,
  buildPaginatedResult,
  normalizePagination,
  sanitizePostgrestSearch,
} from "./admin-pagination";

const rpcMock = vi.fn();
const getUserByIdMock = vi.fn();

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    auth: {
      admin: {
        getUserById: (...args: unknown[]) => getUserByIdMock(...args),
      },
    },
  },
}));

vi.mock("./supabase-url.server", () => ({
  resolveServerSupabaseConfig: () => ({
    url: "https://example.supabase.co",
    publishableKey: "sb_publishable_test_key",
  }),
}));

describe("admin-pagination helpers", () => {
  it("normalizes page and pageSize with safe bounds and range offsets", () => {
    expect(normalizePagination()).toEqual({ page: 1, pageSize: 25, from: 0, to: 24 });
    expect(normalizePagination(3, 20)).toEqual({ page: 3, pageSize: 20, from: 40, to: 59 });
    expect(normalizePagination(-5, 999)).toEqual({ page: 1, pageSize: 100, from: 0, to: 99 });
    expect(normalizePagination(Number.NaN, 0)).toEqual({ page: 1, pageSize: 1, from: 0, to: 0 });
  });

  it("builds paginated metadata and clamps page to totalPages", () => {
    expect(buildPaginatedResult(["a", "b"], 50, 2, 25)).toEqual({
      items: ["a", "b"],
      total: 50,
      page: 2,
      pageSize: 25,
      totalPages: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });

    expect(buildPaginatedResult([], 0, 5, 25)).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    });
  });

  it("sanitizes PostgREST filter syntax characters from search input", () => {
    expect(sanitizePostgrestSearch("  john,email.eq.admin(test)%_*\\'\"`  ")).toBe(
      "john email.eq.admin test",
    );
    expect(sanitizePostgrestSearch("   ")).toBe("");
    expect(sanitizePostgrestSearch("a".repeat(200)).length).toBe(120);
  });

  it("aggregates overview subscriptions, total revenue, and 14-day buckets in a single pass", () => {
    const nowMs = Date.parse("2026-12-09T12:00:00.000Z");
    const summary = aggregateOverviewStats({
      nowMs,
      windowDays: 3,
      subscriptions: [
        // User 1 has an expired older sub and an active newer sub -> counted once as active
        { user_id: "u1", expires_at: "2026-11-01T00:00:00.000Z" },
        { user_id: "u1", expires_at: "2027-01-01T00:00:00.000Z" },
        // User 2 only has expired sub -> expired
        { user_id: "u2", expires_at: "2026-12-01T00:00:00.000Z" },
      ],
      confirmedPayments: [
        // Outside 3-day window still counts in lifetime revenue
        { amount_ugx: 10000, created_at: "2026-10-01T08:00:00.000Z" },
        { amount_ugx: 5000, created_at: "2026-12-07T09:00:00.000Z" },
        { amount_ugx: "7500", created_at: "2026-12-09T10:00:00.000Z" },
      ],
      recentSignupTimestamps: [
        { created_at: "2026-12-07T11:00:00.000Z" },
        { created_at: "2026-12-09T01:00:00.000Z" },
        { created_at: "2026-12-09T05:00:00.000Z" },
      ],
    });

    expect(summary.active).toBe(1);
    expect(summary.expired).toBe(1);
    expect(summary.revenue).toBe(22500);
    expect(summary.days).toEqual([
      { day: "12-07", revenue: 5000, signups: 1 },
      { day: "12-08", revenue: 0, signups: 0 },
      { day: "12-09", revenue: 7500, signups: 2 },
    ]);
  });
});

describe("admin-auth.server caching and live AAL2 enforcement", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const mod = await import("./admin-auth.server");
    mod.invalidateAdminAuthCache();
  });

  afterEach(async () => {
    const mod = await import("./admin-auth.server");
    mod.invalidateAdminAuthCache();
  });

  it("caches and deduplicates admin role/MFA lookups while evaluating JWT AAL live", async () => {
    rpcMock.mockResolvedValue({ data: true, error: null });
    getUserByIdMock.mockResolvedValue({
      data: { user: { factors: [{ status: "verified" }] } },
    });

    const { inspectAdminSession, invalidateAdminAuthCache } = await import("./admin-auth.server");

    // Concurrent calls for same admin should deduplicate to a single RPC + getUserById
    const [first, second] = await Promise.all([
      inspectAdminSession({ userId: "admin-1", claims: { email: "a@test.com", aal: "aal1" } }),
      inspectAdminSession({ userId: "admin-1", claims: { email: "a@test.com", aal: "aal1" } }),
    ]);

    expect(first.isAdmin).toBe(true);
    expect(first.mfaRequired).toBe(true);
    expect(second.mfaRequired).toBe(true);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(getUserByIdMock).toHaveBeenCalledTimes(1);

    // Upgraded AAL2 JWT uses cached role/MFA metadata but evaluates AAL2 live -> mfaRequired becomes false
    const upgraded = await inspectAdminSession({
      userId: "admin-1",
      claims: { email: "a@test.com", aal: "aal2" },
    });
    expect(upgraded.aal).toBe("aal2");
    expect(upgraded.mfaRequired).toBe(false);
    expect(rpcMock).toHaveBeenCalledTimes(1);

    // Explicit invalidation forces fresh lookup (e.g. after role demotion)
    invalidateAdminAuthCache("admin-1");
    rpcMock.mockResolvedValueOnce({ data: false, error: null });
    const demoted = await inspectAdminSession({
      userId: "admin-1",
      claims: { email: "a@test.com", aal: "aal2" },
    });
    expect(demoted.isAdmin).toBe(false);
    expect(rpcMock).toHaveBeenCalledTimes(2);
  });
});

describe("admin payments query integrity", () => {
  it("never embeds profiles(...) PostgREST joins on payments or subscriptions", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const adminFunctionsSource = readFileSync(
      resolve(process.cwd(), "src/lib/admin.functions.ts"),
      "utf8",
    );
    expect(adminFunctionsSource).not.toMatch(/profiles\s*\(/);
  });

  it("invalidates the overview:v2 cache key when payments settle", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const settleSource = readFileSync(
      resolve(process.cwd(), "src/lib/payment-settle.server.ts"),
      "utf8",
    );
    expect(settleSource).toContain('adminStatsCache.invalidate("overview:v2")');
  });

  it("surfaces query errors on the admin payments page instead of silently showing empty state", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const paymentsPageSource = readFileSync(
      resolve(process.cwd(), "src/routes/_authenticated/admin.payments.tsx"),
      "utf8",
    );
    expect(paymentsPageSource).toContain("isError");
    expect(paymentsPageSource).toContain("Retry");
  });
});

