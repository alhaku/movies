import { createFileRoute } from "@tanstack/react-router";
import {
  buildWeakEtag,
  catalogCache,
  getCatalogCacheVersion,
  matchesIfNoneMatch,
} from "@/lib/cache.server";
import { MOVIE_CARD_SELECT, MOVIE_SELECT, normaliseMovie } from "@/lib/catalog";
import { getBunnyCdnOriginServer } from "@/lib/env.server";
import {
  getMobileRequestOrigin,
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
} from "@/lib/mobile-auth.server";

const SERIES_LIST_SELECT =
  "id,slug,title,description,release_year,age_rating,rating,genre,vj_name,cast_members,poster_url,backdrop_url,trailer_url,is_featured,published,created_at,episodes(id,series_id,season_number,episode_number,title,duration_minutes,thumbnail_url)";

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

/**
 * Serializes a public catalog JSON response with RFC-compliant weak ETag,
 * 304 Not Modified support, and aligned browser + CDN SWR caching headers.
 * Never used for authenticated, account, payment, or stream endpoints.
 */
function buildCachedCatalogResponse(
  payload: unknown,
  request: Request,
  maxAge = 30,
  sMaxAge = 120,
  swr = 300,
): Response {
  const json = JSON.stringify(payload);
  const etag = buildWeakEtag(json, getCatalogCacheVersion());
  const baseHeaders = new Headers(mobileJson({}, 200, request).headers);
  baseHeaders.set(
    "Cache-Control",
    `public, max-age=${maxAge}, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
  );
  baseHeaders.set(
    "CDN-Cache-Control",
    `public, max-age=${sMaxAge}, stale-while-revalidate=${swr}, stale-if-error=3600`,
  );
  baseHeaders.set(
    "Vercel-CDN-Cache-Control",
    `public, max-age=${sMaxAge}, stale-while-revalidate=${swr}, stale-if-error=3600`,
  );
  baseHeaders.set("ETag", etag);

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  return new Response(json, { status: 200, headers: baseHeaders });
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
        const sort = u.searchParams.get("sort")?.trim().toLowerCase() ?? "";
        const page = parsePositiveInt(u.searchParams.get("page"), 1, 500);
        const limit = parsePositiveInt(
          u.searchParams.get("limit"),
          type === "home" ? 40 : 24,
          120,
        );
        const assetOrigin = getMobileRequestOrigin(request);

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
          return buildCachedCatalogResponse({ movie: mapMovie(row) }, request, 60, 180, 600);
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
          return buildCachedCatalogResponse(
            { series: mapSeries(row as Record<string, unknown>) },
            request,
            60,
            180,
            600,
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
          return buildCachedCatalogResponse({ plans }, request, 120, 300, 900);
        }

        // Cache pre-filtered, paginated response per normalized query key + connected asset origin + CDN origin
        const cdnOriginKey = getBunnyCdnOriginServer() ?? "origin";
        const responseCacheKey = `mobile:resp:${assetOrigin}:${cdnOriginKey}:${JSON.stringify([
          type,
          q,
          genreSlug,
          categorySlug,
          sort,
          page,
          limit,
        ])}`;

        const payload = await catalogCache.getOrLoad(
          responseCacheKey,
          async () => {
            // Load shared slim catalog index once across all filter/page requests
            const snapshot = await catalogCache.getOrLoad(
              "mobile:catalog:snapshot",
              async () => {
                const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
                const [moviesRes, seriesRes, genresRes, categoriesRes, plansRes] =
                  await Promise.all([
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

            const allMappedMovies = type === "series" ? [] : snapshot.moviesRaw.map(mapMovie);
            const isFiltering = Boolean(q || genreSlug || categorySlug);
            let movies = allMappedMovies;
            let series =
              type === "movies"
                ? []
                : snapshot.seriesRaw.map((s) => mapSeries(s as unknown as Record<string, unknown>));

            if (genreSlug) {
              movies = movies.filter((m) =>
                m.genres.some(
                  (g) =>
                    g.slug.toLowerCase() === genreSlug || g.name.toLowerCase() === genreSlug,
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
                    c.slug.toLowerCase() === categorySlug ||
                    c.name.toLowerCase() === categorySlug,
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
                const desc = String(
                  (s as Record<string, unknown>)["description"] ?? "",
                ).toLowerCase();
                const genre = String((s as Record<string, unknown>)["genre"] ?? "").toLowerCase();
                const vj = String((s as Record<string, unknown>)["vj_name"] ?? "").toLowerCase();
                return (
                  title.includes(q) || desc.includes(q) || genre.includes(q) || vj.includes(q)
                );
              });
            }

            if (sort) {
              const primaryGenre = (m: (typeof movies)[number]) =>
                m.genres
                  .map((g) => g.name.trim())
                  .filter(Boolean)
                  .sort((a, b) => a.localeCompare(b))[0] ?? "Uncategorized";

              movies = [...movies].sort((a, b) =>
                sort === "category"
                  ? primaryGenre(a).localeCompare(primaryGenre(b)) ||
                    b.release_year - a.release_year ||
                    b.rating - a.rating
                  : sort === "newest" || sort === "latest"
                    ? b.release_year - a.release_year || b.created_at.localeCompare(a.created_at)
                    : sort === "rating"
                      ? b.rating - a.rating
                      : sort === "popular"
                        ? b.view_count - a.view_count
                        : sort === "title"
                          ? a.title.localeCompare(b.title)
                          : 0,
              );
            }

            const totalMovies = isFiltering ? movies.length : snapshot.totalMoviesAll;
            const totalSeries = isFiltering ? series.length : snapshot.totalSeriesAll;

            const includeTaxonomy = type === "home" && page === 1;

            // Build YoCinema API category counts + per-category movie rows for Home
            let sortedGenres: Array<{ id: string; name: string; slug: string; count: number }> = [];
            let genreSections: Array<{
              id: string;
              name: string;
              slug: string;
              count: number;
              movies: typeof allMappedMovies;
            }> = [];

            if (includeTaxonomy) {
              const buckets = new Map<
                string,
                { id: string; name: string; slug: string; movies: typeof allMappedMovies }
              >();
              for (const g of snapshot.genres) {
                buckets.set(g.slug, { id: g.id, name: g.name, slug: g.slug, movies: [] });
              }
              for (const m of allMappedMovies) {
                for (const g of m.genres) {
                  let bucket = buckets.get(g.slug);
                  if (!bucket) {
                    bucket = { id: g.id, name: g.name, slug: g.slug, movies: [] };
                    buckets.set(g.slug, bucket);
                  }
                  bucket.movies.push(m);
                }
              }

              const orderedBuckets = Array.from(buckets.values()).sort(
                (a, b) => b.movies.length - a.movies.length || a.name.localeCompare(b.name),
              );

              sortedGenres = orderedBuckets.map((b) => ({
                id: b.id,
                name: b.name,
                slug: b.slug,
                count: b.movies.length,
              }));

              genreSections = orderedBuckets
                .filter((b) => b.movies.length > 0)
                .map((b) => ({
                  id: b.id,
                  name: b.name,
                  slug: b.slug,
                  count: b.movies.length,
                  movies: [...b.movies]
                    .sort(
                      (a, c) =>
                        c.release_year - a.release_year ||
                        c.rating - a.rating ||
                        c.created_at.localeCompare(a.created_at),
                    )
                    .slice(0, 15),
                }));
            }

            const offset = (page - 1) * limit;
            if (type === "home") {
              movies = movies.slice(0, limit);
              series = series.slice(0, Math.min(limit, 24));
            } else {
              if (type === "movies" || type === "search") {
                movies = movies.slice(offset, offset + limit);
              }
              if (type === "series" || type === "search") {
                series = series.slice(offset, offset + limit);
              }
            }

            return {
              movies,
              series,
              genres: includeTaxonomy ? sortedGenres : [],
              categories: includeTaxonomy ? snapshot.categories : [],
              genreSections: includeTaxonomy ? genreSections : [],
              plans: includeTaxonomy ? snapshot.plans : [],
              totalMovies,
              totalSeries,
              page,
              limit,
              hasMoreMovies: offset + movies.length < totalMovies,
              hasMoreSeries: offset + series.length < totalSeries,
            };
          },
          { ttlMs: 45_000, staleTtlMs: 240_000 },
        );

        const maxAge = type === "search" ? 30 : 45;
        const sMaxAge = type === "search" ? 90 : 180;
        return buildCachedCatalogResponse(payload, request, maxAge, sMaxAge, 300);
      },
    },
  },
});
