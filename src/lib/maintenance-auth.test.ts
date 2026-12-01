import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getMaintenanceSettings,
  invalidateAdminBypassRoleCache,
  invalidateMaintenanceSettingsCache,
  MAINTENANCE_LOGIN_BLOCKED_MESSAGE,
  updateMaintenanceSettings,
} from "./maintenance.server";
import { handleWebAuthRequest } from "@/routes/api/auth";
import { enforceServerMaintenanceMiddleware } from "@/server";
import {
  executeLocalAuth,
  executeLocalQuery,
  verifyLocalToken,
} from "@/integrations/supabase/local-store.server";
import { _resetAuthSecurityForTests } from "./auth-security.server";
import { _resetMemoryRateLimitsForTests } from "./rate-limit.server";

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "DATABASE_URL",
] as const;

describe("Maintenance Mode — non-admin sign-out & login blocking", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    _resetAuthSecurityForTests();
    _resetMemoryRateLimitsForTests();
    invalidateMaintenanceSettingsCache();
    invalidateAdminBypassRoleCache();
    await updateMaintenanceSettings(
      {
        maintenance_enabled: false,
        maintenance_title: "We’ll Be Back Soon!",
        maintenance_message: "Scheduled maintenance in progress.",
      },
      { userId: "test-admin-reset", email: null },
    );
  });

  afterEach(async () => {
    await updateMaintenanceSettings(
      {
        maintenance_enabled: false,
        maintenance_title: "We’ll Be Back Soon!",
        maintenance_message: "Scheduled maintenance in progress.",
      },
      { userId: "test-admin-reset", email: null },
    );
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    invalidateMaintenanceSettingsCache();
    invalidateAdminBypassRoleCache();
  });

  function postAuth(body: Record<string, unknown>, ip = "198.51.100.42") {
    return new Request("https://moviestream.ug/api/auth", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify(body),
    });
  }

  function createTestAdmin(suffix: string) {
    const email = `admin-${suffix}-${Date.now()}@moviestream.ug`;
    const password = "AdminStrongPassword123!";
    const res = executeLocalAuth("signUp", {
      email,
      password,
      data: { full_name: "Test Admin", phone: "+256772000111" },
    });
    expect(res.error).toBeNull();
    const data = res.data as { session: { access_token: string }; user: { id: string } };
    const roleInsert = executeLocalQuery({
      table: "user_roles",
      action: "insert",
      payload: { user_id: data.user.id, role: "admin" },
      filters: [],
      orders: [],
    });
    expect(roleInsert.error).toBeNull();
    return { email, password, userId: data.user.id, accessToken: data.session.access_token };
  }

  it("signs out all active non-admin sessions when maintenance mode is enabled while preserving admin sessions", async () => {
    const admin = createTestAdmin("revoke");
    expect(verifyLocalToken(admin.accessToken)?.sub).toBe(admin.userId);

    const uniqueEmail = `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const userSignUp = executeLocalAuth("signUp", {
      email: uniqueEmail,
      password: "ViewerPassword123!",
      data: { full_name: "Regular Viewer", phone: "+256772111222" },
    });
    const userSession = userSignUp.data as {
      session: { access_token: string };
      user: { id: string };
    };
    expect(userSignUp.error).toBeNull();
    expect(verifyLocalToken(userSession.session.access_token)?.sub).toBe(userSession.user.id);

    // Enable Maintenance Mode as admin
    const updated = await updateMaintenanceSettings(
      {
        maintenance_enabled: true,
        maintenance_title: "We’ll Be Back Soon!",
        maintenance_message: "Scheduled maintenance in progress.",
      },
      { userId: admin.userId, email: admin.email },
    );
    expect(updated.maintenance_enabled).toBe(true);

    // Regular user's previously valid token is immediately revoked
    expect(verifyLocalToken(userSession.session.access_token)).toBeNull();
    // Admin's active session remains valid
    expect(verifyLocalToken(admin.accessToken)?.sub).toBe(admin.userId);
  });

  it("blocks non-admin login, signup, and OTP login during maintenance while allowing admin login and preventing email enumeration", async () => {
    const admin = createTestAdmin("login");
    const uniqueMember = `member-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;

    executeLocalAuth("signUp", {
      email: uniqueMember,
      password: "MemberPassword123!",
      data: { full_name: "Member One", phone: "+256772333444" },
    });

    await updateMaintenanceSettings(
      {
        maintenance_enabled: true,
        maintenance_title: "We’ll Be Back Soon!",
        maintenance_message: "Scheduled maintenance in progress.",
      },
      { userId: admin.userId, email: admin.email },
    );

    // 1. Non-admin valid credentials -> HTTP 503 MAINTENANCE_MODE, no session returned
    const blockedLoginRes = await handleWebAuthRequest(
      postAuth({ action: "login", email: uniqueMember, password: "MemberPassword123!" }),
    );
    expect(blockedLoginRes.status).toBe(503);
    const blockedLoginBody = (await blockedLoginRes.json()) as {
      ok: boolean;
      code: string;
      error: string;
      session?: unknown;
    };
    expect(blockedLoginBody.ok).toBe(false);
    expect(blockedLoginBody.code).toBe("MAINTENANCE_MODE");
    expect(blockedLoginBody.error).toBe(MAINTENANCE_LOGIN_BLOCKED_MESSAGE);
    expect(blockedLoginBody.session).toBeUndefined();

    // 2. Wrong password for non-admin or unknown email -> generic 401 (no admin enumeration)
    const wrongPassRes = await handleWebAuthRequest(
      postAuth({ action: "login", email: uniqueMember, password: "WrongPassword999!" }),
    );
    expect(wrongPassRes.status).toBe(401);

    // 3. New account signup during maintenance -> HTTP 503 MAINTENANCE_MODE
    const blockedSignupRes = await handleWebAuthRequest(
      postAuth({
        action: "signup",
        email: "newuser@example.com",
        password: "NewPassword123!",
        fullName: "New User",
        phone: "0772555666",
      }),
    );
    expect(blockedSignupRes.status).toBe(503);
    const blockedSignupBody = (await blockedSignupRes.json()) as { code: string; session?: unknown };
    expect(blockedSignupBody.code).toBe("MAINTENANCE_MODE");
    expect(blockedSignupBody.session).toBeUndefined();

    // 4. Non-admin OTP verification during maintenance -> HTTP 503 MAINTENANCE_MODE
    const blockedOtpRes = await handleWebAuthRequest(
      postAuth({
        action: "verify-otp",
        email: uniqueMember,
        token: "123456",
        type: "email",
      }),
      {
        verifyOtpCode: async () => ({
          ok: true,
          session: { access_token: "tok", refresh_token: "ref", expires_in: 3600 },
          user: { id: "non-admin-otp-user", email: uniqueMember },
        }),
      },
    );
    expect(blockedOtpRes.status).toBe(503);

    // 5. Verified Admin login during maintenance -> 200 OK + session + ms_admin_bypass cookie
    const adminLoginRes = await handleWebAuthRequest(
      postAuth(
        { action: "login", email: admin.email, password: admin.password },
        "198.51.100.77",
      ),
    );
    expect(adminLoginRes.status).toBe(200);
    const adminLoginBody = (await adminLoginRes.json()) as {
      ok: boolean;
      session?: { access_token: string };
    };
    expect(adminLoginBody.ok).toBe(true);
    expect(adminLoginBody.session?.access_token).toBeTruthy();
    const setCookie = adminLoginRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("ms_admin_bypass=");

    // 6. Middleware blocks regular user routes with 503 in production, allows admin with cookie
    const guestBlocked = await enforceServerMaintenanceMiddleware(
      new Request("https://moviestream.ug/movies"),
      async () => new Response("<html>Maintenance</html>", { status: 200 }),
    );
    expect(guestBlocked?.status).toBe(503);

    const adminCookiePair = setCookie.split(";")[0] ?? "";
    const adminBypass = await enforceServerMaintenanceMiddleware(
      new Request("https://moviestream.ug/movies", { headers: { cookie: adminCookiePair } }),
      async () => new Response("<html>Maintenance</html>", { status: 200 }),
    );
    expect(adminBypass).toBeNull();

    // 7. Disable maintenance mode -> regular user can immediately log in again
    await updateMaintenanceSettings(
      {
        maintenance_enabled: false,
        maintenance_title: "We’ll Be Back Soon!",
        maintenance_message: "Scheduled maintenance in progress.",
      },
      { userId: admin.userId, email: admin.email },
    );
    expect((await getMaintenanceSettings({ forceRefresh: true })).maintenance_enabled).toBe(false);

    const restoredLoginRes = await handleWebAuthRequest(
      postAuth(
        { action: "login", email: uniqueMember, password: "MemberPassword123!" },
        "198.51.100.88",
      ),
    );
    expect(restoredLoginRes.status).toBe(200);
    const restoredBody = (await restoredLoginRes.json()) as {
      ok: boolean;
      session?: { access_token: string };
    };
    expect(restoredBody.ok).toBe(true);
    expect(restoredBody.session?.access_token).toBeTruthy();
  });
});
