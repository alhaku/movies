import { createFileRoute } from "@tanstack/react-router";
import {
  buildPhoneLookupCandidates,
  createServerAuthClient,
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";
import { getPublicSiteOrigin } from "@/lib/env.server";
import { normaliseUgPhone } from "@/lib/subscription-rules";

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
        let body: AuthPayload = {};
        try {
          body = (await request.json()) as AuthPayload;
        } catch {
          return mobileJson({ error: "Invalid JSON request body" }, 400, request);
        }

        const action = body.action;
        const sb = await createServerAuthClient();

        // Local dev fallback mode when remote Supabase credentials are not configured
        if (!sb) {
          const { executeLocalAuth } = await import("@/integrations/supabase/local-store.server");
          if (action === "login") {
            const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
            if (!email || !body.password) {
              return mobileJson({ error: "Enter a valid email/phone and password" }, 400, request);
            }
            const res = await executeLocalAuth("signInWithPassword", {
              email,
              password: body.password,
            });
            if (res.error) return mobileJson({ error: res.error.message }, 401, request);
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
              session?: { access_token: string; refresh_token: string; expires_in?: number };
              user?: { id: string; email?: string };
            };
            if (data.user?.id) {
              const { getOrCreateUserReferralCode, registerReferralAttribution } = await import(
                "@/lib/referrals.server"
              );
              await getOrCreateUserReferralCode(data.user.id).catch(() => {});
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
            return mobileJson(
              { ok: true, message: "Password reset instructions sent if the account exists." },
              200,
              request,
            );
          }
          if (action === "change-password") {
            const authUser = await resolveMobileBearerUser(request);
            if (!authUser) {
              return mobileJson({ error: "Authentication required" }, 401, request);
            }
            if (!body.newPassword || body.newPassword.length < 8) {
              return mobileJson(
                { error: "New password must be at least 8 characters" },
                400,
                request,
              );
            }
            return mobileJson({ ok: true, message: "Password updated." }, 200, request);
          }
          if (action === "logout") {
            return mobileJson({ ok: true }, 200, request);
          }
          return mobileJson({ error: "Unsupported auth action" }, 400, request);
        }

        if (action === "login") {
          const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
          if (!email || !body.password) {
            return mobileJson(
              {
                error:
                  "Account not found or invalid credentials. Use your registered email or phone number.",
              },
              401,
              request,
            );
          }

          const { data, error } = await sb.auth.signInWithPassword({
            email,
            password: body.password,
          });
          if (error || !data.session || !data.user) {
            return mobileJson({ error: error?.message || "Invalid email or password" }, 401, request);
          }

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
            const status = /already registered|already exists/i.test(error.message) ? 409 : 400;
            return mobileJson({ error: error.message }, status, request);
          }

          // Supabase returns an empty identities array when email enumeration protection hides duplicate signups
          if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
            return mobileJson(
              { error: "An account with this email already exists. Please sign in instead." },
              409,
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
          if (!email) {
            return mobileJson(
              {
                ok: true,
                message: "If an account exists for that address, a reset link has been sent.",
              },
              200,
              request,
            );
          }
          const origin = getPublicSiteOrigin(request);
          const { error } = await sb.auth.resetPasswordForEmail(email, {
            redirectTo: `${origin}/reset-password`,
          });
          if (error) return mobileJson({ error: error.message }, 400, request);
          return mobileJson(
            {
              ok: true,
              message: "Password reset email sent. Check your inbox.",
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
            return mobileJson({ error: updateRes.error.message }, 400, request);
          }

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
            await sb.auth.signOut().catch(() => {});
          }
          return mobileJson({ ok: true }, 200, request);
        }

        return mobileJson({ error: "Unsupported auth action" }, 400, request);
      },
    },
  },
});
