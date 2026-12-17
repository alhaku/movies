import { createFileRoute } from "@tanstack/react-router";
import {
  buildWeakEtag,
  catalogCache,
  getCatalogCacheVersion,
  matchesIfNoneMatch,
} from "@/lib/cache.server";
import {
  CATALOG_PROVIDER_CACHE_SCOPE,
  HIDE_ALL_PUBLIC_CATALOG,
  HIDE_MUNOWATCH_CATALOG,
  MOVIE_CARD_SELECT,
  MOVIE_SELECT,
  MUNOWATCH_API_DISCONNECTED,
  YOCINEMA_ONLY_CATALOG,
  isVisiblePublicCatalogRecord,
  normaliseMovie,
  type Movie,
} from "@/lib/catalog";
import {
  getCloudflareImageCacheVariantKey,
  resolveCachedCloudflareImageUrl,
} from "@/lib/cloudflare-images.server";
import { getBunnyCdnOriginServer } from "@/lib/env.server";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import {
  getMobileRequestOrigin,
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
} from "@/lib/mobile-auth.server";
import {
  buildRateLimitedResponse,
  checkRateLimit,
  getClientIpAddress,
} from "@/lib/rate-limit.server";
import {
  mergeMobileCatalogPayloads,
  type MobileCatalogPayloadLike,
} from "@/lib/mobile-catalog-merge.server";
import { MobileCatalogQuerySchema, parseStrictQueryParams } from "@/lib/validation.server";

const SERIES_LIST_SELECT =
  "id,slug,title,description,release_year,age_rating,rating,genre,vj_name,cast_members,poster_url,backdrop_url,trailer_url,is_featured,published,yocinema_id,created_at,episodes(id,series_id,season_number,episode_number,title,duration_minutes,thumbnail_url)";

const PAGE_CHUNK = 1000;
const MAX_MOVIES_FETCH = 6000;
const MAX_SERIES_FETCH = 3000;

function parseOptionalYear(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(n) || n < 1900 || n > 2100) return null;
  return n;
}

