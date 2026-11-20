import { createFileRoute } from "@tanstack/react-router";
import {
  createServerAuthClient,
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";
import { normaliseUgPhone } from "@/lib/subscription-rules";

type AuthPayload = {
  action?: "login" | "signup" | "refresh" | "forgot-password" | "logout";
  identifier?: string;
  email?: string;
  password?: string;
  fullName?: string;
  phone?: string;
  refreshToken?: string;
};

async function resolveEmailFromIdentifier(identifier: string): Promise<string | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) return trimmed.toLowerCase();

  const normalizedPhone = normaliseUgPhone(trimmed);
  const candidates = [trimmed];
  if (normalizedPhone) candidates.push(normalizedPhone);

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("email, phone")
    .in("phone", candidates)
    .limit(1)
    .maybeSingle();

  return data?.email?.trim().toLowerCase() ?? null;
}

export const Route = createFileRoute("/api/mobile/auth")({
  server: {
    handlers: {
      OPTIONS: async () => mobileOptions(),
      POST: async ({ request }) => {
        let body: AuthPayload = {};
        try {
          body = (await request.json()) as AuthPayload;
        } catch {
          return mobileJson({ error: "Invalid JSON request body" }, 400);
        }

        const action = body.action;
        const sb = await createServerAuthClient();

        // Local dev fallback mode when remote Supabase credentials are not configured
        if (!sb) {
          const { executeLocalAuth } = await import("@/integrations/supabase/local-store.server");
          if (action === "login") {
            const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
            if (!email || !body.password) {
              return mobileJson({ error: "Enter a valid email/phone and password" }, 400);
            }
            const res = await executeLocalAuth("signInWithPassword", {
              email,
              password: body.password,
            });
            if (res.error) return mobileJson({ error: res.error.message }, 401);
            const data = res.data as {
              session?: { access_token: string; refresh_token: string; expires_in?: number };
              user?: { id: string; email?: string; user_metadata?: Record<string, unknown> };
            };
            return mobileJson({
              accessToken: data.session?.access_token ?? "",
              refreshToken: data.session?.refresh_token ?? "",
              expiresIn: data.session?.expires_in ?? 3600,
              user: {
                id: data.user?.id ?? "",
                email: data.user?.email ?? email,
                fullName: String(data.user?.user_metadata?.["full_name"] ?? ""),
                phone: String(data.user?.user_metadata?.["phone"] ?? ""),
              },
            });
          }

          if (action === "signup") {
            const email = (body.email ?? "").trim().toLowerCase();
            if (!email || !body.password || body.password.length < 8) {
              return mobileJson({ error: "Valid email and password (8+ chars) are required" }, 400);
            }
            const res = await executeLocalAuth("signUp", {
              email,
              password: body.password,
              data: {
                full_name: (body.fullName ?? "").trim(),
                phone: normaliseUgPhone(body.phone ?? "") ?? (body.phone ?? "").trim(),
              },
            });
            if (res.error) return mobileJson({ error: res.error.message }, 400);
            const data = res.data as {
              session?: { access_token: string; refresh_token: string; expires_in?: number };
              user?: { id: string; email?: string };
            };
            return mobileJson({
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
            });
          }

          if (action === "forgot-password") {
            return mobileJson({ ok: true, message: "Password reset instructions sent if the account exists." });
          }
          if (action === "logout") {
            return mobileJson({ ok: true });
          }
          return mobileJson({ error: "Unsupported auth action" }, 400);
        }

        if (action === "login") {
          const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
          if (!email || !body.password) {
            return mobileJson(
              { error: "Account not found or invalid credentials. Use your registered email or phone number." },
              401,
            );
          }

          const { data, error } = await sb.auth.signInWithPassword({
            email,
            password: body.password,
          });
          if (error || !data.session || !data.user) {
            return mobileJson({ error: error?.message || "Invalid email or password" }, 401);
          }

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: profile } = await supabaseAdmin
            .from("profiles")
            .select("full_name, phone, avatar_url")
            .eq("id", data.user.id)
            .maybeSingle();

          return mobileJson({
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
          });
        }

        if (action === "signup") {
          const email = (body.email ?? "").trim().toLowerCase();
          const fullName = (body.fullName ?? "").trim();
          const rawPhone = (body.phone ?? "").trim();
          const phone = normaliseUgPhone(rawPhone) ?? rawPhone;

          if (!email || !email.includes("@")) {
            return mobileJson({ error: "Enter a valid email address" }, 400);
          }
          if (!body.password || body.password.length < 8) {
            return mobileJson({ error: "Password must be at least 8 characters" }, 400);
          }

          const origin =
            process.env["PUBLIC_SITE_URL"]?.replace(/\/$/, "") || new URL(request.url).origin;

          const { data, error } = await sb.auth.signUp({
            email,
            password: body.password,
            options: {
              emailRedirectTo: `${origin}/auth`,
              data: { full_name: fullName, phone },
            },
          });

          if (error) {
            return mobileJson({ error: error.message }, 400);
          }

          if (data.user?.id) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            await supabaseAdmin
              .from("profiles")
              .upsert(
                { id: data.user.id, email, full_name: fullName, phone },
                { onConflict: "id" },
              );
          }

          return mobileJson({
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
          });
        }

        if (action === "refresh") {
          if (!body.refreshToken) {
            return mobileJson({ error: "Missing refreshToken" }, 400);
          }
          const { data, error } = await sb.auth.refreshSession({
            refresh_token: body.refreshToken,
          });
          if (error || !data.session || !data.user) {
            return mobileJson({ error: error?.message || "Session expired" }, 401);
          }
          return mobileJson({
            accessToken: data.session.access_token,
            refreshToken: data.session.refresh_token,
            expiresIn: data.session.expires_in,
            user: {
              id: data.user.id,
              email: data.user.email ?? "",
              fullName: String(data.user.user_metadata?.["full_name"] ?? ""),
              phone: String(data.user.user_metadata?.["phone"] ?? ""),
            },
          });
        }

        if (action === "forgot-password") {
          const email = await resolveEmailFromIdentifier(body.identifier || body.email || "");
          if (!email) {
            return mobileJson({
              ok: true,
              message: "If an account exists for that address, a reset link has been sent.",
            });
          }
          const origin =
            process.env["PUBLIC_SITE_URL"]?.replace(/\/$/, "") || new URL(request.url).origin;
          const { error } = await sb.auth.resetPasswordForEmail(email, {
            redirectTo: `${origin}/reset-password`,
          });
          if (error) return mobileJson({ error: error.message }, 400);
          return mobileJson({
            ok: true,
            message: "Password reset email sent. Check your inbox.",
          });
        }

        if (action === "logout") {
          const authUser = await resolveMobileBearerUser(request);
          if (authUser) {
            await sb.auth.signOut().catch(() => {});
          }
          return mobileJson({ ok: true });
        }

        return mobileJson({ error: "Unsupported auth action" }, 400);
      },
    },
  },
});
