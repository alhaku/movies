import { createFileRoute } from "@tanstack/react-router";
import {
  buildPhoneLookupCandidates,
  createServerAuthClient,
  invalidateMobileAuthCacheForToken,
  invalidateMobileAuthCacheForUser,
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";
import { invalidateAuthCacheForUser } from "@/integrations/supabase/auth-middleware";
import { getPublicSiteOrigin } from "@/lib/env.server";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import {
  buildRateLimitedResponse,
  checkRateLimit,
  getClientIpAddress,
  resetRateLimit,
} from "@/lib/rate-limit.server";
import { normaliseUgPhone } from "@/lib/subscription-rules";
import { logSecurityEvent } from "@/lib/security-log.server";
import { MobileAuthBodySchema, parseStrictJsonBody } from "@/lib/validation.server";

const GENERIC_LOGIN_ERROR = "Invalid email, phone number, or password.";
const GENERIC_RESET_MESSAGE =
  "If an account exists for that email or phone number, a password reset link has been sent.";
const GENERIC_SIGNUP_CONFIRM_MESSAGE =
  "If this email is eligible, a confirmation link has been sent. Check your inbox or sign in if you already have an account.";

type AuthPayload = {
  action?: "login" | "signup" | "refresh" | "forgot-password" | "change-password" | "logout";
  identifier?: string;
  email?: string;
  password?: string;
  currentPassword?: string;
  newPassword?: string;
  fullName?: string;
  phone?: string;
  refreshToken?: string;
  referralCode?: string;
  deviceId?: string;
  deviceName?: string;
  deviceType?: string;
};

function resolveRequestDeviceMeta(request: Request, body: AuthPayload) {
  const deviceId = (body.deviceId || request.headers.get("x-device-id") || "").trim();
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    null;
  return {
    deviceId,
    deviceName: body.deviceName?.trim() || null,
    deviceType: body.deviceType?.trim() || "Android",
    userAgent: request.headers.get("user-agent") ?? null,
    ipAddress: ip,
  };
}

async function resolveEmailFromIdentifier(identifier: string): Promise<string | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) return trimmed.toLowerCase();

  const candidates = buildPhoneLookupCandidates(trimmed);
  if (candidates.length === 0) return null;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("email, phone")
    .in("phone", candidates)
    .limit(1)
    .maybeSingle();

  return data?.email?.trim().toLowerCase() ?? null;
}

async function fetchProfileSummary(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("full_name, phone, avatar_url")
    .eq("id", userId)
    .maybeSingle();
  return data;
}

