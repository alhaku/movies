import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { purgeAllMoviesAndResync, syncYocinemaCatalog } from "@/lib/yocinema-sync.server";

export const Route = createFileRoute("/api/cron/yocinema-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authErr = await authenticateCronRequest(request);
        if (authErr) return authErr;

        let mode: "incremental" | "full" = "incremental";
        let purgeMovies = false;
        let includeSeries = false;
        try {
          const text = await request.text();
          if (text.trim()) {
            const parsed = JSON.parse(text) as {
              mode?: unknown;
              purgeMovies?: unknown;
              includeSeries?: unknown;
            };
            if (parsed.mode === "full") mode = "full";
            if (parsed.purgeMovies === true) purgeMovies = true;
            if (parsed.includeSeries === true) includeSeries = true;
          }
        } catch {
          // Ignore empty or non-JSON cron triggers
        }

        if (purgeMovies) {
          const result = await purgeAllMoviesAndResync({
            triggerType: "scheduled",
            includeSeries,
            background: false,
          });
          return new Response(JSON.stringify(result), {
            status: result.ok ? 200 : 500,
            headers: { "content-type": "application/json" },
          });
        }

        const result = await syncYocinemaCatalog({ triggerType: "scheduled", mode });
        return new Response(JSON.stringify(result), {
          status: result.status === "failed" ? 500 : 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
});
