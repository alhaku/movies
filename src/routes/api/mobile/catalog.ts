import { createFileRoute } from "@tanstack/react-router";
import { MOVIE_SELECT, normaliseMovie } from "@/lib/catalog";
import { mobileJson, mobileOptions, resolveMobileAssetUrl } from "@/lib/mobile-auth.server";

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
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
          type === "home" ? 150 : 60,
          200,
        );

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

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
          let { data: row } = await supabaseAdmin
            .from("movies")
            .select(MOVIE_SELECT)
            .eq("slug", slug)
            .maybeSingle();
          if (!row && /^[0-9a-f-]{36}$/i.test(slug)) {
            const byId = await supabaseAdmin
              .from("movies")
              .select(MOVIE_SELECT)
              .eq("id", slug)
              .maybeSingle();
            row = byId.data;
          }
          if (!row) return mobileJson({ error: "Movie not found" }, 404, request);
          return mobileJson({ movie: mapMovie(row) }, 200, request);
        }

        if (type === "series-detail" && slug) {
          let { data: row } = await supabaseAdmin
            .from("series")
            .select("*, episodes(*)")
            .eq("slug", slug)
            .maybeSingle();
          if (!row && /^[0-9a-f-]{36}$/i.test(slug)) {
            const byId = await supabaseAdmin
              .from("series")
              .select("*, episodes(*)")
              .eq("id", slug)
              .maybeSingle();
            row = byId.data;
          }
          if (!row) return mobileJson({ error: "Series not found" }, 404, request);
          return mobileJson({ series: mapSeries(row as Record<string, unknown>) }, 200, request);
        }

        if (type === "plans") {
          const { data: plans } = await supabaseAdmin
            .from("subscription_plans")
            .select("*")
            .eq("active", true)
            .order("sort_order");
          return mobileJson({ plans: plans ?? [] }, 200, request);
        }

        const isFiltering = Boolean(q || genreSlug || categorySlug);
        const movieFetchLimit = isFiltering ? 400 : Math.max(limit, 150);
        const seriesFetchLimit = isFiltering ? 150 : Math.max(Math.min(limit, 100), 60);

        const [moviesRes, seriesRes, genresRes, categoriesRes, plansRes] = await Promise.all([
          type === "series"
            ? Promise.resolve({ data: [], count: 0 })
            : supabaseAdmin
                .from("movies")
                .select(MOVIE_SELECT, { count: "exact" })
                .eq("published", true)
                .order("created_at", { ascending: false })
                .limit(movieFetchLimit),
          type === "movies"
            ? Promise.resolve({ data: [], count: 0 })
            : supabaseAdmin
                .from("series")
                .select("*, episodes(*)", { count: "exact" })
                .eq("published", true)
                .order("created_at", { ascending: false })
                .limit(seriesFetchLimit),
          type === "search"
            ? Promise.resolve({ data: [] })
            : supabaseAdmin.from("genres").select("*").order("name"),
          type === "search"
            ? Promise.resolve({ data: [] })
            : supabaseAdmin.from("categories").select("*").order("name"),
          type === "search"
            ? Promise.resolve({ data: [] })
            : supabaseAdmin
                .from("subscription_plans")
                .select("*")
                .eq("active", true)
                .order("sort_order"),
        ]);

        let movies = (moviesRes.data ?? []).map(mapMovie);
        let series = (seriesRes.data ?? []).map((s) => mapSeries(s as Record<string, unknown>));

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

        const totalMovies = isFiltering ? movies.length : (moviesRes.count ?? movies.length);
        const totalSeries = isFiltering ? series.length : (seriesRes.count ?? series.length);

        const offset = (page - 1) * limit;
        if (type === "movies" || type === "search") {
          movies = movies.slice(offset, offset + limit);
        }
        if (type === "series" || type === "search") {
          series = series.slice(offset, offset + limit);
        }

        return mobileJson(
          {
            movies,
            series,
            genres: genresRes.data ?? [],
            categories: categoriesRes.data ?? [],
            plans: plansRes.data ?? [],
            totalMovies,
            totalSeries,
            page,
            limit,
          },
          200,
          request,
        );
      },
    },
  },
});
