// Server-verified Admin Maintenance Bypass Cookie synchronization endpoint.
// Verifies the caller's Supabase Bearer JWT and server-side admin role (`has_role`)
// before issuing an HMAC-signed HttpOnly `ms_admin_bypass` cookie, or clears it for non-admins/logout.
import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import {
  clearAdminBypassCookieHeader,
  createAdminBypassCookieHeader,
} from "@/lib/maintenance.server";
import { resolveServerSupabaseConfig } from "@/lib/supabase-url.server";

async function resolveBearerUserId(request: Request): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.split(".").length !== 3) return null;

  const cfg = resolveServerSupabaseConfig();
  if (!cfg.url || !cfg.publishableKey) {
    const { verifyLocalToken } = await import("@/integrations/supabase/local-store.server");
    return verifyLocalToken(token)?.sub ?? null;
  }

  try {
    const { resolveMobileBearerUser } = await import("@/lib/mobile-auth.server");
    const resolved = await resolveMobileBearerUser(request);
    return resolved?.userId ?? null;
  } catch {
    return null;
  }
}

export async function handleAdminMaintenanceSessionRequest(request: Request): Promise<Response> {
  const corsHeaders = buildStrictCorsHeaders(request, ["POST", "OPTIONS"]);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    "CDN-Cache-Control": "no-store",
    Pragma: "no-cache",
    ...corsHeaders,
  };

  let wantsClear = false;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as { clear?: unknown };
      wantsClear = parsed.clear === true;
    }
  } catch {
    // Empty or non-JSON body defaults to checking Bearer header
  }

  if (wantsClear) {
    return new Response(JSON.stringify({ ok: true, isAdmin: false }), {
      status: 200,
      headers: {
        ...baseHeaders,
        "Set-Cookie": clearAdminBypassCookieHeader(request),
      },
    });
  }

  const userId = await resolveBearerUserId(request);
  if (!userId) {
    return new Response(JSON.stringify({ ok: true, isAdmin: false }), {
      status: 200,
      headers: {
        ...baseHeaders,
        "Set-Cookie": clearAdminBypassCookieHeader(request),
      },
    });
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  const isAdmin = !error && data === true;

  return new Response(JSON.stringify({ ok: true, isAdmin }), {
    status: 200,
    headers: {
      ...baseHeaders,
      "Set-Cookie": isAdmin
        ? createAdminBypassCookieHeader(userId, request)
        : clearAdminBypassCookieHeader(request),
    },
  });
}

export const Route = createFileRoute("/api/maintenance/admin-session")({
  server: {
    handlers: {
      POST: ({ request }) => handleAdminMaintenanceSessionRequest(request),
      OPTIONS: ({ request }) => handleAdminMaintenanceSessionRequest(request),
    },
  },
});
