import { createFileRoute } from "@tanstack/react-router";
import { catalogCache } from "@/lib/cache.server";
import {
  fetchMunowatchMovie,
  normalizeVjName,
  parseMunowatchDurationMinutes,
  parseMunowatchSizeBytes,
} from "@/lib/munowatch.server";

export const Route = createFileRoute("/api/munowatch/movie/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const cleanId = params.id.trim();
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleanId)) {
          return new Response(JSON.stringify({ ok: false, error: "Invalid movie ID" }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
        try {
          const detail = await catalogCache.getOrLoad(
            `munowatch:movie-detail:${cleanId}`,
            () => fetchMunowatchMovie(cleanId),
            { ttlMs: 1000 * 60 * 5, staleTtlMs: 1000 * 60 * 15 },
          );
          return new Response(
            JSON.stringify({
              ok: true,
              movie: {
                id: String(detail.id),
                title: detail.title,
                description: detail.description ?? "",
                vj: normalizeVjName(detail.vj),
                image: detail.image ?? "",
                size: detail.size ?? "",
                sizeBytes: parseMunowatchSizeBytes(detail.size),
                durationMinutes:
                  parseMunowatchDurationMinutes(detail.duration) ||
                  parseMunowatchDurationMinutes(detail.ldur),
                timestamp: detail.timestamp ?? null,
                seriesCode: detail.series_code ? String(detail.series_code) : null,
                mediaType: detail.media_type ?? detail.type ?? "MOVIE",
                isSeries: Boolean(detail.is_series),
                playable: Boolean(detail.playingurl || detail.streamurl),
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
              error: err instanceof Error ? err.message : "Movie not found on Munowatch",
            }),
            { status: 404, headers: { "content-type": "application/json" } },
          );
        }
      },
    },
  },
});
