import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { syncYocinemaCatalog } from "@/lib/yocinema-sync.server";

export const Route = createFileRoute("/api/cron/yocinema-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env["CRON_SECRET"];
        const auth = request.headers.get("authorization");
        const customMatch = !!(expected && auth === `Bearer ${expected}`);
        if (!customMatch) {
          const authErr = await authenticateCronRequest(request);
          if (authErr) return authErr;
        }
        const result = await syncYocinemaCatalog({ triggerType: "scheduled" });
        return new Response(JSON.stringify(result), {
          status: result.status === "failed" ? 500 : 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
});