export const Route = createFileRoute("/api/mobile/auth")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      POST: async ({ request }) => {
        const parsed = await parseStrictJsonBody(request, MobileAuthBodySchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data as AuthPayload;
        const action = parsed.data.action;

        const clientIp = getClientIpAddress(request);
        const corsHeaders = buildStrictCorsHeaders(request, ["POST", "OPTIONS"]);

        // Enforce strict non-blocking IP + account/identifier rate limits per auth action
        if (action === "login") {
          const idKey = (body.identifier || body.email || "").trim().toLowerCase();
          const ipLimit = await checkRateLimit("auth_login_ip", clientIp);
          if (!ipLimit.allowed) {
            logSecurityEvent({
              event: "auth.login_lockout",
              severity: "high",
              request,
              identifier: idKey,
              statusCode: 429,
              reason: "ip_rate_limited",
            });
            return buildRateLimitedResponse(
              ipLimit,
              corsHeaders,
              "Too many login attempts from this network. Please try again later.",
            );
          }
          if (idKey) {
            const acctCheck = await checkRateLimit("auth_login_account", `${clientIp}:${idKey}`, {
              consume: false,
            });
            if (!acctCheck.allowed) {
              logSecurityEvent({
                event: "auth.login_lockout",
                severity: "high",
                request,
                identifier: idKey,
                statusCode: 429,
                reason: "account_lockout",
              });
              return buildRateLimitedResponse(
                acctCheck,
                corsHeaders,
                "Too many failed login attempts. Please wait before trying again.",
              );
            }
          }
        } else if (action === "signup") {
          const emailKey = (body.email ?? "").trim().toLowerCase();
          const ipLimit = await checkRateLimit("auth_signup_ip", clientIp);
          if (!ipLimit.allowed) {
            return buildRateLimitedResponse(
              ipLimit,
              corsHeaders,
              "Too many registration attempts. Please try again later.",
            );
          }
          if (emailKey) {
            const acctLimit = await checkRateLimit("auth_signup_account", emailKey);
            if (!acctLimit.allowed) {
              return buildRateLimitedResponse(
                acctLimit,
                corsHeaders,
                "Too many registration attempts. Please try again later.",
              );
            }
          }
        } else if (action === "forgot-password") {
          const idKey = (body.identifier || body.email || "").trim().toLowerCase();
          const ipLimit = await checkRateLimit("auth_reset_ip", clientIp);
          if (!ipLimit.allowed) {
            return buildRateLimitedResponse(
              ipLimit,
              corsHeaders,
              "Too many password reset requests. Please try again later.",
            );
          }
          if (idKey) {
            const acctLimit = await checkRateLimit("auth_reset_account", idKey);
            if (!acctLimit.allowed) {
              return buildRateLimitedResponse(
                acctLimit,
                corsHeaders,
                "Too many password reset requests. Please try again later.",
              );
            }
          }
        } else if (action === "change-password") {
          const lim = await checkRateLimit("auth_password_change", clientIp);
          if (!lim.allowed) {
            return buildRateLimitedResponse(
              lim,
              corsHeaders,
              "Too many password change attempts. Please wait before trying again.",
            );
          }
        } else if (action === "refresh") {
          const lim = await checkRateLimit("auth_refresh", clientIp);
          if (!lim.allowed) {
            return buildRateLimitedResponse(lim, corsHeaders);
          }
        }

        const loginIdKey = (body.identifier || body.email || "").trim().toLowerCase();
        const recordFailedLogin = async (reason = "invalid_credentials") => {
          if (loginIdKey) {
            const res = await checkRateLimit("auth_login_account", `${clientIp}:${loginIdKey}`, {
              consume: true,
            });
            logSecurityEvent({
              event: res.allowed ? "auth.login_failed" : "auth.login_lockout",
              severity: res.allowed ? "warn" : "high",
              request,
              identifier: loginIdKey,
              statusCode: 401,
              reason,
              details: { remainingAttempts: res.remaining },
            });
          } else {
            logSecurityEvent({
              event: "auth.login_failed",
              severity: "warn",
              request,
              statusCode: 401,
              reason,
            });
          }
        };
        const clearFailedLogin = async () => {
          if (loginIdKey) {
            await resetRateLimit("auth_login_account", `${clientIp}:${loginIdKey}`);
          }
        };

        const sb = await createServerAuthClient();

        // Local dev fallback mode when remote Supabase credentials are not configured
        if (!sb) {
          const { executeLocalAuth } = await import("@/integrations/supabase/local-store.server");
          if (action === "login") {
            const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
            if (!email || !body.password) {
              await recordFailedLogin();
              return mobileJson({ error: GENERIC_LOGIN_ERROR }, 401, request);
            }
            const res = await executeLocalAuth("signInWithPassword", {
              email,
              password: body.password,
            });
            if (res.error) {
              await recordFailedLogin();
              return mobileJson({ error: GENERIC_LOGIN_ERROR }, 401, request);
            }
            await clearFailedLogin();
            const data = res.data as {
              session?: { access_token: string; refresh_token: string; expires_in?: number };
              user?: { id: string; email?: string; user_metadata?: Record<string, unknown> };
            };
            const devMeta = resolveRequestDeviceMeta(request, body);
            if (data.user?.id && devMeta.deviceId) {
              const { registerOrVerifyDeviceServer } = await import("@/lib/devices.server");
              const devCheck = await registerOrVerifyDeviceServer({
                userId: data.user.id,
                deviceId: devMeta.deviceId,
                deviceName: devMeta.deviceName,
                deviceType: devMeta.deviceType,
                platform: "android",
                userAgent: devMeta.userAgent,
                ipAddress: devMeta.ipAddress,
              });
              if (!devCheck.allowed) {
                return mobileJson({ error: devCheck.message, ...devCheck }, 403, request);
              }
            }
            return mobileJson(
              {
                accessToken: data.session?.access_token ?? "",
                refreshToken: data.session?.refresh_token ?? "",
                expiresIn: data.session?.expires_in ?? 3600,
                user: {
                  id: data.user?.id ?? "",
                  email: data.user?.email ?? email,
                  fullName: String(data.user?.user_metadata?.["full_name"] ?? ""),
                  phone: String(data.user?.user_metadata?.["phone"] ?? ""),
                },
              },
              200,
              request,
            );
          }

          if (action === "signup") {
            const email = (body.email ?? "").trim().toLowerCase();
            if (!email || !body.password || body.password.length < 8) {
              return mobileJson(
                { error: "Valid email and password (8+ chars) are required" },
                400,
                request,
              );
            }
            const res = await executeLocalAuth("signUp", {
              email,
              password: body.password,
              data: {
                full_name: (body.fullName ?? "").trim(),
                phone: normaliseUgPhone(body.phone ?? "") ?? (body.phone ?? "").trim(),
              },
            });
            if (res.error) return mobileJson({ error: res.error.message }, 400, request);
            const data = res.data as {
              session?: { access_token: string; refresh_token: string; expires_in?: number } | null;
              user?: { id: string; email?: string; identities?: unknown[] };
            };
            // Anti-enumeration on duplicate email in local mode
            if (!data.session && (!data.user?.id || (Array.isArray(data.user?.identities) && data.user.identities.length === 0))) {
              return mobileJson(
                {
                  accessToken: "",
                  refreshToken: "",
                  expiresIn: 0,
                  needsEmailConfirmation: true,
                  message: GENERIC_SIGNUP_CONFIRM_MESSAGE,
                  user: {
                    id: "",
                    email,
                    fullName: (body.fullName ?? "").trim(),
                    phone: normaliseUgPhone(body.phone ?? "") ?? (body.phone ?? "").trim(),
                  },
                },
                200,
                request,
              );
            }
            if (data.user?.id) {
              const { getOrCreateUserReferralCode, registerReferralAttribution } = await import(
                "@/lib/referrals.server"
              );
              await getOrCreateUserReferralCode(data.user.id).catch(() => {});
              const { markPromoOnboardingPendingServer } = await import("@/lib/promo.server");
              await markPromoOnboardingPendingServer(data.user.id).catch(() => {});
              if (body.referralCode?.trim()) {
                await registerReferralAttribution({
                  referredUserId: data.user.id,
                  referralCode: body.referralCode,
                  referredEmail: email,
                  referredPhone: normaliseUgPhone(body.phone ?? "") ?? (body.phone ?? "").trim(),
                }).catch(() => {});
              }
              const devMeta = resolveRequestDeviceMeta(request, body);
              if (data.session && devMeta.deviceId) {
                const { registerOrVerifyDeviceServer } = await import("@/lib/devices.server");
                await registerOrVerifyDeviceServer({
                  userId: data.user.id,
                  deviceId: devMeta.deviceId,
                  deviceName: devMeta.deviceName,
                  deviceType: devMeta.deviceType,
                  platform: "android",
                  userAgent: devMeta.userAgent,
                  ipAddress: devMeta.ipAddress,
                }).catch(() => {});
              }
            }
            return mobileJson(
              {
                accessToken: data.session?.access_token ?? "",
                refreshToken: data.session?.refresh_token ?? "",
                expiresIn: data.session?.expires_in ?? 3600,
                needsEmailConfirmation: !data.session,
                user: {
                  id: data.user?.id ?? "",
                  email: data.user?.email ?? email,
                  fullName: (body.fullName ?? "").trim(),
                  phone: normaliseUgPhone(body.phone ?? "") ?? (body.phone ?? "").trim(),
                },
              },
              200,
              request,
            );
          }

          if (action === "forgot-password") {
            const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
            if (email) {
              executeLocalAuth("resetPasswordForEmail", { email });
            }
            return mobileJson({ ok: true, message: GENERIC_RESET_MESSAGE }, 200, request);
          }
          if (action === "change-password") {
            const authUser = await resolveMobileBearerUser(request);
            if (!authUser) {
              return mobileJson({ error: "Authentication required" }, 401, request);
            }
            if (!body.currentPassword) {
              return mobileJson({ error: "Current password is required" }, 400, request);
            }
            if (!body.newPassword || body.newPassword.length < 8) {
              return mobileJson(
                { error: "New password must be at least 8 characters" },
                400,
                request,
              );
            }
            if (body.currentPassword === body.newPassword) {
              return mobileJson(
                { error: "New password must be different from your current password" },
                400,
                request,
              );
            }
            const updateRes = executeLocalAuth(
              "updateUser",
              { password: body.newPassword, current_password: body.currentPassword },
              authUser.token,
            );
            if (updateRes.error) {
              return mobileJson({ error: updateRes.error.message }, 401, request);
            }
            invalidateMobileAuthCacheForUser(authUser.userId);
            invalidateAuthCacheForUser(authUser.userId);
            logSecurityEvent({
              event: "auth.password_changed",
              severity: "info",
              request,
              userId: authUser.userId,
              statusCode: 200,
            });
            return mobileJson({ ok: true, message: "Your password has been updated." }, 200, request);
          }
          if (action === "logout") {
            const authUser = await resolveMobileBearerUser(request);
            if (authUser) {
              await invalidateMobileAuthCacheForToken(authUser.token);
              invalidateAuthCacheForUser(authUser.userId);
            }
            return mobileJson({ ok: true }, 200, request);
          }
          return mobileJson({ error: "Unsupported auth action" }, 400, request);
        }

        if (action === "login") {
          const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
          if (!email || !body.password) {
            await recordFailedLogin("missing_or_unknown_identifier");
            return mobileJson({ error: GENERIC_LOGIN_ERROR }, 401, request);
          }

          const { data, error } = await sb.auth.signInWithPassword({
            email,
            password: body.password,
          });
          if (error || !data.session || !data.user) {
            await recordFailedLogin("invalid_credentials");
            // Return identical generic error to prevent account / confirmation-state enumeration
            return mobileJson({ error: GENERIC_LOGIN_ERROR }, 401, request);
          }
          await clearFailedLogin();

          // Backend-enforced 3-device limit check on login
          const devMeta = resolveRequestDeviceMeta(request, body);
          if (devMeta.deviceId) {
            const { registerOrVerifyDeviceServer } = await import("@/lib/devices.server");
            const devCheck = await registerOrVerifyDeviceServer({
              userId: data.user.id,
              deviceId: devMeta.deviceId,
              deviceName: devMeta.deviceName,
              deviceType: devMeta.deviceType,
              platform: "android",
              userAgent: devMeta.userAgent,
              ipAddress: devMeta.ipAddress,
            });
            if (!devCheck.allowed) {
              return mobileJson({ error: devCheck.message, ...devCheck }, 403, request);
            }
          }

          const profile = await fetchProfileSummary(data.user.id);

          return mobileJson(
            {
              accessToken: data.session.access_token,
              refreshToken: data.session.refresh_token,
              expiresIn: data.session.expires_in,
              user: {
                id: data.user.id,
                email: data.user.email ?? email,
                fullName:
                  profile?.full_name || String(data.user.user_metadata?.["full_name"] ?? ""),
                phone: profile?.phone || String(data.user.user_metadata?.["phone"] ?? ""),
                avatarUrl: profile?.avatar_url ?? null,
              },
            },
            200,
            request,
          );
        }

        if (action === "signup") {
          const email = (body.email ?? "").trim().toLowerCase();
          const fullName = (body.fullName ?? "").trim();
          const rawPhone = (body.phone ?? "").trim();
          const phone = rawPhone ? (normaliseUgPhone(rawPhone) ?? rawPhone) : "";

          if (!email || !email.includes("@")) {
            return mobileJson({ error: "Enter a valid email address" }, 400, request);
          }
          if (!body.password || body.password.length < 8) {
            return mobileJson({ error: "Password must be at least 8 characters" }, 400, request);
          }

          const origin = getPublicSiteOrigin(request);

          const { data, error } = await sb.auth.signUp({
            email,
            password: body.password,
            options: {
              emailRedirectTo: `${origin}/auth`,
              data: { full_name: fullName, phone },
            },
          });

          if (error) {
            if (/already registered|already exists/i.test(error.message)) {
              // Anti-enumeration: match unconfirmed signup response shape instead of revealing account existence
              return mobileJson(
                {
                  accessToken: "",
                  refreshToken: "",
                  expiresIn: 0,
                  needsEmailConfirmation: true,
                  message: GENERIC_SIGNUP_CONFIRM_MESSAGE,
                  user: { id: "", email, fullName, phone, avatarUrl: null },
                },
                200,
                request,
              );
            }
            return mobileJson({ error: "Unable to complete registration. Please check your details." }, 400, request);
          }

          // Supabase returns an empty identities array when email enumeration protection hides duplicate signups
          if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
            return mobileJson(
              {
                accessToken: "",
                refreshToken: "",
                expiresIn: 0,
                needsEmailConfirmation: true,
                message: GENERIC_SIGNUP_CONFIRM_MESSAGE,
                user: { id: "", email, fullName, phone, avatarUrl: null },
              },
              200,
              request,
            );
          }

          if (data.user?.id) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            await supabaseAdmin
              .from("profiles")
              .upsert(
                { id: data.user.id, email, full_name: fullName, phone },
                { onConflict: "id" },
              );

            const { getOrCreateUserReferralCode, registerReferralAttribution } = await import(
              "@/lib/referrals.server"
            );
            await getOrCreateUserReferralCode(data.user.id).catch(() => {});
            const { markPromoOnboardingPendingServer } = await import("@/lib/promo.server");
            await markPromoOnboardingPendingServer(data.user.id).catch(() => {});
            if (body.referralCode?.trim()) {
              await registerReferralAttribution({
                referredUserId: data.user.id,
                referralCode: body.referralCode,
                referredEmail: email,
                referredPhone: phone,
              }).catch(() => {});
            }

            const devMeta = resolveRequestDeviceMeta(request, body);
            if (data.session && devMeta.deviceId) {
              const { registerOrVerifyDeviceServer } = await import("@/lib/devices.server");
              await registerOrVerifyDeviceServer({
                userId: data.user.id,
                deviceId: devMeta.deviceId,
                deviceName: devMeta.deviceName,
                deviceType: devMeta.deviceType,
                platform: "android",
                userAgent: devMeta.userAgent,
                ipAddress: devMeta.ipAddress,
              }).catch(() => {});
            }
          }

          return mobileJson(
            {
              accessToken: data.session?.access_token ?? "",
              refreshToken: data.session?.refresh_token ?? "",
              expiresIn: data.session?.expires_in ?? 0,
              needsEmailConfirmation: !data.session,
              user: {
                id: data.user?.id ?? "",
                email,
                fullName,
                phone,
                avatarUrl: null,
              },
            },
            200,
            request,
          );
        }

        if (action === "refresh") {
          if (!body.refreshToken) {
            return mobileJson({ error: "Missing refreshToken" }, 400, request);
          }
          const { data, error } = await sb.auth.refreshSession({
            refresh_token: body.refreshToken,
          });
          if (error || !data.session || !data.user) {
            return mobileJson({ error: error?.message || "Session expired" }, 401, request);
          }
          const devMeta = resolveRequestDeviceMeta(request, body);
          if (devMeta.deviceId) {
            const { verifyActiveDeviceSessionServer } = await import("@/lib/devices.server");
            const check = await verifyActiveDeviceSessionServer({
              userId: data.user.id,
              deviceId: devMeta.deviceId,
            });
            if (!check.valid) {
              return mobileJson(
                {
                  error: check.message ?? "Device session revoked. Please sign in again.",
                  code: check.reason === "blocked" ? "DEVICE_BLOCKED" : "DEVICE_REVOKED",
                },
                403,
                request,
              );
            }
          }
          const profile = await fetchProfileSummary(data.user.id);
          return mobileJson(
            {
              accessToken: data.session.access_token,
              refreshToken: data.session.refresh_token,
              expiresIn: data.session.expires_in,
              user: {
                id: data.user.id,
                email: data.user.email ?? "",
                fullName:
                  profile?.full_name || String(data.user.user_metadata?.["full_name"] ?? ""),
                phone: profile?.phone || String(data.user.user_metadata?.["phone"] ?? ""),
                avatarUrl: profile?.avatar_url ?? null,
              },
            },
            200,
            request,
          );
        }

        if (action === "forgot-password") {
          const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
          if (email) {
            const origin = getPublicSiteOrigin(request);
            await sb.auth
              .resetPasswordForEmail(email, {
                redirectTo: `${origin}/reset-password`,
              })
              .catch(() => {});
          }
          // Always return the exact same 200 response to prevent account enumeration
          return mobileJson(
            {
              ok: true,
              message: GENERIC_RESET_MESSAGE,
            },
            200,
            request,
          );
        }

        if (action === "change-password") {
          const authUser = await resolveMobileBearerUser(request);
          if (!authUser) {
            return mobileJson({ error: "Authentication required" }, 401, request);
          }
          const currentPassword = body.currentPassword ?? "";
          const newPassword = body.newPassword ?? "";
          if (!currentPassword) {
            return mobileJson({ error: "Current password is required" }, 400, request);
          }
          if (newPassword.length < 8) {
            return mobileJson(
              { error: "New password must be at least 8 characters" },
              400,
              request,
            );
          }
          if (currentPassword === newPassword) {
            return mobileJson(
              { error: "New password must be different from your current password" },
              400,
              request,
            );
          }

          let userEmail = authUser.email;
          if (!userEmail) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const { data: prof } = await supabaseAdmin
              .from("profiles")
              .select("email")
              .eq("id", authUser.userId)
              .maybeSingle();
            userEmail = prof?.email ?? null;
          }
          if (!userEmail) {
            return mobileJson({ error: "Could not verify account email" }, 400, request);
          }

          // Re-authenticate with current password before allowing password change
          const verifyRes = await sb.auth.signInWithPassword({
            email: userEmail,
            password: currentPassword,
          });
          if (verifyRes.error || !verifyRes.data.user || verifyRes.data.user.id !== authUser.userId) {
            return mobileJson({ error: "Current password is incorrect" }, 401, request);
          }

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const updateRes = await supabaseAdmin.auth.admin.updateUserById(authUser.userId, {
            password: newPassword,
          });
          if (updateRes.error) {
            return mobileJson({ error: "Could not update password. Please try again." }, 400, request);
          }

          // Revoke other active sessions and flush server verification caches on password change
          await supabaseAdmin.auth.admin.signOut(authUser.token, "others").catch(() => {});
          invalidateMobileAuthCacheForUser(authUser.userId);
          invalidateAuthCacheForUser(authUser.userId);
          logSecurityEvent({
            event: "auth.password_changed",
            severity: "info",
            request,
            userId: authUser.userId,
            statusCode: 200,
          });

          return mobileJson(
            { ok: true, message: "Your password has been updated." },
            200,
            request,
          );
        }

        if (action === "logout") {
          const authUser = await resolveMobileBearerUser(request);
          if (authUser) {
            const devMeta = resolveRequestDeviceMeta(request, body);
            if (devMeta.deviceId) {
              const { revokeCurrentDeviceOnLogout } = await import("@/lib/devices.server");
              await revokeCurrentDeviceOnLogout(authUser.userId, devMeta.deviceId).catch(() => {});
            }
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            await supabaseAdmin.auth.admin.signOut(authUser.token, "local").catch(() => {});
            await invalidateMobileAuthCacheForToken(authUser.token);
            invalidateAuthCacheForUser(authUser.userId);
          }
          return mobileJson({ ok: true }, 200, request);
        }

        return mobileJson({ error: "Unsupported auth action" }, 400, request);
      },
    },
  },
});