function splitSeriesGenres(raw: unknown): string[] {
  return String(raw ?? "")
    .split(/[,/|]/)
    .map((s) => s.trim())
    .filter(Boolean);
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
        const parsedQuery = parseStrictQueryParams(request, MobileCatalogQuerySchema);
        if (!parsedQuery.ok) return parsedQuery.response;

        const qp = parsedQuery.data;
        const type = qp.type;
        const slug = qp.slug;
        const q = qp.q.toLowerCase();
        const genreSlug = qp.genre.toLowerCase();
        const categorySlug = qp.category.toLowerCase();
        const vjFilter = qp.vj.toLowerCase();
        const yearFilter = parseOptionalYear(qp.year || null);
        const sort = qp.sort === "az" ? "title" : qp.sort;
        const catalogue = qp.catalogue;
        const page = qp.page;
        const limit = qp.limit ?? (type === "home" ? 40 : 24);

        if (q || type === "search") {
          const clientIp = getClientIpAddress(request);
          const rl = await checkRateLimit("search", clientIp);
          if (!rl.allowed) {
            return buildRateLimitedResponse(
              rl,
              buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
              "Too many search requests. Please pause a moment and try again.",
            );
          }
        }

        const assetOrigin = getMobileRequestOrigin(request);
        const cfImageKey = getCloudflareImageCacheVariantKey(request);

        const withMobileMovieAssets = (m: Movie): Movie => ({
          ...m,
          poster_url: resolveCachedCloudflareImageUrl(m.poster_url, request, "poster"),
          backdrop_url: resolveCachedCloudflareImageUrl(
            m.backdrop_url || m.poster_url,
            request,
            "banner",
          ),
          stills_url: resolveCachedCloudflareImageUrl(m.stills_url, request, "thumbnail"),
          trailer_url: resolveMobileAssetUrl(m.trailer_url, request),
        });

        const mapMovie = (row: unknown) => withMobileMovieAssets(normaliseMovie(row));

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
              thumbnail_url: resolveCachedCloudflareImageUrl(
                String(ep["thumbnail_url"] ?? row["backdrop_url"] ?? row["poster_url"] ?? ""),
                request,
                "thumbnail",
              ),
            }));
          return {
            ...row,
            vj_name: String(row["vj_name"] ?? ""),
            episode_count: episodes.length,
            rating: Number(row["rating"] ?? 0),
            poster_url: resolveCachedCloudflareImageUrl(
              String(row["poster_url"] ?? ""),
              request,
              "poster",
            ),
            backdrop_url: resolveCachedCloudflareImageUrl(
              String(row["backdrop_url"] ?? row["poster_url"] ?? ""),
              request,
              "banner",
            ),
            trailer_url: resolveMobileAssetUrl(String(row["trailer_url"] ?? ""), request),
            episodes,
          };
        };

        if (type === "movie" && slug) {
          if (HIDE_ALL_PUBLIC_CATALOG) {
            return mobileJson({ error: "Movie not found" }, 404, request);
          }
          if (slug.startsWith("axis_m_")) {
            const { loadAxisMobileMovieDetail } = await import("@/lib/mobile-axis-catalog.server");
            const axisMovie = await loadAxisMobileMovieDetail(slug, request);
            if (!axisMovie) return mobileJson({ error: "Movie not found" }, 404, request);
            return buildCachedCatalogResponse({ movie: axisMovie }, request, 60, 180, 600);
          }
          const row = await catalogCache.getOrLoad(
            `mobile:movie:v6:${CATALOG_PROVIDER_CACHE_SCOPE}:${slug}`,
            async () => {
              const [
                { supabaseAdmin },
                { checkSingleDbMovieDirectPlayable, lookupDirectCdnMovieByIdOrSlug },
              ] = await Promise.all([
                import("@/integrations/supabase/client.server"),
                import("@/lib/direct-cdn.server"),
              ]);
              let { data } = await supabaseAdmin
                .from("movies")
                .select(MOVIE_SELECT)
                .eq("slug", slug)
                .eq("published", true)
                .maybeSingle();
              if (!data && /^[0-9a-f-]{36}$/i.test(slug)) {
                const byId = await supabaseAdmin
                  .from("movies")
                  .select(MOVIE_SELECT)
                  .eq("id", slug)
                  .eq("published", true)
                  .maybeSingle();
                data = byId.data;
              }
              if (
                data &&
                isVisiblePublicCatalogRecord(data) &&
                (await checkSingleDbMovieDirectPlayable(data))
              ) {
                return data;
              }
              if (!YOCINEMA_ONLY_CATALOG) {
                const directHit = lookupDirectCdnMovieByIdOrSlug(slug);
                if (directHit) return directHit.movie;
              }
              if (!HIDE_MUNOWATCH_CATALOG && !MUNOWATCH_API_DISCONNECTED) {
                const { fetchLiveMunowatchMovieBySlugOrId } =
                  await import("@/lib/munowatch-live.server");
                const liveMovie = await fetchLiveMunowatchMovieBySlugOrId(slug);
                if (liveMovie) return liveMovie;
              }
              return null;
            },
            { ttlMs: 90_000, staleTtlMs: 300_000 },
          );
          if (!row) return mobileJson({ error: "Movie not found" }, 404, request);
          return buildCachedCatalogResponse({ movie: mapMovie(row) }, request, 60, 180, 600);
        }

        if (type === "series-detail" && slug) {
          if (HIDE_ALL_PUBLIC_CATALOG) {
            return mobileJson({ error: "Series not found" }, 404, request);
          }
          if (slug.startsWith("axis_s_")) {
            const { loadAxisMobileSeriesDetail } = await import("@/lib/mobile-axis-catalog.server");
            const axisSeries = await loadAxisMobileSeriesDetail(slug, request);
            if (!axisSeries) return mobileJson({ error: "Series not found" }, 404, request);
            return buildCachedCatalogResponse({ series: axisSeries }, request, 60, 180, 600);
          }
          const row = await catalogCache.getOrLoad(
            `mobile:series:${CATALOG_PROVIDER_CACHE_SCOPE}:${slug}`,
            async () => {
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              let { data } = await supabaseAdmin
                .from("series")
                .select("*, episodes(*)")
                .eq("slug", slug)
                .eq("published", true)
                .maybeSingle();
              if (!data && /^[0-9a-f-]{36}$/i.test(slug)) {
                const byId = await supabaseAdmin
                  .from("series")
                  .select("*, episodes(*)")
                  .eq("id", slug)
                  .eq("published", true)
                  .maybeSingle();
                data = byId.data;
              }
              if (data && isVisiblePublicCatalogRecord(data)) return data;
              if (!HIDE_MUNOWATCH_CATALOG && !MUNOWATCH_API_DISCONNECTED) {
                const { fetchLiveMunowatchSeriesBySlugOrId } =
                  await import("@/lib/munowatch-live.server");
                const liveSeries = await fetchLiveMunowatchSeriesBySlugOrId(slug);
                if (liveSeries) return liveSeries;
              }
              return null;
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

        const emptyCatalogPayload = (): MobileCatalogPayloadLike => ({
          movies: [],
          series: [],
          genres: [],
          categories: [],
          vjs: [],
          years: [],
          genreSections: [],
          plans: [],
          totalMovies: 0,
          totalSeries: 0,
          page,
          limit,
          hasMoreMovies: false,
          hasMoreSeries: false,
        });

        const cdnOriginKey = getBunnyCdnOriginServer() ?? "origin";
        const effectiveAxisGenreSlug =
          genreSlug ||
          (categorySlug &&
          categorySlug !== "non-translated" &&
          categorySlug !== "nigeria" &&
          categorySlug !== "nollywood"
            ? categorySlug
            : "");

        const loadAxisPayload = async (
          axisFeedMode: "non-translated" | "nigeria" | "any",
          effectiveLimit: number,
        ): Promise<MobileCatalogPayloadLike> => {
          if (HIDE_ALL_PUBLIC_CATALOG) {
            return emptyCatalogPayload();
          }
          const result = await catalogCache.getOrLoad(
            `mobile:axis:resp:v4:${axisFeedMode}:${assetOrigin}:${cfImageKey}:${JSON.stringify([
              type,
              q,
              effectiveAxisGenreSlug,
              yearFilter,
              sort,
              page,
              effectiveLimit,
            ])}`,
            async () => {
              const [{ loadAxisMobileCatalog }, { supabaseAdmin }] = await Promise.all([
                import("@/lib/mobile-axis-catalog.server"),
                import("@/integrations/supabase/client.server"),
              ]);
              const plansRes =
                (type === "home" || type === "facets") && page === 1
                  ? await supabaseAdmin
                      .from("subscription_plans")
                      .select("*")
                      .eq("active", true)
                      .order("sort_order")
                  : { data: [] };
              return loadAxisMobileCatalog({
                type,
                q,
                genreSlug: effectiveAxisGenreSlug,
                yearFilter,
                sort,
                page,
                limit: effectiveLimit,
                plans: plansRes.data ?? [],
                request,
                feedMode: axisFeedMode,
              });
            },
            { ttlMs: 5 * 60_000, staleTtlMs: 15 * 60_000 },
          );
          return result as unknown as MobileCatalogPayloadLike;
        };

        const loadSoftwatchPayload = async (
          effectiveLimit: number,
        ): Promise<MobileCatalogPayloadLike> => {
          const responseCacheKey = `mobile:sw:resp:v8:${CATALOG_PROVIDER_CACHE_SCOPE}:${assetOrigin}:${cdnOriginKey}:${cfImageKey}:${JSON.stringify(
            [type, q, genreSlug, categorySlug, vjFilter, yearFilter, sort, page, effectiveLimit],
          )}`;

          return catalogCache.getOrLoad(
            responseCacheKey,
            async () => {
              // Load full paginated slim catalog index once across all filter/page requests
              // (paginates past PostgREST's 1,000-row limit to stay 100% synced with website catalog)
              const snapshot = await catalogCache.getOrLoad(
                `mobile:catalog:snapshot:v6:${CATALOG_PROVIDER_CACHE_SCOPE}`,
                async () => {
                  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

                  if (HIDE_ALL_PUBLIC_CATALOG) {
                    const plansRes = await supabaseAdmin
                      .from("subscription_plans")
                      .select("*")
                      .eq("active", true)
                      .order("sort_order");
                    return {
                      moviesRaw: [],
                      totalMoviesAll: 0,
                      seriesRaw: [],
                      totalSeriesAll: 0,
                      genres: [],
                      categories: [],
                      plans: plansRes.data ?? [],
                    };
                  }

                  const fetchAllMovies = async () => {
                    const { loadDirectPlayableDbMovieIds, mergeDbMoviesWithDirectCdnCatalog } =
                      await import("@/lib/direct-cdn.server");
                    const directDbMovieIdsPromise = loadDirectPlayableDbMovieIds();
                    const rows: unknown[] = [];
                    for (let offset = 0; offset < MAX_MOVIES_FETCH; offset += PAGE_CHUNK) {
                      let query = supabaseAdmin
                        .from("movies")
                        .select(MOVIE_CARD_SELECT)
                        .eq("published", true);
                      if (YOCINEMA_ONLY_CATALOG) {
                        query = query.not("yocinema_id", "is", null).neq("yocinema_id", "");
                      }
                      const { data, error } = await query
                        .order("created_at", { ascending: false })
                        .range(offset, offset + PAGE_CHUNK - 1);
                      if (error || !data || data.length === 0) break;
                      rows.push(...data.filter(isVisiblePublicCatalogRecord));
                      if (data.length < PAGE_CHUNK) break;
                    }
                    const normalizedDb = rows.map(normaliseMovie);
                    const directDbMovieIds = await directDbMovieIdsPromise;
                    if (!YOCINEMA_ONLY_CATALOG) {
                      return mergeDbMoviesWithDirectCdnCatalog(normalizedDb, { directDbMovieIds });
                    }
                    return normalizedDb;
                  };

                  const fetchAllSeries = async () => {
                    const rows: Record<string, unknown>[] = [];
                    for (let offset = 0; offset < MAX_SERIES_FETCH; offset += PAGE_CHUNK) {
                      let query = supabaseAdmin
                        .from("series")
                        .select(SERIES_LIST_SELECT)
                        .eq("published", true);
                      if (YOCINEMA_ONLY_CATALOG) {
                        query = query.not("yocinema_id", "is", null).neq("yocinema_id", "");
                      }
                      const { data, error } = await query
                        .order("created_at", { ascending: false })
                        .range(offset, offset + PAGE_CHUNK - 1);
                      if (error || !data || data.length === 0) break;
                      const visible = (data as unknown as Record<string, unknown>[]).filter(
                        isVisiblePublicCatalogRecord,
                      );
                      rows.push(...visible);
                      if (data.length < PAGE_CHUNK) break;
                    }
                    return rows;
                  };

                  const liveCatalogPromise =
                    !HIDE_MUNOWATCH_CATALOG && !MUNOWATCH_API_DISCONNECTED
                      ? import("@/lib/munowatch-live.server")
                          .then((m) => m.loadLiveMunowatchCatalog())
                          .catch(() => ({ movies: [] as Movie[], series: [] }))
                      : Promise.resolve({ movies: [] as Movie[], series: [] });

                  const [
                    dbMoviesRaw,
                    dbSeriesRaw,
                    liveCatalog,
                    genresRes,
                    categoriesRes,
                    plansRes,
                  ] = await Promise.all([
                    fetchAllMovies(),
                    fetchAllSeries(),
                    liveCatalogPromise,
                    supabaseAdmin.from("genres").select("*").order("name"),
                    supabaseAdmin.from("categories").select("*").order("name"),
                    supabaseAdmin
                      .from("subscription_plans")
                      .select("*")
                      .eq("active", true)
                      .order("sort_order"),
                  ]);

                  // Merge DB movies + live Munowatch movies without duplicates
                  const seenMovieKeys = new Set<string>();
                  const moviesRaw: Movie[] = [];
                  for (const m of dbMoviesRaw) {
                    const key = m.munowatch_id ? `mw:${m.munowatch_id}` : `slug:${m.slug}`;
                    if (!seenMovieKeys.has(key)) {
                      seenMovieKeys.add(key);
                      moviesRaw.push(m);
                    }
                  }
                  for (const m of liveCatalog.movies) {
                    const key = m.munowatch_id ? `mw:${m.munowatch_id}` : `slug:${m.slug}`;
                    if (!seenMovieKeys.has(key)) {
                      seenMovieKeys.add(key);
                      moviesRaw.push(m);
                    }
                  }

                  // Merge DB series + live Munowatch series without duplicates
                  const seenSeriesSlugs = new Set<string>();
                  const seriesRaw: Record<string, unknown>[] = [];
                  for (const s of dbSeriesRaw) {
                    const sSlug = String(s["slug"] ?? "");
                    if (sSlug) seenSeriesSlugs.add(sSlug);
                    seriesRaw.push(s);
                  }
                  for (const s of liveCatalog.series) {
                    if (!seenSeriesSlugs.has(s.slug)) {
                      seenSeriesSlugs.add(s.slug);
                      seriesRaw.push({ ...s, episodes: [] } as unknown as Record<string, unknown>);
                    }
                  }

                  return {
                    moviesRaw,
                    totalMoviesAll: moviesRaw.length,
                    seriesRaw,
                    totalSeriesAll: seriesRaw.length,
                    genres: genresRes.data ?? [],
                    categories: categoriesRes.data ?? [],
                    plans: plansRes.data ?? [],
                  };
                },
                { ttlMs: 60_000, staleTtlMs: 300_000, allowDistributed: false },
              );

              const includeTaxonomy = (type === "home" && page === 1) || type === "facets";
              const needMovies = type !== "series" || includeTaxonomy;
              const needSeries = type !== "movies" || includeTaxonomy;

              const allMappedMovies: Movie[] = needMovies ? snapshot.moviesRaw : [];
              const allMappedSeries = needSeries ? snapshot.seriesRaw.map((s) => mapSeries(s)) : [];

              const isFiltering = Boolean(q || genreSlug || categorySlug || vjFilter || yearFilter);
              let movies: Movie[] = type === "series" ? [] : allMappedMovies;
              let series = type === "movies" ? [] : allMappedSeries;

              if (genreSlug) {
                movies = movies.filter((m) =>
                  m.genres.some(
                    (g) =>
                      g.slug.toLowerCase() === genreSlug ||
                      g.name.toLowerCase() === genreSlug ||
                      g.name.toLowerCase().includes(genreSlug),
                  ),
                );
                series = series.filter((s) =>
                  splitSeriesGenres((s as Record<string, unknown>)["genre"]).some(
                    (g) =>
                      g.toLowerCase() === genreSlug ||
                      g.toLowerCase().replace(/\s+/g, "-") === genreSlug ||
                      g.toLowerCase().includes(genreSlug),
                  ),
                );
              }

              if (categorySlug) {
                movies = movies.filter(
                  (m) =>
                    m.categories.some(
                      (c) =>
                        c.slug.toLowerCase() === categorySlug ||
                        c.name.toLowerCase() === categorySlug,
                    ) ||
                    m.genres.some(
                      (g) =>
                        g.slug.toLowerCase() === categorySlug ||
                        g.name.toLowerCase() === categorySlug,
                    ),
                );
                series = series.filter((s) =>
                  splitSeriesGenres((s as Record<string, unknown>)["genre"]).some(
                    (g) =>
                      g.toLowerCase() === categorySlug ||
                      g.toLowerCase().replace(/\s+/g, "-") === categorySlug,
                  ),
                );
              }

              if (vjFilter) {
                movies = movies.filter((m) => m.vj_name.trim().toLowerCase() === vjFilter);
                series = series.filter(
                  (s) =>
                    String((s as Record<string, unknown>)["vj_name"] ?? "")
                      .trim()
                      .toLowerCase() === vjFilter,
                );
              }

              if (yearFilter !== null) {
                movies = movies.filter((m) => m.release_year === yearFilter);
                series = series.filter(
                  (s) => Number((s as Record<string, unknown>)["release_year"] ?? 0) === yearFilter,
                );
              }

              if (q) {
                movies = movies.filter(
                  (m) =>
                    m.title.toLowerCase().includes(q) ||
                    m.description.toLowerCase().includes(q) ||
                    m.vj_name.toLowerCase().includes(q) ||
                    m.director.toLowerCase().includes(q) ||
                    String(m.release_year).includes(q) ||
                    m.genres.some((g) => g.name.toLowerCase().includes(q)) ||
                    m.categories.some((c) => c.name.toLowerCase().includes(q)) ||
                    m.cast_members.some((c) => c.toLowerCase().includes(q)),
                );
                series = series.filter((s) => {
                  const row = s as Record<string, unknown>;
                  const title = String(row["title"] ?? "").toLowerCase();
                  const desc = String(row["description"] ?? "").toLowerCase();
                  const genre = String(row["genre"] ?? "").toLowerCase();
                  const vj = String(row["vj_name"] ?? "").toLowerCase();
                  const yearStr = String(row["release_year"] ?? "");
                  const cast = Array.isArray(row["cast_members"])
                    ? (row["cast_members"] as unknown[]).map((c) => String(c).toLowerCase())
                    : [];
                  return (
                    title.includes(q) ||
                    desc.includes(q) ||
                    genre.includes(q) ||
                    vj.includes(q) ||
                    yearStr.includes(q) ||
                    cast.some((c) => c.includes(q))
                  );
                });

                // Enrich with live Munowatch `/search?q=...` so mobile search discovers full catalog
                if (q.length >= 2 && !HIDE_MUNOWATCH_CATALOG && !MUNOWATCH_API_DISCONNECTED) {
                  const { searchLiveMunowatch } = await import("@/lib/munowatch-live.server");
                  const liveSearch = await searchLiveMunowatch(
                    qp.q,
                    type === "movies" ? "movie" : type === "series" ? "series" : "all",
                    { maxWaitMs: 1_200 },
                  ).catch(() => ({ movies: [] as Movie[], series: [] }));

                  if (type !== "series" && liveSearch.movies.length > 0) {
                    const seen = new Set(movies.map((m) => m.munowatch_id || m.slug));
                    for (const lm of liveSearch.movies) {
                      const key = lm.munowatch_id || lm.slug;
                      if (!seen.has(key)) {
                        seen.add(key);
                        movies.push(lm);
                      }
                    }
                  }
                  if (type !== "movies" && liveSearch.series.length > 0) {
                    const seenS = new Set(
                      series.map((s) => String((s as Record<string, unknown>)["slug"] ?? "")),
                    );
                    for (const ls of liveSearch.series) {
                      if (!seenS.has(ls.slug)) {
                        seenS.add(ls.slug);
                        series.push(
                          mapSeries({ ...ls, episodes: [] } as unknown as Record<string, unknown>),
                        );
                      }
                    }
                  }
                }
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

                series = [...series].sort((a, b) => {
                  const ra = a as Record<string, unknown>;
                  const rb = b as Record<string, unknown>;
                  const yearA = Number(ra["release_year"] ?? 0);
                  const yearB = Number(rb["release_year"] ?? 0);
                  const ratingA = Number(ra["rating"] ?? 0);
                  const ratingB = Number(rb["rating"] ?? 0);
                  const titleA = String(ra["title"] ?? "");
                  const titleB = String(rb["title"] ?? "");
                  const createdA = String(ra["created_at"] ?? "");
                  const createdB = String(rb["created_at"] ?? "");
                  return sort === "newest" || sort === "latest"
                    ? yearB - yearA || createdB.localeCompare(createdA)
                    : sort === "rating"
                      ? ratingB - ratingA || yearB - yearA
                      : sort === "title"
                        ? titleA.localeCompare(titleB)
                        : 0;
                });
              }

              const totalMovies = isFiltering ? movies.length : snapshot.totalMoviesAll;
              const totalSeries = isFiltering ? series.length : snapshot.totalSeriesAll;

              // Build synced taxonomy: genres, categories, VJs, release years, and genre rows
              let sortedGenres: Array<{ id: string; name: string; slug: string; count: number }> =
                [];
              let sortedCategories: Array<{
                id: string;
                name: string;
                slug: string;
                description?: string;
                count: number;
              }> = [];
              let sortedVjs: Array<{
                name: string;
                movieCount: number;
                seriesCount: number;
                totalCount: number;
              }> = [];
              let sortedYears: Array<{
                year: number;
                movieCount: number;
                seriesCount: number;
                totalCount: number;
              }> = [];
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
                      .slice(0, 15)
                      .map(withMobileMovieAssets),
                  }));

                // Categories with live counts (include DB categories + any categories on direct-link movies)
                const catMetaMap = new Map<
                  string,
                  { id: string; name: string; slug: string; description: string; count: number }
                >();
                for (const c of (snapshot.categories ?? []) as Array<{
                  id: string;
                  name: string;
                  slug: string;
                  description?: string;
                }>) {
                  catMetaMap.set(c.slug, {
                    id: c.id,
                    name: c.name,
                    slug: c.slug,
                    description: c.description ?? "",
                    count: 0,
                  });
                }
                for (const m of allMappedMovies) {
                  for (const c of m.categories) {
                    let entry = catMetaMap.get(c.slug);
                    if (!entry) {
                      entry = {
                        id: c.id,
                        name: c.name,
                        slug: c.slug,
                        description: "",
                        count: 0,
                      };
                      catMetaMap.set(c.slug, entry);
                    }
                    entry.count += 1;
                  }
                }
                sortedCategories = Array.from(catMetaMap.values()).sort(
                  (a, b) => b.count - a.count || a.name.localeCompare(b.name),
                );

                // VJs across movies & series
                const vjMap = new Map<
                  string,
                  { name: string; movieCount: number; seriesCount: number }
                >();
                const addVj = (rawName: string, kind: "movie" | "series") => {
                  const trimmed = rawName.trim();
                  if (!trimmed) return;
                  const key = trimmed.toLowerCase();
                  let entry = vjMap.get(key);
                  if (!entry) {
                    entry = { name: trimmed, movieCount: 0, seriesCount: 0 };
                    vjMap.set(key, entry);
                  }
                  if (kind === "movie") entry.movieCount += 1;
                  else entry.seriesCount += 1;
                };
                for (const m of allMappedMovies) addVj(m.vj_name, "movie");
                for (const s of allMappedSeries) {
                  addVj(String((s as Record<string, unknown>)["vj_name"] ?? ""), "series");
                }
                sortedVjs = Array.from(vjMap.values())
                  .map((v) => ({ ...v, totalCount: v.movieCount + v.seriesCount }))
                  .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name));

                // Release years across movies & series
                const yearMap = new Map<number, { movieCount: number; seriesCount: number }>();
                const addYear = (yr: number, kind: "movie" | "series") => {
                  if (!Number.isFinite(yr) || yr < 1900 || yr > 2100) return;
                  const entry = yearMap.get(yr) ?? { movieCount: 0, seriesCount: 0 };
                  if (kind === "movie") entry.movieCount += 1;
                  else entry.seriesCount += 1;
                  yearMap.set(yr, entry);
                };
                for (const m of allMappedMovies) addYear(m.release_year, "movie");
                for (const s of allMappedSeries) {
                  addYear(Number((s as Record<string, unknown>)["release_year"] ?? 0), "series");
                }
                sortedYears = Array.from(yearMap.entries())
                  .map(([year, counts]) => ({
                    year,
                    movieCount: counts.movieCount,
                    seriesCount: counts.seriesCount,
                    totalCount: counts.movieCount + counts.seriesCount,
                  }))
                  .sort((a, b) => b.year - a.year);
              }

              const offset = (page - 1) * effectiveLimit;
              if (type === "facets") {
                movies = [];
                series = [];
              } else if (type === "home") {
                movies = movies.slice(0, effectiveLimit);
                series = series.slice(0, Math.min(effectiveLimit, 24));
              } else {
                if (type === "movies" || type === "search") {
                  movies = movies.slice(offset, offset + effectiveLimit);
                }
                if (type === "series" || type === "search") {
                  series = series.slice(offset, offset + effectiveLimit);
                }
              }

              const pagedMovies = movies.map(withMobileMovieAssets);

              return {
                movies: pagedMovies as unknown as Array<Record<string, unknown>>,
                series: series as Array<Record<string, unknown>>,
                genres: includeTaxonomy ? sortedGenres : [],
                categories: includeTaxonomy ? sortedCategories : [],
                vjs: includeTaxonomy ? sortedVjs : [],
                years: includeTaxonomy ? sortedYears : [],
                genreSections: includeTaxonomy
                  ? genreSections.map((sec) => ({
                      ...sec,
                      movies: sec.movies as unknown as Array<Record<string, unknown>>,
                    }))
                  : [],
                plans: includeTaxonomy ? snapshot.plans : [],
                totalMovies,
                totalSeries,
                page,
                limit: effectiveLimit,
                hasMoreMovies: offset + movies.length < totalMovies,
                hasMoreSeries: offset + series.length < totalSeries,
              };
            },
            { ttlMs: 45_000, staleTtlMs: 240_000 },
          );
        };

        const isNigeriaAxisRequest =
          catalogue === "nigeria" ||
          (catalogue !== "translated" &&
            (categorySlug === "nigeria" || categorySlug === "nollywood"));

        const isNonTranslatedAxisRequest =
          catalogue === "non_translated" ||
          ((catalogue === "all" || catalogue === "") && categorySlug === "non-translated");

        const maxAge = type === "search" ? 30 : 45;
        const sMaxAge = type === "search" ? 90 : 180;

        if (isNigeriaAxisRequest) {
          if (q.length >= 2 && !vjFilter) {
            const [axisRes, swRes] = await Promise.all([
              loadAxisPayload("nigeria", limit),
              loadSoftwatchPayload(limit).catch(() => null),
            ]);
            const merged = swRes
              ? mergeMobileCatalogPayloads(axisRes, swRes, { mode: "append" })
              : axisRes;
            return buildCachedCatalogResponse(
              { ...merged, page, limit },
              request,
              maxAge,
              sMaxAge,
              300,
            );
          }
          const axisPayload = await loadAxisPayload("nigeria", limit);
          return buildCachedCatalogResponse(axisPayload, request, maxAge, sMaxAge, 300);
        }

        if (isNonTranslatedAxisRequest) {
          if (q.length >= 2 && !vjFilter) {
            const [axisRes, swRes] = await Promise.all([
              loadAxisPayload("non-translated", limit),
              loadSoftwatchPayload(limit).catch(() => null),
            ]);
            const merged = swRes
              ? mergeMobileCatalogPayloads(axisRes, swRes, { mode: "append" })
              : axisRes;
            return buildCachedCatalogResponse(
              { ...merged, page, limit },
              request,
              maxAge,
              sMaxAge,
              300,
            );
          }
          const axisPayload = await loadAxisPayload("non-translated", limit);
          return buildCachedCatalogResponse(axisPayload, request, maxAge, sMaxAge, 300);
        }

        if (catalogue === "translated") {
          if (q.length >= 2 && !vjFilter) {
            const [swRes, axisRes] = await Promise.all([
              loadSoftwatchPayload(limit),
              loadAxisPayload("any", Math.min(limit, 30)).catch(() => null),
            ]);
            const merged = axisRes
              ? mergeMobileCatalogPayloads(swRes, axisRes, { mode: "append" })
              : swRes;
            return buildCachedCatalogResponse(
              { ...merged, page, limit },
              request,
              maxAge,
              sMaxAge,
              300,
            );
          }
          const swPayload = await loadSoftwatchPayload(limit);
          return buildCachedCatalogResponse(swPayload, request, maxAge, sMaxAge, 300);
        }

        // Unified catalog (`catalogue === "all"` or omitted): combine SoftWatch + YoCinema Axis
        // so Mobile & TV apps show the complete website library (Translated + Originals + Nollywood).
        if (vjFilter) {
          const swPayload = await loadSoftwatchPayload(limit);
          return buildCachedCatalogResponse(swPayload, request, maxAge, sMaxAge, 300);
        }

        const isPagedFeed = type === "movies" || type === "series";
        const softwatchLimit = isPagedFeed ? Math.ceil(limit / 2) : limit;
        const axisLimit = isPagedFeed ? Math.max(12, Math.floor(limit / 2)) : Math.min(40, limit);

        const [swRes, axisRes] = await Promise.all([
          loadSoftwatchPayload(softwatchLimit),
          loadAxisPayload("any", axisLimit).catch(() => null),
        ]);

        const unifiedPayload = axisRes
          ? {
              ...mergeMobileCatalogPayloads(swRes, axisRes, {
                mode: "interleave",
                maxMovies: type === "home" ? Math.max(limit, 48) : undefined,
                maxSeries: type === "home" ? 32 : undefined,
              }),
              page,
              limit,
            }
          : swRes;

        return buildCachedCatalogResponse(unifiedPayload, request, maxAge, sMaxAge, 300);
      },
    },
  },
});
