import { createFileRoute } from "@tanstack/react-router";
import { catalogCache } from "@/lib/cache.server";
import {
  fetchMunowatchSeries,
  normalizeVjName,
  parseMunowatchDurationMinutes,
} from "@/lib/munowatch.server";

export const Route = createFileRoute("/api/munowatch/series/$code")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const cleanCode = params.code.trim();
        if (!/^[a-zA-Z0-9_-]{1,120}$/.test(cleanCode)) {
          return new Response(JSON.stringify({ ok: false, error: "Invalid series code" }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
        try {
          const detail = await catalogCache.getOrLoad(
            `munowatch:series-detail:${cleanCode}`,
            () => fetchMunowatchSeries(cleanCode),
            { ttlMs: 1000 * 60 * 5, staleTtlMs: 1000 * 60 * 20 },
          );
          return new Response(
            JSON.stringify({
              ok: true,
              series: {
                title: detail.base_name || detail.title,
                slug: detail.slug ?? cleanCode,
                seriesCode: detail.series_code ? String(detail.series_code) : cleanCode,
                seriesCodes: (detail.series_codes ?? []).map(String),
                seasonCount: detail.season_count ?? (detail.seasons ?? []).length,
                episodeCount:
                  detail.episode_count ?? detail.count ?? (detail.episodes ?? []).length,
                vj: normalizeVjName(detail.vj),
                image: detail.image ?? "",
                description: detail.description ?? "",
                seasons: (detail.seasons ?? []).map((s) => ({
                  season: Number(s.season ?? s.season_number ?? 1) || 1,
                  title: s.title ?? "",
                  seriesCode: s.series_code ? String(s.series_code) : null,
                  count: s.count ?? (s.episodes ?? []).length,
                  episodes: (s.episodes ?? []).map((ep) => ({
                    id: String(ep.id),
                    title: ep.title ?? "",
                    season: Number(ep.season ?? ep.season_number ?? s.season ?? 1) || 1,
                    episode: Number(ep.episode ?? ep.episode_number ?? 1) || 1,
                    durationMinutes: parseMunowatchDurationMinutes(ep.duration) || 45,
                    size: ep.size ?? "",
                    image: ep.image ?? "",
                  })),
                })),
              },
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "cache-control": "public, max-age=60, stale-while-revalidate=300",
              },
            },
          );
        } catch (err) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : "Series not found on Munowatch",
            }),
            { status: 404, headers: { "content-type": "application/json" } },
          );
        }
      },
    },
  },
});
