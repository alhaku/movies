import { createFileRoute } from "@tanstack/react-router";
import { HIDE_ALL_PUBLIC_CATALOG, MUNOWATCH_API_DISCONNECTED } from "@/lib/catalog";
import { loadLiveMunowatchCatalog } from "@/lib/munowatch-live.server";
import { getMunowatchAnalytics } from "@/lib/munowatch-sync.server";
import { scrubMunowatchSecrets } from "@/lib/munowatch.server";
import {
  assertProviderAccessForCurrentRequest,
  buildProviderDeniedJsonResponse,
  ProviderAccessDeniedError,
} from "@/lib/content-preference.server";

function jsonResponse(payload: unknown, status = 200, cacheControl = "no-store"): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
    },
  });
}

export const Route = createFileRoute("/api/munowatch/stats")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (MUNOWATCH_API_DISCONNECTED || HIDE_ALL_PUBLIC_CATALOG) {
          return jsonResponse(
            {
              ok: false,
              error: "Munowatch movie API is disconnected.",
              code: "API_DISCONNECTED",
            },
            410,
          );
        }

        try {
          await assertProviderAccessForCurrentRequest("translated", {
            request,
            contextLabel: "/api/munowatch/stats",
          });
        } catch (err) {
          if (err instanceof ProviderAccessDeniedError) {
            return buildProviderDeniedJsonResponse(err);
          }
          throw err;
        }

        try {
          const [analytics, live] = await Promise.all([
            getMunowatchAnalytics().catch(() => null),
            loadLiveMunowatchCatalog().catch(() => ({ movies: [], series: [] })),
          ]);

          return jsonResponse(
            {
              ok: true,
              live: {
                moviesCount: live.movies.length,
                seriesCount: live.series.length,
                totalItems: live.movies.length + live.series.length,
              },
              ...(analytics
                ? {
                    today: analytics.today,
                    totals: analytics.totals,
                    scheduler: analytics.scheduler,
                  }
                : {}),
            },
            200,
            "public, max-age=60, stale-while-revalidate=300",
          );
        } catch (err) {
          const message = scrubMunowatchSecrets(
            err instanceof Error ? err.message : "Failed to load Munowatch stats.",
          );
          return jsonResponse({ ok: false, error: message }, 502);
        }
      },
    },
  },
});
