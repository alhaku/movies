import { createFileRoute } from "@tanstack/react-router";
import { syncMunowatchChannelsOnly } from "@/lib/munowatch-sync.server";

export const Route = createFileRoute("/api/munowatch/channels")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const u = new URL(request.url);
          const forceRefresh = u.searchParams.get("refresh") === "1";
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

          if (!forceRefresh) {
            const { data: cached } = await supabaseAdmin
              .from("munowatch_live_channels")
              .select(
                "id, external_id, name, category, bitrate, resolution, current_show, vj_name, viewers, thumbnail_url, synced_at",
              )
              .order("external_id");
            if (cached && cached.length > 0) {
              const publicCached = cached.map((c) => ({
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
              return new Response(JSON.stringify({ ok: true, channels: publicCached }), {
                status: 200,
                headers: {
                  "content-type": "application/json",
                  "cache-control": "public, max-age=30, stale-while-revalidate=120",
                },
              });
            }
          }

          const live = await syncMunowatchChannelsOnly(supabaseAdmin);
          const safe = live.map((c) => ({
            external_id: c.id,
            name: c.name,
            category: c.category ?? "",
            bitrate: c.bitrate ?? "",
            resolution: c.resolution ?? "",
            current_show: c.currentShow ?? "",
            vj_name: c.vj ?? "",
            viewers: c.viewers ?? "",
            thumbnail_url: c.thumbnail ?? "",
          }));
          return new Response(JSON.stringify({ ok: true, channels: safe }), {
            status: 200,
            headers: {
              "content-type": "application/json",
              "cache-control": "public, max-age=30, stale-while-revalidate=120",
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
