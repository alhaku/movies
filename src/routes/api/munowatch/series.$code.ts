import { createFileRoute } from "@tanstack/react-router";
import { HIDE_ALL_PUBLIC_CATALOG, MUNOWATCH_API_DISCONNECTED } from "@/lib/catalog";
import {
  assertProviderAccessForCurrentRequest,
  buildProviderDeniedJsonResponse,
  isProviderAccessDeniedError,
} from "@/lib/content-preference.server";
import { fetchLiveMunowatchSeriesBySlugOrId } from "@/lib/munowatch-live.server";
import { scrubMunowatchSecrets } from "@/lib/munowatch.server";

const SAFE_CODE_RE = /^[a-zA-Z0-9_-]{1,120}$/;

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

export const Route = createFileRoute("/api/munowatch/series/$code")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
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
            contextLabel: "api.munowatch.series",
          });
        } catch (err) {
          if (isProviderAccessDeniedError(err)) return buildProviderDeniedJsonResponse(err);
          throw err;
        }

        const rawCode = String(params.code ?? "").trim();
        if (!SAFE_CODE_RE.test(rawCode)) {
          return jsonResponse({ ok: false, error: "Invalid series identifier." }, 400);
        }

        try {
          const series = await fetchLiveMunowatchSeriesBySlugOrId(rawCode);
          if (!series) {
            return jsonResponse({ ok: false, error: "Series not found." }, 404);
          }

          return jsonResponse(
            {
              ok: true,
              series: {
                id: series.id,
                slug: series.slug,
                munowatch_id: series.munowatch_id,
                munowatch_series_code: series.munowatch_series_code,
                title: series.title,
                description: series.description,
                vj_name: series.vj_name,
                poster_url: series.poster_url,
                backdrop_url: series.backdrop_url,
                release_year: series.release_year,
                genre: series.genre,
                episode_count: series.episodes.length,
                episodes: series.episodes.map((ep) => ({
                  id: ep.id,
                  munowatch_id: ep.munowatch_id,
                  season_number: ep.season_number,
                  episode_number: ep.episode_number,
                  title: ep.title,
                  duration_minutes: ep.duration_minutes,
                  thumbnail_url: ep.thumbnail_url,
                })),
              },
            },
            200,
            "public, max-age=60, stale-while-revalidate=300",
          );
        } catch (err) {
          const message = scrubMunowatchSecrets(
            err instanceof Error ? err.message : "Failed to load series.",
          );
          return jsonResponse({ ok: false, error: message }, 502);
        }
      },
    },
  },
});
