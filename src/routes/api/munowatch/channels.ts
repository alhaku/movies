import { createFileRoute } from "@tanstack/react-router";
import { getSyncedMunowatchChannels } from "@/lib/munowatch-sync.server";

export const Route = createFileRoute("/api/munowatch/channels")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const u = new URL(request.url);
          const forceRefresh = u.searchParams.get("refresh") === "1";
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

          const rows = await getSyncedMunowatchChannels(supabaseAdmin, { forceRefresh });
          const publicChannels = rows.map((c) => ({
            id: c.id,
            external_id: c.external_id,
            name: c.name,
            category: c.category ?? "",
            bitrate: c.bitrate ?? "",
            resolution: c.resolution ?? "",
            current_show: c.current_show ?? "",
            vj_name: c.vj_name ?? "",
            viewers: c.viewers ?? "",
            thumbnail_url: c.thumbnail_url ?? "",
            synced_at: c.synced_at,
          }));

          return new Response(JSON.stringify({ ok: true, channels: publicChannels }), {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": forceRefresh
                ? "no-store"
                : "public, max-age=30, stale-while-revalidate=120",
            },
          });
        } catch (err) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "Failed loading channels",
            }),
            { status: 500, headers: { "content-type": "application/json" } },
          );
        }
      },
    },
  },
});
