// Public Read-Only Global AdBlocker Policy API Endpoint: GET /api/public/ad-blocker-config
// Returns the non-sensitive admin-configured AdBlock Shield policy enforced for all users.

import { createFileRoute } from "@tanstack/react-router";
import {
  getGlobalAdBlockerConfig,
  toPublicGlobalAdBlockerConfig,
} from "@/lib/ad-blocker-config.server";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";

export async function handlePublicAdBlockerConfigRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    });
  }

  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
      },
    });
  }

  const cfg = await getGlobalAdBlockerConfig();
  return new Response(JSON.stringify(toPublicGlobalAdBlockerConfig(cfg)), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    },
  });
}

export const Route = createFileRoute("/api/public/ad-blocker-config")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handlePublicAdBlockerConfigRequest(request),
      GET: async ({ request }) => handlePublicAdBlockerConfigRequest(request),
    },
  },
});
