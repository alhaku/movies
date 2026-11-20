import { createFileRoute } from "@tanstack/react-router";
import { recordPreviewBeat, type PreviewBeatAction } from "@/lib/access.server";

async function resolveBearerUserId(request: Request): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const { resolveServerSupabaseConfig } = await import("@/lib/supabase-url.server");
  const { createDirectSupabaseFetch } = await import("@/lib/supabase-config");
  const config = resolveServerSupabaseConfig();
  if (!config.url || !config.publishableKey) {
    const { verifyLocalToken } = await import("@/integrations/supabase/local-store.server");
    const claims = verifyLocalToken(token);
    return claims?.sub ?? null;
  }

  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(config.url, config.publishableKey, {
    global: {
      fetch: createDirectSupabaseFetch(config.publishableKey),
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await sb.auth.getClaims(token);
  if (data?.claims?.sub) return data.claims.sub;
  const userRes = await sb.auth.getUser(token);
  return userRes.data?.user?.id ?? null;
}

export const Route = createFileRoute("/api/preview/beat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userId = await resolveBearerUserId(request);
        if (!userId) {
          return new Response(JSON.stringify({ error: "Authentication required" }), {
            status: 401,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        }

        let action: PreviewBeatAction = "pause";
        try {
          const body = (await request.json()) as { action?: string };
          if (body?.action === "start" || body?.action === "tick" || body?.action === "pause") {
            action = body.action;
          }
        } catch {
          // Empty or non-JSON keepalive flush defaults to "pause"
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const result = await recordPreviewBeat(supabaseAdmin, userId, action);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      },
    },
  },
});
