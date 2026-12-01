// Public read-only Maintenance Mode status endpoint.
// Always returns fresh (no-store) safe public status without exposing admin IDs or internal settings.
import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import {
  getMaintenanceSettings,
  toPublicMaintenanceStatus,
} from "@/lib/maintenance.server";

export async function handleMaintenanceStatusRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    });
  }

  const settings = await getMaintenanceSettings({ forceRefresh: false });
  const publicStatus = toPublicMaintenanceStatus(settings);

  return new Response(JSON.stringify({ ok: true, ...publicStatus }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "CDN-Cache-Control": "no-store",
      Pragma: "no-cache",
      ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    },
  });
}

export const Route = createFileRoute("/api/maintenance/status")({
  server: {
    handlers: {
      GET: ({ request }) => handleMaintenanceStatusRequest(request),
      OPTIONS: ({ request }) => handleMaintenanceStatusRequest(request),
    },
  },
});
