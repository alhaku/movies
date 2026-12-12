import { createFileRoute } from "@tanstack/react-router";
import { HIDE_ALL_PUBLIC_CATALOG, MUNOWATCH_API_DISCONNECTED } from "@/lib/catalog";
import {
  assertProviderAccessForCurrentRequest,
  buildProviderDeniedJsonResponse,
  isProviderAccessDeniedError,
} from "@/lib/content-preference.server";
import { fetchLiveMunowatchMovieBySlugOrId } from "@/lib/munowatch-live.server";
import { scrubMunowatchSecrets } from "@/lib/munowatch.server";

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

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

export const Route = createFileRoute("/api/munowatch/movie/$id")({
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
            contextLabel: "api.munowatch.movie",
          });
        } catch (err) {
          if (isProviderAccessDeniedError(err)) return buildProviderDeniedJsonResponse(err);
          throw err;
        }

        const rawId = String(params.id ?? "").trim();
        if (!SAFE_ID_RE.test(rawId)) {
          return jsonResponse({ ok: false, error: "Invalid movie identifier." }, 400);
        }

        try {
          const movie = await fetchLiveMunowatchMovieBySlugOrId(rawId);
          if (!movie) {
            return jsonResponse({ ok: false, error: "Movie not found." }, 404);
          }

          return jsonResponse(
            {
              ok: true,
              movie: {
                id: movie.id,
                slug: movie.slug,
                munowatch_id: movie.munowatch_id,
                title: movie.title,
                description: movie.description,
                vj_name: movie.vj_name,
                poster_url: movie.poster_url,
                backdrop_url: movie.backdrop_url,
                release_year: movie.release_year,
                duration_minutes: movie.duration_minutes,
                genres: movie.genres,
                categories: movie.categories,
              },
            },
            200,
            "public, max-age=60, stale-while-revalidate=300",
          );
        } catch (err) {
          const message = scrubMunowatchSecrets(
            err instanceof Error ? err.message : "Failed to load movie.",
          );
          return jsonResponse({ ok: false, error: message }, 502);
        }
      },
    },
  },
});
