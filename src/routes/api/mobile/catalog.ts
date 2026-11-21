import { createFileRoute } from "@tanstack/react-router";
import { catalogCache } from "@/lib/cache.server";
import { MOVIE_CARD_SELECT, MOVIE_SELECT, normaliseMovie } from "@/lib/catalog";
import { mobileJson, mobileOptions, resolveMobileAssetUrl } from "@/lib/mobile-auth.server";

const SERIES_LIST_SELECT =
  "id,slug,title,description,release_year,age_rating,rating,genre,vj_name,cast_members,poster_url,backdrop_url,trailer_url,is_featured,published,created_at,episodes(id,series_id,season_number,episode_number,title,duration_minutes,thumbnail_url)";

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function withCatalogCacheHeaders(res: Response, maxAge = 30, sMaxAge = 120): Response {
  const headers = new Headers(res.headers);
  headers.set(
    "Cache-Control",
    `public, max-age=${maxAge}, s-maxage=${sMaxAge}, stale-while-revalidate=300`,
  );
  return new Response(res.body, { status: res.status, headers });
}

export const Route = createFileRoute("/api/mobile/catalog")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const type = u.searchParams.get("type") ?? "home";
        const slug = u.searchParams.get("slug")?.trim() ?? "";
        const q = u.searchParams.get("q")?.trim().toLowerCase() ?? "";
        const genreSlug = u.searchParams.get("genre")?.trim().toLowerCase() ?? "";
        const categorySlug = u.searchParams.get("category")?.trim().toLowerCase() ?? "";
        const page = parsePositiveInt(u.searchParams.get("page"), 1, 500);
        const limit = parsePositiveInt(
          u.searchParams.get("limit"),
          type === "home" ? 80 : 30,
          200,
        );

        const mapMovie = (row: unknown) => {
          const m = normaliseMovie(row);
          return {
            ...m,
            poster_url: resolveMobileAssetUrl(m.poster_url, request),
            backdrop_url: resolveMobileAssetUrl(m.backdrop_url || m.poster_url, request),
            stills_url: resolveMobileAssetUrl(m.stills_url, request),
            trailer_url: resolveMobileAssetUrl(m.trailer_url, request),
          };
        };

        const mapSeries = (row: Record<string, unknown>) => {
          const rawEpisodes = Array.isArray(row["episodes"])
            ? (row["episodes"] as Record<string, unknown>[])
            : [];
          const episodes = [...rawEpisodes]
            .sort(
              (a, b) =>
                Number(a["season_number"] ?? 1) - Number(b["season_number"] ?? 1) ||
                Number(a["episode_number"] ?? 1) - Number(b["episode_number"] ?? 1),
            )
            .map((ep) => ({
              ...ep,
              thumbnail_url: resolveMobileAssetUrl(
                String(ep["thumbnail_url"] ?? row["backdrop_url"] ?? row["poster_url"] ?? ""),
                request,
              ),
            }));
          return {
            ...row,
            rating: Number(row["rating"] ?? 0),
            poster_url: resolveMobileAssetUrl(String(row["poster_url"] ?? ""), request),
            backdrop_url: resolveMobileAssetUrl(
              String(row["backdrop_url"] ?? row["poster_url"] ?? ""),
              request,
            ),
            trailer_url: resolveMobileAssetUrl(String(row["trailer_url"] ?? ""), request),
            episodes,
          };
        };

        if (type === "movie" && slug) {
          const row = await catalogCache.getOrLoad(
            `mobile:movie:${slug}`,
            async () => {
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              let { data } = await supabaseAdmin
                .from("movies")
                .select(MOVIE_SELECT)
                .eq("slug", slug)
                .maybeSingle();
              if (!data && /^[0-9a-f-]{36}$/i.test(slug)) {
                const byId = await supabaseAdmin
                  .from("movies")
                  .select(MOVIE_SELECT)
                  .eq("id", slug)
                  .maybeSingle();
                data = byId.data;
              }
              return data ?? null;
            },
            { ttlMs: 90_000, staleTtlMs: 300_000 },
          );
          if (!row) return mobileJson({ error: "Movie not found" }, 404, request);
          return withCatalogCacheHeaders(mobileJson({ movie: mapMovie(row) }, 200, request), 60, 180);
        }

        if (type === "series-detail" && slug) {
          const row = await catalogCache.getOrLoad(
            `mobile:series:${slug}`,
            async () => {
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              let { data } = await supabaseAdmin
                .from("series")
                .select("*, episodes(*)")
                .eq("slug", slug)
                .maybeSingle();
              if (!data && /^[0-9a-f-]{36}$/i.test(slug)) {
                const byId = await supabaseAdmin
                  .from("series")
                  .select("*, episodes(*)")
                  .eq("id", slug)
                  .maybeSingle();
                data = byId.data;
              }
              return data ?? null;
            },
            { ttlMs: 90_000, staleTtlMs: 300_000 },
          );
          if (!row) return mobileJson({ error: "Series not found" }, 404, request);
          return withCatalogCacheHeaders(
            mobileJson({ series: mapSeries(row as Record<string, unknown>) }, 200, request),
            60,
            180,
          );
        }

        if (type === "plans") {
          const plans = await catalogCache.getOrLoad(
            "mobile:plans",
            async () => {
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              const { data } = await supabaseAdmin
                .from("subscription_plans")
                .select("*")
                .eq("active", true)
                .order("sort_order");
              return data ?? [];
            },
            { ttlMs: 300_000, staleTtlMs: 900_000 },
          );
          return withCatalogCacheHeaders(mobileJson({ plans }, 200, request), 120, 300);
        }

        // Load shared slim catalog index from server SWR cache (1 Supabase query shared across all requests)
        const snapshot = await catalogCache.getOrLoad(
          "mobile:catalog:snapshot",
          async () => {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const [moviesRes, seriesRes, genresRes, categoriesRes, plansRes] = await Promise.all([
              supabaseAdmin
                .from("movies")
                .select(MOVIE_CARD_SELECT, { count: "exact" })
                .eq("published", true)
                .order("created_at", { ascending: false }),
              supabaseAdmin
                .from("series")
                .select(SERIES_LIST_SELECT, { count: "exact" })
                .eq("published", true)
                .order("created_at", { ascending: false }),
              supabaseAdmin.from("genres").select("*").order("name"),
              supabaseAdmin.from("categories").select("*").order("name"),
              supabaseAdmin
                .from("subscription_plans")
                .select("*")
                .eq("active", true)
                .order("sort_order"),
            ]);
            return {
              moviesRaw: moviesRes.data ?? [],
              totalMoviesAll: moviesRes.count ?? (moviesRes.data?.length ?? 0),
              seriesRaw: seriesRes.data ?? [],
              totalSeriesAll: seriesRes.count ?? (seriesRes.data?.length ?? 0),
              genres: genresRes.data ?? [],
              categories: categoriesRes.data ?? [],
              plans: plansRes.data ?? [],
            };
          },
          { ttlMs: 60_000, staleTtlMs: 300_000 },
        );

        const isFiltering = Boolean(q || genreSlug || categorySlug);
        let movies =
          type === "series" ? [] : snapshot.moviesRaw.map(mapMovie);
        let series =
          type === "movies"
            ? []
            : snapshot.seriesRaw.map((s) => mapSeries(s as unknown as Record<string, unknown>));

        if (genreSlug) {
          movies = movies.filter((m) =>
            m.genres.some(
              (g) => g.slug.toLowerCase() === genreSlug || g.name.toLowerCase() === genreSlug,
            ),
          );
          series = series.filter((s) =>
            String((s as Record<string, unknown>)["genre"] ?? "")
              .toLowerCase()
              .includes(genreSlug),
          );
        }

        if (categorySlug) {
          movies = movies.filter((m) =>
            m.categories.some(
              (c) =>
                c.slug.toLowerCase() === categorySlug || c.name.toLowerCase() === categorySlug,
            ),
          );
        }

        if (q) {
          movies = movies.filter(
            (m) =>
              m.title.toLowerCase().includes(q) ||
              m.description.toLowerCase().includes(q) ||
              m.vj_name.toLowerCase().includes(q) ||
              m.director.toLowerCase().includes(q) ||
              m.genres.some((g) => g.name.toLowerCase().includes(q)) ||
              m.cast_members.some((c) => c.toLowerCase().includes(q)),
          );
          series = series.filter((s) => {
            const title = String((s as Record<string, unknown>)["title"] ?? "").toLowerCase();
            const desc = String((s as Record<string, unknown>)["description"] ?? "").toLowerCase();
            const genre = String((s as Record<string, unknown>)["genre"] ?? "").toLowerCase();
            const vj = String((s as Record<string, unknown>)["vj_name"] ?? "").toLowerCase();
            return title.includes(q) || desc.includes(q) || genre.includes(q) || vj.includes(q);
          });
        }

        const totalMovies = isFiltering ? movies.length : snapshot.totalMoviesAll;
        const totalSeries = isFiltering ? series.length : snapshot.totalSeriesAll;

        const offset = (page - 1) * limit;
        if (type === "home") {
          movies = movies.slice(0, limit);
          series = series.slice(0, Math.min(limit, 30));
        } else {
          if (type === "movies" || type === "search") {
            movies = movies.slice(offset, offset + limit);
          }
          if (type === "series" || type === "search") {
            series = series.slice(offset, offset + limit);
          }
        }

        const res = mobileJson(
          {
            movies,
            series,
            genres: type === "search" ? [] : snapshot.genres,
            categories: type === "search" ? [] : snapshot.categories,
            plans: type === "search" ? [] : snapshot.plans,
            totalMovies,
            totalSeries,
            page,
            limit,
          },
          200,
          request,
        );
        return withCatalogCacheHeaders(res, 30, 120);
      },
    },
  },
});
