import { createFileRoute } from "@tanstack/react-router";
import { catalogCache } from "@/lib/cache.server";
import { getMunowatchAnalytics } from "@/lib/munowatch-sync.server";

export const Route = createFileRoute("/api/munowatch/stats")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const analytics = await catalogCache.getOrLoad(
            "munowatch:public-stats:v1",
            () => getMunowatchAnalytics(),
            { ttlMs: 1000 * 60, staleTtlMs: 1000 * 60 * 5 },
          );
          return new Response(
            JSON.stringify({
              ok: true,
              baseUrl: analytics.baseUrl,
              today: analytics.today,
              totals: analytics.totals,
              vjs: analytics.vjs,
              sections: analytics.sections,
              channelsCount: analytics.channels.length,
              scheduler: analytics.scheduler,
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "cache-control": "public, max-age=30, stale-while-revalidate=120",
              },
            },
          );
        } catch (err) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "Failed loading Munowatch statistics",
            }),
            { status: 500, headers: { "content-type": "application/json" } },
          );
        }
      },
    },
  },
});
