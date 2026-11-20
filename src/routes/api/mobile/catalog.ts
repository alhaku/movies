import { createFileRoute } from "@tanstack/react-router";
import { MOVIE_SELECT, normaliseMovie } from "@/lib/catalog";
import { mobileJson, mobileOptions, resolveMobileAssetUrl } from "@/lib/mobile-auth.server";

export const Route = createFileRoute("/api/mobile/catalog")({
  server: {
    handlers: {
      OPTIONS: async () => mobileOptions(),
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const type = u.searchParams.get("type") ?? "home";
        const slug = u.searchParams.get("slug");
        const q = u.searchParams.get("q")?.trim().toLowerCase() ?? "";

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
          const { data: row } = await supabaseAdmin
            .from("movies")
            .select(MOVIE_SELECT)
            .eq("slug", slug)
            .maybeSingle();
          if (!row) return mobileJson({ error: "Movie not found" }, 404);
          return mobileJson({ movie: mapMovie(row) });
        }

        if (type === "series-detail" && slug) {
          const { data: row } = await supabaseAdmin
            .from("series")
            .select("*, episodes(*)")
            .eq("slug", slug)
            .maybeSingle();
          if (!row) return mobileJson({ error: "Series not found" }, 404);
          return mobileJson({ series: mapSeries(row as Record<string, unknown>) });
        }

        if (type === "plans") {
          const { data: plans } = await supabaseAdmin
            .from("subscription_plans")
            .select("*")
            .eq("active", true)
            .order("sort_order");
          return mobileJson({ plans: plans ?? [] });
        }

        const [moviesRes, seriesRes, genresRes, categoriesRes, plansRes] = await Promise.all([
          supabaseAdmin
            .from("movies")
            .select(MOVIE_SELECT)
            .eq("published", true)
            .order("created_at", { ascending: false })
            .limit(150),
          supabaseAdmin
            .from("series")
            .select("*, episodes(*)")
            .eq("published", true)
            .order("created_at", { ascending: false })
            .limit(60),
          supabaseAdmin.from("genres").select("*").order("name"),
          supabaseAdmin.from("categories").select("*").order("name"),
          supabaseAdmin
            .from("subscription_plans")
            .select("*")
            .eq("active", true)
            .order("sort_order"),
        ]);

        let movies = (moviesRes.data ?? []).map(mapMovie);
        let series = (seriesRes.data ?? []).map((s) => mapSeries(s as Record<string, unknown>));

        if (q) {
          movies = movies.filter(
            (m) =>
              m.title.toLowerCase().includes(q) ||
              m.description.toLowerCase().includes(q) ||
              m.vj_name.toLowerCase().includes(q) ||
              m.genres.some((g) => g.name.toLowerCase().includes(q)) ||
              m.cast_members.some((c) => c.toLowerCase().includes(q)),
          );
          series = series.filter((s) => {
            const title = String((s as Record<string, unknown>)["title"] ?? "").toLowerCase();
            const desc = String((s as Record<string, unknown>)["description"] ?? "").toLowerCase();
            const genre = String((s as Record<string, unknown>)["genre"] ?? "").toLowerCase();
            return title.includes(q) || desc.includes(q) || genre.includes(q);
          });
        }

        return mobileJson({
          movies,
          series,
          genres: genresRes.data ?? [],
          categories: categoriesRes.data ?? [],
          plans: plansRes.data ?? [],
        });
      },
    },
  },
});
