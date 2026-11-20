// Shared authentication and response utilities for MovieStream Mobile REST API endpoints.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type MobileAuthUser = {
  userId: string;
  email: string | null;
  token: string;
};

export function mobileJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    },
  });
}

export function mobileOptions(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    },
  });
}

/**
 * Resolves a relative API/asset path (e.g. `/api/yocinema/image?...`) to an absolute URL
 * so native mobile HTTP clients (Coil, Media3 ExoPlayer, DownloadManager) can fetch it directly.
 */
export function resolveMobileAssetUrl(rawUrl: string | null | undefined, request: Request): string {
  if (!rawUrl) return "";
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const origin =
    process.env["PUBLIC_SITE_URL"]?.replace(/\/$/, "") || new URL(request.url).origin;
  return `${origin}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
}

export async function createServerAuthClient(): Promise<SupabaseClient<Database> | null> {
  const { resolveServerSupabaseConfig } = await import("@/lib/supabase-url.server");
  const { createDirectSupabaseFetch } = await import("@/lib/supabase-config");
  const config = resolveServerSupabaseConfig();
  if (!config.url || !config.publishableKey) return null;

  const { createClient } = await import("@supabase/supabase-js");
  return createClient<Database>(config.url, config.publishableKey, {
    global: { fetch: createDirectSupabaseFetch(config.publishableKey) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function resolveMobileBearerUser(request: Request): Promise<MobileAuthUser | null> {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const sb = await createServerAuthClient();
  if (!sb) {
    const { verifyLocalToken } = await import("@/integrations/supabase/local-store.server");
    const claims = verifyLocalToken(token);
    if (!claims?.sub) return null;
    return { userId: claims.sub, email: claims.email ?? null, token };
  }

  const claimsRes = await sb.auth.getClaims(token);
  if (!claimsRes.error && claimsRes.data?.claims?.sub) {
    const email =
      typeof claimsRes.data.claims.email === "string" ? claimsRes.data.claims.email : null;
    return { userId: claimsRes.data.claims.sub, email, token };
  }

  const userRes = await sb.auth.getUser(token);
  if (userRes.error || !userRes.data?.user?.id) return null;
  return {
    userId: userRes.data.user.id,
    email: userRes.data.user.email ?? null,
    token,
  };
}
