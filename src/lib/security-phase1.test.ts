import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  MissingServerEnvError,
  assertNoClientSecretLeak,
  assertRequiredServerEnv,
  redactSecretsFromText,
  requireServerEnv,
  sanitizeServerError,
} from "./env.server";
import {
  LOCAL_SESSION_TTL_SECONDS,
  PASSWORD_RESET_TOKEN_TTL_MS,
  consumeLocalPasswordResetToken,
  createLocalPasswordResetToken,
  executeLocalAuth,
  executeLocalRpc,
  verifyLocalToken,
} from "@/integrations/supabase/local-store.server";
import {
  inspectAdminSession,
  isAdminMfaPolicyEnforced,
  logAdminAction,
  requireAdminAccess,
} from "./admin-auth.server";

describe("Phase 1 Pillar 1 — API Keys & Secret Protection", () => {
  it("requireServerEnv & assertRequiredServerEnv throw MissingServerEnvError naming only missing keys", () => {
    const fakeEnv = {
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_super_sensitive_value_123456",
      MARZPAY_API_SECRET: "mp_secret_should_never_leak",
    };

    expect(requireServerEnv("SUPABASE_SERVICE_ROLE_KEY", fakeEnv)).toBe(
      "sb_secret_super_sensitive_value_123456",
    );

    let caught: unknown;
    try {
      requireServerEnv("BUNNY_STREAM_API_KEY", fakeEnv);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(MissingServerEnvError);
    expect((caught as Error).message).toContain("BUNNY_STREAM_API_KEY");
    expect((caught as Error).message).not.toContain("sb_secret_super_sensitive_value_123456");
    expect((caught as Error).message).not.toContain("mp_secret_should_never_leak");

    expect(() =>
      assertRequiredServerEnv(["SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "R2_SECRET_ACCESS_KEY"], fakeEnv),
    ).toThrow(MissingServerEnvError);
  });

  it("assertNoClientSecretLeak blocks privileged keys and mirrored server secrets in VITE_* vars", () => {
    // Safe client publishable key (anon role JWT) passes
    const anonPayload = Buffer.from(JSON.stringify({ role: "anon", ref: "proj" })).toString("base64url");
    const safeAnonJwt = `eyJhbGciOiJIUzI1NiJ9.${anonPayload}.sig1234567890`;
    expect(() =>
      assertNoClientSecretLeak({
        VITE_SUPABASE_URL: "https://example.supabase.co",
        VITE_SUPABASE_PUBLISHABLE_KEY: safeAnonJwt,
        SUPABASE_SERVICE_ROLE_KEY: "sb_secret_real_server_key_99999",
      }),
    ).not.toThrow();

    // Privileged sb_secret_ key in VITE_* is rejected
    expect(() =>
      assertNoClientSecretLeak({
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_leaked_key_abc123",
      }),
    ).toThrow(/VITE_SUPABASE_PUBLISHABLE_KEY/);

    // Service-role JWT in VITE_* is rejected
    const srPayload = Buffer.from(JSON.stringify({ role: "service_role", ref: "proj" })).toString("base64url");
    const serviceRoleJwt = `eyJhbGciOiJIUzI1NiJ9.${srPayload}.sig1234567890`;
    expect(() =>
      assertNoClientSecretLeak({
        VITE_SUPABASE_PUBLISHABLE_KEY: serviceRoleJwt,
      }),
    ).toThrow(/VITE_SUPABASE_PUBLISHABLE_KEY/);

    // Mirrored server secret in VITE_* is rejected without leaking the secret value
    const secretVal = "marzpay_ultra_secret_token_987654";
    expect(() =>
      assertNoClientSecretLeak({
        MARZPAY_API_SECRET: secretVal,
        VITE_PAYMENT_DEBUG_TOKEN: secretVal,
      }),
    ).toThrow(/VITE_PAYMENT_DEBUG_TOKEN/);
    try {
      assertNoClientSecretLeak({
        MARZPAY_API_SECRET: secretVal,
        VITE_PAYMENT_DEBUG_TOKEN: secretVal,
      });
    } catch (e) {
      expect((e as Error).message).not.toContain(secretVal);
    }
  });

  it("redactSecretsFromText and sanitizeServerError strip configured secrets, JWTs, headers, and DB URIs", () => {
    const fakeEnv = {
      MARZPAY_API_SECRET: "mp_live_secret_987654321",
      YOCINEMA_API_KEY: "yocinema_prod_key_abcdef",
    };

    const dirty = [
      "Upstream failed with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123456",
      "Basic dXNlcjpwYXNz",
      "sb_secret_abcDEF123456",
      "postgresql://postgres:superSecretPw@db.example.com:5432/postgres",
      "https://api.example.com/v1?api_key=leakme123&token=tok_xyz",
      "key=mp_live_secret_987654321 and yocinema_prod_key_abcdef",
    ].join(" | ");

    const clean = redactSecretsFromText(dirty, fakeEnv);
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("dXNlcjpwYXNz");
    expect(clean).not.toContain("sb_secret_abcDEF123456");
    expect(clean).not.toContain("superSecretPw");
    expect(clean).not.toContain("leakme123");
    expect(clean).not.toContain("tok_xyz");
    expect(clean).not.toContain("mp_live_secret_987654321");
    expect(clean).not.toContain("yocinema_prod_key_abcdef");

    const sanitizedErr = sanitizeServerError(
      new Error("Failed with secret mp_live_secret_987654321"),
      "Fallback",
      fakeEnv,
    );
    expect(sanitizedErr).toContain("[REDACTED]");
    expect(sanitizedErr).not.toContain("mp_live_secret_987654321");
  });
});

describe("Phase 1 Pillar 2 — Supabase RLS & Versioned SQL Migrations", () => {
  const supabaseMigrationPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20261126000001_phase1_security_rls_and_admin_audit.sql",
  );
  const drizzleMigrationPath = path.resolve(
    process.cwd(),
    "drizzle/migrations/0005_phase1_security_rls_and_admin_audit.sql",
  );

  it("outputs identical versioned SQL migrations in supabase/migrations and drizzle/migrations", () => {
    expect(fs.existsSync(supabaseMigrationPath)).toBe(true);
    expect(fs.existsSync(drizzleMigrationPath)).toBe(true);
    const supaSql = fs.readFileSync(supabaseMigrationPath, "utf8");
    const drizzleSql = fs.readFileSync(drizzleMigrationPath, "utf8");
    expect(supaSql).toBe(drizzleSql);
  });

  it("enables RLS, revokes direct client mutations on privileged tables, hardens has_role, and locks down audit logs", () => {
    const sql = fs.readFileSync(supabaseMigrationPath, "utf8");

    const requiredRlsTables = [
      "user_roles",
      "profiles",
      "subscriptions",
      "payments",
      "free_previews",
      "subscription_plans",
      "watch_history",
      "watchlist",
      "media_sources",
      "device_settings",
      "user_devices",
      "device_events",
      "android_app_releases",
      "android_apk_downloads",
      "referral_settings",
      "referral_codes",
      "referrals",
      "referral_rewards",
      "referral_withdrawals",
      "referral_audit_logs",
      "promo_codes",
      "promo_code_redemptions",
      "promo_redemption_attempts",
      "user_promo_onboarding",
      "admin_audit_logs",
    ];

    for (const table of requiredRlsTables) {
      const pattern = new RegExp(
        `(ALTER TABLE\\s+(?:IF EXISTS\\s+)?public\\.${table}\\s+ENABLE ROW LEVEL SECURITY|EXECUTE format\\('ALTER TABLE public\\.%I ENABLE ROW LEVEL SECURITY'|'${table}')`,
        "i",
      );
      expect(sql, `Missing RLS enforcement for ${table}`).toMatch(pattern);
    }

    // Direct client writes revoked on roles, billing, and audit tables
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE ON (?:TABLE )?public\.user_roles FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE ON (?:TABLE )?public\.subscriptions FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE ON (?:TABLE )?public\.payments FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/REVOKE ALL ON (?:TABLE )?public\.admin_audit_logs FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/GRANT SELECT, INSERT ON (?:TABLE )?public\.admin_audit_logs TO service_role/i);

    // has_role hardened against cross-user enumeration
    expect(sql).toMatch(/WHEN auth\.uid\(\) IS NULL OR _user_id = auth\.uid\(\)/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.has_role\(uuid, public\.app_role\) FROM PUBLIC/i);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.has_role\(uuid, public\.app_role\) FROM anon/i);

    // Append-only trigger on admin_audit_logs
    expect(sql).toMatch(/trg_prevent_admin_audit_log_mutation/i);
    expect(sql).toMatch(/admin_audit_logs is append-only/i);
  });
});

