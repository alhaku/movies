import { createFileRoute } from "@tanstack/react-router";
import { executeLocalAuth, executeLocalQuery, executeLocalRpc, type QueryOp } from "@/integrations/supabase/local-store.server";

import { resolveServerSupabaseConfig } from "@/lib/supabase-url.server";

function isLocalMode() {
  const cfg = resolveServerSupabaseConfig();
  return !cfg.url || !cfg.publishableKey;
}

export const Route = createFileRoute("/api/local-db")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isLocalMode()) {
          return new Response(JSON.stringify({ error: "Local DB disabled when Supabase is configured" }), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        }
        const body = (await request.json().catch(() => ({}))) as {
          kind?: "query" | "rpc" | "auth";
          query?: QueryOp;
          fn?: string;
          args?: Record<string, unknown>;
          action?: string;
          payload?: Record<string, unknown>;
        };
        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

        let result: unknown;
        if (body.kind === "query" && body.query) {
          result = executeLocalQuery(body.query);
        } else if (body.kind === "rpc" && body.fn) {
          result = executeLocalRpc(body.fn, body.args ?? {});
        } else if (body.kind === "auth" && body.action) {
          result = executeLocalAuth(body.action, body.payload ?? {}, token);
        } else {
          return new Response(JSON.stringify({ error: "Invalid request" }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
});
