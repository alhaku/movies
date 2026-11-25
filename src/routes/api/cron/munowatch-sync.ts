import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { syncMunowatchCatalog } from "@/lib/munowatch-sync.server";

export const Route = createFileRoute("/api/cron/munowatch-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authErr = await authenticateCronRequest(request);
        if (authErr) return authErr;
        const result = await syncMunowatchCatalog({
          triggerType: "scheduled",
          discoverViaSearch: true,
          includeSeriesDetails: true,
        });
        return new Response(JSON.stringify(result), {
          status: result.status === "failed" ? 500 : 200,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      },
    },
  },
});