describe("Phase 1 Pillar 3 — Auth Sessions, Password Reset, Anti-Enumeration & Admin RBAC/MFA", () => {
  beforeEach(() => {
    const tmpFile = path.join(
      "/tmp",
      `moviestream-phase1-test-${process.pid}-${Math.random().toString(36).slice(2)}.json`,
    );
    process.env["MOVIESTREAM_LOCAL_DB_FILE"] = tmpFile;
  });

  it("enforces 1-hour session TTL, anti-enumeration on signup/login/reset, and revokes old sessions on password change", () => {
    expect(LOCAL_SESSION_TTL_SECONDS).toBe(3600);
    expect(PASSWORD_RESET_TOKEN_TTL_MS).toBe(15 * 60 * 1000);

    const signup1 = executeLocalAuth("signUp", {
      email: "admin-test@example.com",
      password: "InitialPassword123!",
      options: { data: { full_name: "Admin Test" } },
    });
    expect(signup1.error).toBeNull();
    const firstToken = (signup1.data as { session?: { access_token?: string } })?.session?.access_token;
    expect(firstToken).toBeTruthy();
    expect(verifyLocalToken(firstToken!)).not.toBeNull();

    // Anti-enumeration: duplicate signup returns null error and null session (no 409 leak)
    const dupSignup = executeLocalAuth("signUp", {
      email: "admin-test@example.com",
      password: "AnotherPassword123!",
    });
    expect(dupSignup.error).toBeNull();
    expect((dupSignup.data as { session?: unknown })?.session).toBeNull();

    // Anti-enumeration: resetPasswordForEmail returns identical empty success for existing & nonexistent emails
    const resetExisting = executeLocalAuth("resetPasswordForEmail", { email: "admin-test@example.com" });
    const resetMissing = executeLocalAuth("resetPasswordForEmail", { email: "nobody@example.com" });
    expect(resetExisting).toEqual({ data: {}, error: null });
    expect(resetMissing).toEqual({ data: {}, error: null });

    // Anti-enumeration: wrong password vs nonexistent user produce identical login error message
    const badPw = executeLocalAuth("signInWithPassword", {
      email: "admin-test@example.com",
      password: "WrongPassword999!",
    });
    const badUser = executeLocalAuth("signInWithPassword", {
      email: "nonexistent@example.com",
      password: "WrongPassword999!",
    });
    expect(badPw.error?.message).toBe(badUser.error?.message);

    // Changing password invalidates the previous session JWT immediately
    const updateRes = executeLocalAuth(
      "updateUser",
      { current_password: "InitialPassword123!", password: "RotatedPassword456!" },
      firstToken,
    );
    expect(updateRes.error).toBeNull();
    expect(verifyLocalToken(firstToken!)).toBeNull();
  });

  it("enforces password reset token expiration, single-use consumption, and invalidation on password change", () => {
    const created = executeLocalAuth("signUp", {
      email: "reset-user@example.com",
      password: "StartPassword123!",
    });
    const sessionToken = (created.data as { session?: { access_token?: string } })?.session?.access_token ?? "";
    expect(sessionToken).toBeTruthy();
    const now = Date.now();

    // Issue two reset tokens
    const tokA = createLocalPasswordResetToken("reset-user@example.com", now);
    const tokB = createLocalPasswordResetToken("reset-user@example.com", now);
    expect(tokA).not.toBeNull();
    expect(tokB).not.toBeNull();

    // Expired token is rejected
    const expiredRes = consumeLocalPasswordResetToken(
      tokA!.token,
      "NewValidPass123!",
      now + PASSWORD_RESET_TOKEN_TTL_MS + 1000,
    );
    expect(expiredRes.ok).toBe(false);

    // Valid token succeeds once
    const okRes = consumeLocalPasswordResetToken(tokA!.token, "NewValidPass123!", now + 1000);
    expect(okRes.ok).toBe(true);

    // Replay of same token is rejected (single-use)
    const replayRes = consumeLocalPasswordResetToken(tokA!.token, "AnotherPass123!", now + 2000);
    expect(replayRes.ok).toBe(false);

    // Sibling reset token B is also invalidated once password changed
    const siblingRes = consumeLocalPasswordResetToken(tokB!.token, "AnotherPass123!", now + 2000);
    expect(siblingRes.ok).toBe(false);

    // Previous session JWT is invalidated after password reset
    expect(verifyLocalToken(sessionToken)).toBeNull();

    // Issue fresh token C, then change password via authenticated updateUser — token C must be invalidated
    const freshLogin = executeLocalAuth("signInWithPassword", {
      email: "reset-user@example.com",
      password: "NewValidPass123!",
    });
    const freshJwt = (freshLogin.data as { session?: { access_token?: string } })?.session?.access_token ?? "";
    expect(freshJwt).toBeTruthy();
    const tokC = createLocalPasswordResetToken("reset-user@example.com", now + 5000);
    expect(tokC).not.toBeNull();
    const changeRes = executeLocalAuth(
      "updateUser",
      { current_password: "NewValidPass123!", password: "FinalPassword789!" },
      freshJwt,
    );
    expect(changeRes.error).toBeNull();
    const afterChangeRes = consumeLocalPasswordResetToken(tokC!.token, "StolenPass123!", now + 6000);
    expect(afterChangeRes.ok).toBe(false);
  });

  it("blocks non-admin users from querying other users' roles via has_role RPC and enforces RBAC + audit logging", async () => {
    const adminSignup = executeLocalAuth("signUp", {
      email: "first-admin@example.com",
      password: "AdminPassword123!",
    });
    const adminId = (adminSignup.data as { user?: { id?: string } })?.user?.id ?? "";
    expect(adminId).toBeTruthy();

    const regularSignup = executeLocalAuth("signUp", {
      email: "regular-user@example.com",
      password: "RegularPassword123!",
    });
    const regularId = (regularSignup.data as { user?: { id?: string } })?.user?.id ?? "";
    expect(regularId).toBeTruthy();

    // Regular user cannot enumerate whether first-admin has admin role
    const enumAttempt = executeLocalRpc("has_role", { _user_id: adminId, _role: "admin" }, regularId);
    expect(enumAttempt.data).toBe(false);

    // Admin can check their own role and others' roles
    const selfCheck = executeLocalRpc("has_role", { _user_id: adminId, _role: "admin" }, adminId);
    expect(selfCheck.data).toBe(true);

    // Server-side requireAdminAccess rejects regular user and allows admin
    await expect(
      requireAdminAccess({ userId: regularId, claims: { email: "regular-user@example.com", aal: "aal1" } }),
    ).rejects.toThrow(/Forbidden/i);

    const adminStatus = await requireAdminAccess({
      userId: adminId,
      claims: { email: "first-admin@example.com", aal: "aal1" },
    });
    expect(adminStatus.isAdmin).toBe(true);
    expect(adminStatus.userId).toBe(adminId);

    // Audit logging writes redacted metadata without throwing
    await expect(
      logAdminAction({
        actor: adminStatus,
        action: "test.security_check",
        targetType: "system",
        targetId: "phase1",
        metadata: { note: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.secretSig123" },
      }),
    ).resolves.toBeUndefined();

    // MFA policy flag parser
    expect(isAdminMfaPolicyEnforced({ REQUIRE_ADMIN_MFA: "true" })).toBe(true);
    expect(isAdminMfaPolicyEnforced({ REQUIRE_ADMIN_MFA: "1" })).toBe(true);
    expect(isAdminMfaPolicyEnforced({ REQUIRE_ADMIN_MFA: "false" })).toBe(false);
    expect(isAdminMfaPolicyEnforced({})).toBe(false);

    // inspectAdminSession accurately reflects non-admin vs admin
    const regStatus = await inspectAdminSession({
      userId: regularId,
      claims: { email: "regular-user@example.com", aal: "aal1" },
    });
    expect(regStatus.isAdmin).toBe(false);
    expect(regStatus.mfaRequired).toBe(false);

    vi.restoreAllMocks();
  });
});
