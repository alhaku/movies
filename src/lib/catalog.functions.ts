import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CATALOG_PROVIDER_CACHE_SCOPE,
  HIDE_ALL_PUBLIC_CATALOG,
  HIDE_YOCINEMA_CATALOG,
  MOVIE_CARD_SELECT,
  MOVIE_SELECT,
  SERIES_CARD_SELECT,
  YOCINEMA_ONLY_CATALOG,
  hasCategory,
  hasGenre,
  isVisiblePublicCatalogRecord,
  normaliseMovie,
  normaliseSeriesCard,
  slugifyCatalogLabel,
  type CatalogMediaType,
  type CatalogNamedFacet,
  type CatalogSearchItem,
  type CatalogSearchResult,
  type CatalogSummary,
  type CatalogVjFacet,
  type CatalogYearFacet,
  type GenreRow,
  type HomepageCatalog,
  type Movie,
  type PaginatedMoviesResult,
  type QuickSearchItem,
  type QuickSearchResult,
  type QuickSearchShortcut,
  type SeriesCardItem,
} from "./catalog";

const ROW_CAP = 14;
const HOMEPAGE_CATEGORY_ROWS_CAP = 10;

/** Returns the primary YoCinema API category/genre name used when sorting movies by category. */
export function getPrimaryYocinemaCategory(movie: Movie): string {
  const first = movie.genres
    .map((g) => g.name.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))[0];
  return first || "Uncategorized";
}

/** Sorts movies alphabetically by their primary YoCinema API category/genre, then newest & highest rated. */
export function sortMoviesByYocinemaCategory(movies: Movie[]): Movie[] {
  return [...movies].sort((a, b) => {
    const catCmp = getPrimaryYocinemaCategory(a).localeCompare(getPrimaryYocinemaCategory(b));
    if (catCmp !== 0) return catCmp;
    const yearDiff = b.release_year - a.release_year;
    if (yearDiff !== 0) return yearDiff;
    const ratingDiff = b.rating - a.rating;
    if (ratingDiff !== 0) return ratingDiff;
    return a.title.localeCompare(b.title);
  });
}

/** Groups movies by all synced YoCinema API categories/genres, ordered by movie count descending. */
export function groupMoviesByYocinemaCategories(
  movies: Movie[],
  genres: Array<{ id: string; name: string; slug: string }>,
  rowCap = ROW_CAP,
): GenreRow[] {
  const bySlug = new Map<string, { id: string; name: string; slug: string; movies: Movie[] }>();
  for (const g of genres) {
    bySlug.set(g.slug, { id: g.id, name: g.name, slug: g.slug, movies: [] });
  }
  for (const m of movies) {
    for (const g of m.genres) {
      let bucket = bySlug.get(g.slug);
      if (!bucket) {
        bucket = { id: g.id, name: g.name, slug: g.slug, movies: [] };
        bySlug.set(g.slug, bucket);
      }
      bucket.movies.push(m);
    }
  }

  return Array.from(bySlug.values())
    .filter((b) => b.movies.length > 0)
    .sort((a, b) => b.movies.length - a.movies.length || a.name.localeCompare(b.name))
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
        .slice(0, rowCap),
    }));
}

const CATALOG_PAGE_CHUNK = 1000;
const CATALOG_MAX_MOVIES = 6000;
const CATALOG_MAX_SERIES = 3000;

/**
 * Loads ALL published slim movies in 1,000-row pages on the server and caches them via SWR
 * (60s fresh, 5m stale-while-revalidate, in-flight deduplicated).
 * Paginating beyond PostgREST's 1,000-row default ensures older release years, YoCinema genres,
 * categories, and VJs are never silently cut off.
 */
async function getCachedSlimMovies(): Promise<Movie[]> {
  if (HIDE_ALL_PUBLIC_CATALOG) return [];
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    `catalog:movies:slim:v7:${CATALOG_PROVIDER_CACHE_SCOPE}`,
    async () => {
      const [{ supabaseAdmin }, { loadLiveMunowatchCatalog }] = await Promise.all([
        import("@/integrations/supabase/client.server"),
        import("./munowatch-live.server"),
      ]);
      const [liveCatalog, dbMovies] = await Promise.all([
        loadLiveMunowatchCatalog().catch(() => ({ movies: [] as Movie[], series: [] })),
        (async () => {
          const all: Movie[] = [];
          for (let from = 0; from < CATALOG_MAX_MOVIES; from += CATALOG_PAGE_CHUNK) {
            const to = from + CATALOG_PAGE_CHUNK - 1;
            let query = supabaseAdmin
              .from("movies")
              .select(MOVIE_CARD_SELECT)
              .eq("published", true);
            if (YOCINEMA_ONLY_CATALOG) {
              query = query.not("yocinema_id", "is", null).neq("yocinema_id", "");
            }
            const { data, error } = await query
              .order("created_at", { ascending: false })
              .range(from, to);
            if (error) break;
            const rawBatch = data ?? [];
            const batch = rawBatch.filter(isVisiblePublicCatalogRecord).map(normaliseMovie);
            all.push(...batch);
            if (rawBatch.length < CATALOG_PAGE_CHUNK) break;
          }
          return all;
        })(),
      ]);

      // Merge live Munowatch dashboard movies first, then any non-YoCinema DB movies without duplicating IDs/slugs
      const seenIds = new Set<string>();
      const seenSlugs = new Set<string>();
      const seenMunowatchIds = new Set<string>();
      const merged: Movie[] = [];

      for (const m of liveCatalog.movies) {
        if (!m.id || !m.slug || seenIds.has(m.id) || seenSlugs.has(m.slug)) continue;
        seenIds.add(m.id);
        seenSlugs.add(m.slug);
        if (m.munowatch_id) seenMunowatchIds.add(m.munowatch_id);
        merged.push(m);
      }

      for (const m of dbMovies) {
        if (!m.id || !m.slug || seenIds.has(m.id) || seenSlugs.has(m.slug)) continue;
        if (m.munowatch_id && seenMunowatchIds.has(m.munowatch_id)) continue;
        seenIds.add(m.id);
        seenSlugs.add(m.slug);
        if (m.munowatch_id) seenMunowatchIds.add(m.munowatch_id);
        merged.push(m);
      }

      return merged;
    },
    { ttlMs: 60_000, staleTtlMs: 300_000, allowDistributed: false },
  );
}

/** Loads ALL published slim series with episode counts and normalized genres/VJs via SWR cache. */
async function getCachedSlimSeries(): Promise<SeriesCardItem[]> {
  if (HIDE_ALL_PUBLIC_CATALOG) return [];
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    `catalog:series:slim:v2:${CATALOG_PROVIDER_CACHE_SCOPE}`,
    async () => {
      const [{ supabaseAdmin }, { loadLiveMunowatchCatalog }] = await Promise.all([
        import("@/integrations/supabase/client.server"),
        import("./munowatch-live.server"),
      ]);
      const [liveCatalog, dbSeries] = await Promise.all([
        loadLiveMunowatchCatalog().catch(() => ({ movies: [], series: [] as SeriesCardItem[] })),
        (async () => {
          const all: SeriesCardItem[] = [];
          for (let from = 0; from < CATALOG_MAX_SERIES; from += CATALOG_PAGE_CHUNK) {
            const to = from + CATALOG_PAGE_CHUNK - 1;
            let query = supabaseAdmin
              .from("series")
              .select(SERIES_CARD_SELECT)
              .eq("published", true);
            if (YOCINEMA_ONLY_CATALOG) {
              query = query.not("yocinema_id", "is", null).neq("yocinema_id", "");
            }
            const { data, error } = await query
              .order("created_at", { ascending: false })
              .range(from, to);
            if (error) {
              if (from === 0) return [];
              break;
            }
            const rawBatch = data ?? [];
            const batch = rawBatch.filter(isVisiblePublicCatalogRecord).map(normaliseSeriesCard);
            all.push(...batch);
            if (rawBatch.length < CATALOG_PAGE_CHUNK) break;
          }
          return all;
        })(),
      ]);

      const seenIds = new Set<string>();
      const seenSlugs = new Set<string>();
      const merged: SeriesCardItem[] = [];
      for (const s of [...liveCatalog.series, ...dbSeries]) {
        if (!s.id || !s.slug || seenIds.has(s.id) || seenSlugs.has(s.slug)) continue;
        seenIds.add(s.id);
        seenSlugs.add(s.slug);
        merged.push(s);
      }
      return merged;
    },
    { ttlMs: 60_000, staleTtlMs: 300_000, allowDistributed: false },
  );
}

const VALID_MIN_YEAR = 1950;

function isValidCatalogYear(year: number): boolean {
  return Number.isInteger(year) && year >= VALID_MIN_YEAR && year <= new Date().getUTCFullYear() + 2;
}

function tokenizeSearchQuery(raw: string): string[] {
  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

type SearchableFields = {
  kind: "movie" | "series";
  title: string;
  description: string;
  release_year: number;
  vj_name: string;
  director: string;
  country: string;
  cast_members: string[];
  genreNames: string[];
  genreSlugs: string[];
  categoryNames: string[];
  categorySlugs: string[];
  rating: number;
  view_count: number;
  created_at: string;
};

function movieToSearchable(m: Movie): SearchableFields {
  return {
    kind: "movie",
    title: m.title,
    description: m.description,
    release_year: m.release_year,
    vj_name: m.vj_name,
    director: m.director,
    country: m.country,
    cast_members: m.cast_members,
    genreNames: m.genres.map((g) => g.name),
    genreSlugs: m.genres.map((g) => g.slug),
    categoryNames: m.categories.map((c) => c.name),
    categorySlugs: m.categories.map((c) => c.slug),
    rating: m.rating,
    view_count: m.view_count,
    created_at: m.created_at,
  };
}

function seriesToSearchable(s: SeriesCardItem): SearchableFields {
  return {
    kind: "series",
    title: s.title,
    description: s.description,
    release_year: s.release_year,
    vj_name: s.vj_name,
    director: "",
    country: s.country,
    cast_members: s.cast_members,
    genreNames: s.genres.map((g) => g.name),
    genreSlugs: s.genres.map((g) => g.slug),
    categoryNames: ["TV Series"],
    categorySlugs: ["tv-series"],
    rating: s.rating,
    view_count: s.episode_count,
    created_at: s.created_at,
  };
}

/**
 * Multi-token relevance scorer across title, genres, categories, VJ (with or without "VJ " prefix),
 * release year, cast, director, country, media kind ("series"/"movie"), and synopsis.
 * Returns 0 when the item does not match all query tokens.
 */
function scoreSearchFields(fields: SearchableFields, rawQuery: string, tokens: string[]): number {
  if (!rawQuery || tokens.length === 0) return 1;

  const title = fields.title.toLowerCase();
  const vj = fields.vj_name.toLowerCase();
  const vjWithPrefix = vj ? `vj ${vj}` : "";
  const yearStr = String(fields.release_year || "");
  const director = fields.director.toLowerCase();
  const country = fields.country.toLowerCase();
  const desc = fields.description.toLowerCase();
  const cast = fields.cast_members.map((c) => c.toLowerCase());
  const genres = fields.genreNames.map((g) => g.toLowerCase());
  const genreSlugs = fields.genreSlugs.map((g) => g.toLowerCase());
  const categories = fields.categoryNames.map((c) => c.toLowerCase());
  const categorySlugs = fields.categorySlugs.map((c) => c.toLowerCase());
  const kindKeywords =
    fields.kind === "series" ? ["series", "tv", "show", "shows", "season", "episodes"] : ["movie", "movies", "film", "films"];

  // Every query token must match at least one searchable attribute (allowing "vj junior" or "action 2024")
  let tokenScore = 0;
  let titleTokenHits = 0;
  for (const tok of tokens) {
    if (tok === "vj" && vj) {
      tokenScore += 8;
      continue;
    }
    if (title.includes(tok)) {
      titleTokenHits++;
      tokenScore += title.startsWith(tok) ? 30 : 22;
      continue;
    }
    if (genres.some((g) => g.includes(tok)) || genreSlugs.some((s) => s.includes(tok))) {
      tokenScore += 18;
      continue;
    }
    if (categories.some((c) => c.includes(tok)) || categorySlugs.some((s) => s.includes(tok))) {
      tokenScore += 16;
      continue;
    }
    if (vj && (vj.includes(tok) || vjWithPrefix.includes(tok))) {
      tokenScore += 18;
      continue;
    }
    if (yearStr === tok) {
      tokenScore += 15;
      continue;
    }
    if (cast.some((c) => c.includes(tok)) || (director && director.includes(tok))) {
      tokenScore += 14;
      continue;
    }
    if (country && country.includes(tok)) {
      tokenScore += 10;
      continue;
    }
    if (kindKeywords.includes(tok)) {
      tokenScore += 8;
      continue;
    }
    if (desc && desc.includes(tok)) {
      tokenScore += 5;
      continue;
    }
    return 0;
  }

  let bonus = 0;
  if (title === rawQuery) bonus += 120;
  else if (title.startsWith(rawQuery)) bonus += 85;
  else if (title.includes(rawQuery)) bonus += 60;
  else if (titleTokenHits === tokens.length) bonus += 40;

  if (vj && (vj === rawQuery || vjWithPrefix === rawQuery)) bonus += 45;
  if (genres.some((g) => g === rawQuery)) bonus += 35;
  if (categories.some((c) => c === rawQuery)) bonus += 30;

  return tokenScore + bonus;
}

function matchesFacetFilters(
  fields: SearchableFields,
  filters: { genre: string; category: string; year: string; vj: string },
): boolean {
  if (filters.genre) {
    const gMatch =
      fields.genreSlugs.some((s) => s === filters.genre) ||
      fields.genreNames.some((n) => slugifyCatalogLabel(n) === filters.genre);
    if (!gMatch) return false;
  }
  if (filters.category) {
    const cMatch =
      fields.categorySlugs.some((s) => s === filters.category) ||
      fields.categoryNames.some((n) => slugifyCatalogLabel(n) === filters.category);
    if (!cMatch) return false;
  }
  if (filters.year && String(fields.release_year) !== filters.year) return false;
  if (filters.vj && fields.vj_name.toLowerCase() !== filters.vj) return false;
  return true;
}

function buildFacetsFromItems(items: SearchableFields[]): {
  genres: CatalogNamedFacet[];
  categories: CatalogNamedFacet[];
  vjs: CatalogVjFacet[];
  years: CatalogYearFacet[];
} {
  const genreMap = new Map<string, { name: string; slug: string; count: number }>();
  const categoryMap = new Map<string, { name: string; slug: string; count: number }>();
  const vjMap = new Map<string, { name: string; count: number }>();
  const yearMap = new Map<number, number>();

  for (const item of items) {
    for (let i = 0; i < item.genreSlugs.length; i++) {
      const slug = item.genreSlugs[i]!;
      const name = item.genreNames[i] ?? slug;
      const prev = genreMap.get(slug);
      if (prev) prev.count++;
      else genreMap.set(slug, { name, slug, count: 1 });
    }
    for (let i = 0; i < item.categorySlugs.length; i++) {
      const slug = item.categorySlugs[i]!;
      const name = item.categoryNames[i] ?? slug;
      const prev = categoryMap.get(slug);
      if (prev) prev.count++;
      else categoryMap.set(slug, { name, slug, count: 1 });
    }
    if (item.vj_name) {
      const key = item.vj_name.toLowerCase();
      const prev = vjMap.get(key);
      if (prev) prev.count++;
      else vjMap.set(key, { name: item.vj_name, count: 1 });
    }
    if (isValidCatalogYear(item.release_year)) {
      yearMap.set(item.release_year, (yearMap.get(item.release_year) ?? 0) + 1);
    }
  }

  return {
    genres: [...genreMap.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    ),
    categories: [...categoryMap.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    ),
    vjs: [...vjMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    years: [...yearMap.entries()]
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => b.year - a.year),
  };
}

/** Curated, capped homepage payload grouped by YoCinema API categories (~60-150 slim movies instead of 490+ full rows). */
export const fetchHomepageCatalog = createServerFn({ method: "GET" }).handler(
  async (): Promise<HomepageCatalog> => {
    if (HIDE_ALL_PUBLIC_CATALOG) {
      return {
        featured: null,
        featuredList: [],
        trending: [],
        latest: [],
        most: [],
        action: [],
        comedy: [],
        romance: [],
        horror: [],
        african: [],
        recommended: [],
        categoryRows: [],
        topVjs: [],
        totalCount: 0,
      };
    }
    const { catalogCache } = await import("./cache.server");
    const payload = await catalogCache.getOrLoad(
      `catalog:homepage:v6:${CATALOG_PROVIDER_CACHE_SCOPE}`,
      async () => {
        const [movies, genres] = await Promise.all([
          getCachedSlimMovies(),
          fetchCatalogGenres(),
        ]);
        const by = (fn: (m: Movie) => boolean) => movies.filter(fn).slice(0, ROW_CAP);
        const sorted = (f: (a: Movie, b: Movie) => number) => [...movies].sort(f).slice(0, ROW_CAP);

        const trendingList = by((m) => hasCategory(m, "trending"));
        const effectiveTrending =
          trendingList.length > 0 ? trendingList : sorted((a, b) => b.rating - a.rating);
        const categoryRows = groupMoviesByYocinemaCategories(movies, genres, ROW_CAP).slice(
          0,
          HOMEPAGE_CATEGORY_ROWS_CAP,
        );

        const vjCounts = new Map<string, { name: string; totalCount: number }>();
        for (const m of movies) {
          const cleanVj = m.vj_name.trim().replace(/^vj\s+/i, "").trim();
          if (!cleanVj) continue;
          const key = cleanVj.toLowerCase();
          const prev = vjCounts.get(key);
          if (prev) prev.totalCount++;
          else vjCounts.set(key, { name: cleanVj, totalCount: 1 });
        }
        const topVjs = [...vjCounts.values()]
          .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name))
          .slice(0, 14);

        const explicitFeatured = movies.filter((m) => m.is_featured).slice(0, 8);
        const featuredList: Movie[] = [...explicitFeatured];
        if (featuredList.length < 2) {
          const seen = new Set(featuredList.map((m) => m.id));
          for (const candidate of [...effectiveTrending, ...movies]) {
            if (seen.has(candidate.id)) continue;
            seen.add(candidate.id);
            featuredList.push(candidate);
            if (featuredList.length >= 6) break;
          }
        }

        const hasCategoryRows = categoryRows.length > 0;

        return {
          featured: featuredList[0] ?? movies[0] ?? null,
          featuredList,
          trending: effectiveTrending,
          latest: sorted(
            (a, b) => b.release_year - a.release_year || b.created_at.localeCompare(a.created_at),
          ),
          most: sorted((a, b) => b.view_count - a.view_count),
          action: hasCategoryRows ? [] : by((m) => hasGenre(m, "action")),
          comedy: hasCategoryRows ? [] : by((m) => hasGenre(m, "comedy")),
          romance: hasCategoryRows ? [] : by((m) => hasGenre(m, "romance")),
          horror: hasCategoryRows ? [] : by((m) => hasGenre(m, "horror")),
          african: by((m) => hasCategory(m, "african")),
          recommended: sorted((a, b) => b.rating - a.rating),
          categoryRows,
          topVjs,
          totalCount: movies.length,
        };
      },
      { ttlMs: 60_000, staleTtlMs: 300_000 },
    );

    // Fire-and-forget server keep-alive & Hop-1 pre-warm for featured/trending movies (throttled every 6m)
    if (!HIDE_YOCINEMA_CATALOG) {
      const warmIds = [...(payload.featuredList ?? []), ...(payload.trending ?? []).slice(0, 4)]
        .map((m) => m?.yocinema_id)
        .filter((id): id is string => Boolean(id));
      if (warmIds.length > 0) {
        void import("./yocinema.server")
          .then((yo) => yo.scheduleYocinemaWarmup(warmIds))
          .catch(() => {});
      }
    }

    return payload;
  },
);

const paginatedSchema = z.object({
  q: z.string().max(120).optional(),
  genre: z.string().max(80).optional(),
  category: z.string().max(80).optional(),
  year: z.string().max(8).optional(),
  vj: z.string().max(80).optional(),
  sort: z.string().max(32).optional(),
  page: z.number().int().min(1).max(5000).optional(),
  limit: z.number().int().min(1).max(60).optional(),
});

const catalogSearchSchema = paginatedSchema.extend({
  type: z.enum(["all", "movie", "series"]).optional(),
});

/** Unified server-side search & browse across Movies AND TV Series with updated Genres, Categories, VJs, and Years facets. */
export const fetchCatalogSearch = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => catalogSearchSchema.parse(d ?? {}))
  .handler(async ({ data }): Promise<CatalogSearchResult> => {
    const limit = data.limit ?? 24;
    if (HIDE_ALL_PUBLIC_CATALOG) {
      return {
        items: [],
        total: 0,
        page: 1,
        limit,
        totalPages: 1,
        hasMore: false,
        counts: { movies: 0, series: 0, all: 0 },
        genres: [],
        categories: [],
        vjs: [],
        years: [],
      };
    }
    const { catalogCache } = await import("./cache.server");
    const q = (data.q ?? "").trim().toLowerCase();
    const type: CatalogMediaType = data.type ?? "all";
    const genre = (data.genre ?? "").trim().toLowerCase();
    const category = (data.category ?? "").trim().toLowerCase();
    const year = (data.year ?? "").trim();
    const vj = (data.vj ?? "").trim().toLowerCase();
    const sort = (data.sort ?? "relevance").trim().toLowerCase();
    const requestedPage = Math.max(1, data.page ?? 1);

    const cacheKey = `catalog:unified:v6:${CATALOG_PROVIDER_CACHE_SCOPE}:${JSON.stringify([q, type, genre, category, year, vj, sort, requestedPage, limit])}`;

    return catalogCache.getOrLoad(
      cacheKey,
      async () => {
        const { searchLiveMunowatch } = await import("./munowatch-live.server");
        const [baseMovies, baseSeries, liveHits] = await Promise.all([
          getCachedSlimMovies(),
          getCachedSlimSeries(),
          q.length >= 2
            ? searchLiveMunowatch(q, type).catch(() => ({ movies: [] as Movie[], series: [] as SeriesCardItem[] }))
            : Promise.resolve({ movies: [] as Movie[], series: [] as SeriesCardItem[] }),
        ]);

        const movieBySlug = new Map<string, Movie>();
        for (const m of [...liveHits.movies, ...baseMovies]) {
          if (!movieBySlug.has(m.slug)) movieBySlug.set(m.slug, m);
        }
        const seriesBySlug = new Map<string, SeriesCardItem>();
        for (const s of [...liveHits.series, ...baseSeries]) {
          if (!seriesBySlug.has(s.slug)) seriesBySlug.set(s.slug, s);
        }
        const movies = [...movieBySlug.values()];
        const seriesList = [...seriesBySlug.values()];

        const tokens = tokenizeSearchQuery(q);
        const filters = { genre, category, year, vj };

        type ScoredEntry = {
          item: CatalogSearchItem;
          fields: SearchableFields;
          score: number;
        };

        const matchedMovies: ScoredEntry[] = [];
        const allMovieFields: SearchableFields[] = [];
        for (const m of movies) {
          const fields = movieToSearchable(m);
          allMovieFields.push(fields);
          if (!matchesFacetFilters(fields, filters)) continue;
          const score = scoreSearchFields(fields, q, tokens);
          if (score > 0) {
            matchedMovies.push({ item: { kind: "movie", movie: m }, fields, score });
          }
        }

        const matchedSeries: ScoredEntry[] = [];
        const allSeriesFields: SearchableFields[] = [];
        for (const s of seriesList) {
          const fields = seriesToSearchable(s);
          allSeriesFields.push(fields);
          if (!matchesFacetFilters(fields, filters)) continue;
          const score = scoreSearchFields(fields, q, tokens);
          if (score > 0) {
            matchedSeries.push({ item: { kind: "series", series: s }, fields, score });
          }
        }

        const counts = {
          movies: matchedMovies.length,
          series: matchedSeries.length,
          all: matchedMovies.length + matchedSeries.length,
        };

        // Facets only need to be built on page 1; subsequent infinite-scroll pages reuse page 1 facets
        const facets =
          requestedPage === 1
            ? buildFacetsFromItems(
                type === "movie"
                  ? allMovieFields
                  : type === "series"
                    ? allSeriesFields
                    : [...allMovieFields, ...allSeriesFields],
              )
            : { genres: [], categories: [], vjs: [], years: [] };

        const combined: ScoredEntry[] =
          type === "movie"
            ? matchedMovies
            : type === "series"
              ? matchedSeries
              : [...matchedMovies, ...matchedSeries];

        const primaryGenre = (f: SearchableFields) =>
          [...f.genreNames].sort((a, b) => a.localeCompare(b))[0] ?? "Uncategorized";

        combined.sort((a, b) => {
          if (sort === "category") {
            return (
              primaryGenre(a.fields).localeCompare(primaryGenre(b.fields)) ||
              b.fields.release_year - a.fields.release_year ||
              b.fields.rating - a.fields.rating
            );
          }
          if (sort === "newest") {
            return (
              b.fields.release_year - a.fields.release_year ||
              b.fields.created_at.localeCompare(a.fields.created_at)
            );
          }
          if (sort === "oldest") {
            return (
              a.fields.release_year - b.fields.release_year ||
              a.fields.created_at.localeCompare(b.fields.created_at)
            );
          }
          if (sort === "rating") {
            return (
              b.fields.rating - a.fields.rating ||
              b.fields.release_year - a.fields.release_year
            );
          }
          if (sort === "popular") {
            return (
              b.fields.view_count - a.fields.view_count ||
              b.fields.rating - a.fields.rating
            );
          }
          if (sort === "title") {
            return a.fields.title.localeCompare(b.fields.title);
          }
          // Default "relevance": prioritize match score when searching, otherwise latest additions
          if (q) {
            return (
              b.score - a.score ||
              b.fields.rating - a.fields.rating ||
              b.fields.release_year - a.fields.release_year
            );
          }
          return b.fields.created_at.localeCompare(a.fields.created_at);
        });

        const total = combined.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.min(totalPages, requestedPage);
        const start = (page - 1) * limit;
        const items = combined.slice(start, start + limit).map((e) => e.item);

        return {
          items,
          total,
          page,
          limit,
          totalPages,
          hasMore: page < totalPages,
          counts,
          genres: facets.genres,
          categories: facets.categories,
          vjs: facets.vjs,
          years: facets.years,
        };
      },
      { ttlMs: 45_000, staleTtlMs: 180_000 },
    );
  });

/** Instant autocomplete suggestions for the global header search bar (Movies, Series, Genres, Categories, VJs, Years). */
export const fetchQuickSearchSuggestions = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ q: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }): Promise<QuickSearchResult> => {
    if (HIDE_ALL_PUBLIC_CATALOG) return { items: [], shortcuts: [], totalMatches: 0 };
    const { catalogCache } = await import("./cache.server");
    const q = data.q.trim().toLowerCase();
    if (!q) return { items: [], shortcuts: [], totalMatches: 0 };

    return catalogCache.getOrLoad(
      `catalog:quick:v6:${CATALOG_PROVIDER_CACHE_SCOPE}:${q}`,
      async () => {
        const { searchLiveMunowatch } = await import("./munowatch-live.server");
        const [baseMovies, baseSeries, liveHits] = await Promise.all([
          getCachedSlimMovies(),
          getCachedSlimSeries(),
          q.length >= 2
            ? searchLiveMunowatch(q, "all").catch(() => ({ movies: [] as Movie[], series: [] as SeriesCardItem[] }))
            : Promise.resolve({ movies: [] as Movie[], series: [] as SeriesCardItem[] }),
        ]);

        const movieBySlug = new Map<string, Movie>();
        for (const m of [...liveHits.movies, ...baseMovies]) {
          if (!movieBySlug.has(m.slug)) movieBySlug.set(m.slug, m);
        }
        const seriesBySlug = new Map<string, SeriesCardItem>();
        for (const s of [...liveHits.series, ...baseSeries]) {
          if (!seriesBySlug.has(s.slug)) seriesBySlug.set(s.slug, s);
        }
        const movies = [...movieBySlug.values()];
        const seriesList = [...seriesBySlug.values()];

        const tokens = tokenizeSearchQuery(q);
        const allFields: SearchableFields[] = [];
        const scored: Array<{ score: number; item: QuickSearchItem }> = [];

        for (const m of movies) {
          const fields = movieToSearchable(m);
          allFields.push(fields);
          const score = scoreSearchFields(fields, q, tokens);
          if (score > 0) {
            scored.push({
              score,
              item: {
                id: m.id,
                slug: m.slug,
                title: m.title,
                kind: "movie",
                release_year: m.release_year,
                rating: m.rating,
                vj_name: m.vj_name,
                poster_url: m.poster_url,
                backdrop_url: m.backdrop_url,
                yocinema_id: m.yocinema_id,
                genre_label: m.genres[0]?.name ?? m.categories[0]?.name ?? "",
              },
            });
          }
        }

        for (const s of seriesList) {
          const fields = seriesToSearchable(s);
          allFields.push(fields);
          const score = scoreSearchFields(fields, q, tokens);
          if (score > 0) {
            scored.push({
              score,
              item: {
                id: s.id,
                slug: s.slug,
                title: s.title,
                kind: "series",
                release_year: s.release_year,
                rating: s.rating,
                vj_name: s.vj_name,
                poster_url: s.poster_url,
                backdrop_url: s.backdrop_url,
                yocinema_id: s.yocinema_id,
                genre_label: s.genres[0]?.name ?? "TV Series",
                episode_count: s.episode_count,
              },
            });
          }
        }

        scored.sort(
          (a, b) =>
            b.score - a.score ||
            b.item.rating - a.item.rating ||
            b.item.release_year - a.item.release_year,
        );

        const facets = buildFacetsFromItems(allFields);
        const shortcuts: QuickSearchShortcut[] = [];
        const cleanVjQuery = q.replace(/^vj\s+/i, "").trim();

        for (const g of facets.genres) {
          if (g.name.toLowerCase().includes(q) || g.slug.includes(q)) {
            shortcuts.push({ kind: "genre", label: g.name, value: g.slug, count: g.count });
          }
        }
        for (const c of facets.categories) {
          if (c.name.toLowerCase().includes(q) || c.slug.includes(q)) {
            if (!shortcuts.some((s) => s.label.toLowerCase() === c.name.toLowerCase())) {
              shortcuts.push({ kind: "category", label: c.name, value: c.slug, count: c.count });
            }
          }
        }
        for (const v of facets.vjs) {
          if (
            v.name.toLowerCase().includes(q) ||
            (cleanVjQuery && v.name.toLowerCase().includes(cleanVjQuery)) ||
            `vj ${v.name.toLowerCase()}`.includes(q)
          ) {
            shortcuts.push({ kind: "vj", label: `VJ ${v.name}`, value: v.name, count: v.count });
          }
        }
        if (/^\d{4}$/.test(q)) {
          const matchYear = facets.years.find((y) => String(y.year) === q);
          if (matchYear) {
            shortcuts.push({
              kind: "year",
              label: `Year ${matchYear.year}`,
              value: String(matchYear.year),
              count: matchYear.count,
            });
          }
        }

        return {
          items: scored.slice(0, 8).map((s) => s.item),
          shortcuts: shortcuts.slice(0, 6),
          totalMatches: scored.length,
        };
      },
      { ttlMs: 45_000, staleTtlMs: 180_000 },
    );
  });

/** Server-side filtered, sorted, paginated movies with facets & SWR search result caching. */
export const fetchPaginatedMovies = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => paginatedSchema.parse(d ?? {}))
  .handler(async ({ data }): Promise<PaginatedMoviesResult> => {
    const limit = data.limit ?? 24;
    if (HIDE_ALL_PUBLIC_CATALOG) {
      return {
        items: [],
        total: 0,
        page: 1,
        limit,
        totalPages: 1,
        hasMore: false,
        years: [],
        vjs: [],
      };
    }
    const { catalogCache } = await import("./cache.server");
    const q = (data.q ?? "").trim().toLowerCase();
    const genre = (data.genre ?? "").trim().toLowerCase();
    const category = (data.category ?? "").trim().toLowerCase();
    const year = (data.year ?? "").trim();
    const vj = (data.vj ?? "").trim().toLowerCase();
    const sort = (data.sort ?? "relevance").trim().toLowerCase();
    const requestedPage = Math.max(1, data.page ?? 1);

    const cacheKey = `catalog:search:v6:${CATALOG_PROVIDER_CACHE_SCOPE}:${JSON.stringify([q, genre, category, year, vj, sort, requestedPage, limit])}`;

    return catalogCache.getOrLoad(
      cacheKey,
      async () => {
        const { searchLiveMunowatch } = await import("./munowatch-live.server");
        const [baseMovies, liveHits] = await Promise.all([
          getCachedSlimMovies(),
          q.length >= 2
            ? searchLiveMunowatch(q, "movie").catch(() => ({ movies: [] as Movie[], series: [] }))
            : Promise.resolve({ movies: [] as Movie[], series: [] }),
        ]);
        const movieBySlug = new Map<string, Movie>();
        for (const m of [...liveHits.movies, ...baseMovies]) {
          if (!movieBySlug.has(m.slug)) movieBySlug.set(m.slug, m);
        }
        const movies = [...movieBySlug.values()];
        const tokens = tokenizeSearchQuery(q);
        const filters = { genre, category, year, vj };

        const yearsSet = new Set<number>();
        const vjCounts = new Map<string, { name: string; count: number }>();
        const matched: Array<{ movie: Movie; score: number }> = [];

        for (const m of movies) {
          if (isValidCatalogYear(m.release_year)) yearsSet.add(m.release_year);
          if (m.vj_name) {
            const k = m.vj_name.toLowerCase();
            const prev = vjCounts.get(k);
            if (prev) prev.count++;
            else vjCounts.set(k, { name: m.vj_name, count: 1 });
          }
          const fields = movieToSearchable(m);
          if (!matchesFacetFilters(fields, filters)) continue;
          const score = scoreSearchFields(fields, q, tokens);
          if (score > 0) matched.push({ movie: m, score });
        }

        let list = matched.map((x) => x.movie);
        if (sort === "category") {
          list = sortMoviesByYocinemaCategory(list);
        } else if (sort === "relevance" && q) {
          list = [...matched]
            .sort(
              (a, b) =>
                b.score - a.score ||
                b.movie.rating - a.movie.rating ||
                b.movie.release_year - a.movie.release_year,
            )
            .map((x) => x.movie);
        } else if (sort !== "relevance") {
          list = [...list].sort((a, b) =>
            sort === "newest"
              ? b.release_year - a.release_year || b.created_at.localeCompare(a.created_at)
              : sort === "oldest"
                ? a.release_year - b.release_year
                : sort === "rating"
                  ? b.rating - a.rating
                  : sort === "popular"
                    ? b.view_count - a.view_count
                    : sort === "title"
                      ? a.title.localeCompare(b.title)
                      : 0,
          );
        }

        const total = list.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.min(totalPages, requestedPage);
        const start = (page - 1) * limit;
        const items = list.slice(start, start + limit);

        return {
          items,
          total,
          page,
          limit,
          totalPages,
          hasMore: page < totalPages,
          years: [...yearsSet].sort((a, b) => b - a),
          vjs: [...vjCounts.values()]
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
            .map((v) => v.name),
        };
      },
      { ttlMs: 45_000, staleTtlMs: 180_000 },
    );
  });

/** Returns up to 12 similar movies for a movie detail page (cached per movie + genres). */
export const fetchSimilarMovies = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        movieId: z.string().min(1),
        genreIds: z.array(z.string()).max(20).default([]),
        yocinemaIds: z.array(z.string()).max(20).default([]),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<Movie[]> => {
    if (HIDE_ALL_PUBLIC_CATALOG) return [];
    const { catalogCache } = await import("./cache.server");
    const key = `catalog:similar:${CATALOG_PROVIDER_CACHE_SCOPE}:${data.movieId}:${[...data.genreIds].sort().join(",")}:${[...data.yocinemaIds].sort().join(",")}`;
    return catalogCache.getOrLoad(
      key,
      async () => {
        const movies = await getCachedSlimMovies();
        const relatedSet = new Set(data.yocinemaIds);
        const genreSet = new Set(data.genreIds);

        const yoRelated = relatedSet.size
          ? movies.filter(
              (m) => m.id !== data.movieId && m.yocinema_id && relatedSet.has(m.yocinema_id),
            )
          : [];
        const genreSimilar = movies.filter(
          (m) =>
            m.id !== data.movieId &&
            !relatedSet.has(m.yocinema_id ?? "") &&
            m.genres.some((g) => genreSet.has(g.id)),
        );
        return [...yoRelated, ...genreSimilar].slice(0, 12);
      },
      { ttlMs: 120_000, staleTtlMs: 300_000 },
    );
  });

/** Pre-aggregated category, genre, VJ, and year counts + cover art across ALL published movies & series. */
export const fetchCatalogSummary = createServerFn({ method: "GET" }).handler(
  async (): Promise<CatalogSummary> => {
    if (HIDE_ALL_PUBLIC_CATALOG) {
      return { categories: [], genres: [], vjs: [], years: [] };
    }
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:summary:v6:${CATALOG_PROVIDER_CACHE_SCOPE}`,
      async () => {
        const [movies, seriesList, genres, categories] = await Promise.all([
          getCachedSlimMovies(),
          getCachedSlimSeries(),
          fetchCatalogGenres(),
          fetchCatalogCategories(),
        ]);

        const categorySummaries = categories
          .map((c) => {
            const list = movies.filter((m) => m.categories.some((x) => x.slug === c.slug));
            return {
              id: c.id,
              name: c.name,
              slug: c.slug,
              count: list.length,
              image: list[0]?.backdrop_url ?? list[0]?.poster_url ?? "",
            };
          })
          .filter((c) => c.count > 0)
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

        if (seriesList.length > 0 && !categorySummaries.some((c) => c.slug === "tv-series")) {
          categorySummaries.unshift({
            id: "tv-series",
            name: "TV Series",
            slug: "tv-series",
            count: seriesList.length,
            image: seriesList[0]?.backdrop_url || seriesList[0]?.poster_url || "",
          });
        }

        // Merge DB genres with genres parsed from published series
        const genreBySlug = new Map<
          string,
          { id: string; name: string; slug: string; count: number; image: string }
        >();
        for (const g of genres) {
          genreBySlug.set(g.slug, { id: g.id, name: g.name, slug: g.slug, count: 0, image: "" });
        }
        for (const m of movies) {
          for (const g of m.genres) {
            const entry =
              genreBySlug.get(g.slug) ??
              (() => {
                const created = { id: g.id, name: g.name, slug: g.slug, count: 0, image: "" };
                genreBySlug.set(g.slug, created);
                return created;
              })();
            entry.count++;
            if (!entry.image && (m.poster_url || m.backdrop_url)) {
              entry.image = m.poster_url || m.backdrop_url;
            }
          }
        }
        for (const s of seriesList) {
          for (const g of s.genres) {
            const entry =
              genreBySlug.get(g.slug) ??
              (() => {
                const created = {
                  id: `series-genre-${g.slug}`,
                  name: g.name,
                  slug: g.slug,
                  count: 0,
                  image: "",
                };
                genreBySlug.set(g.slug, created);
                return created;
              })();
            entry.count++;
            if (!entry.image && (s.poster_url || s.backdrop_url)) {
              entry.image = s.poster_url || s.backdrop_url;
            }
          }
        }
        const genreSummaries = [...genreBySlug.values()]
          .filter((g) => g.count > 0)
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

        const vjMap = new Map<
          string,
          { name: string; movieCount: number; seriesCount: number; count: number; image: string }
        >();
        for (const m of movies) {
          if (!m.vj_name) continue;
          const key = m.vj_name.toLowerCase();
          const entry =
            vjMap.get(key) ??
            (() => {
              const created = {
                name: m.vj_name,
                movieCount: 0,
                seriesCount: 0,
                count: 0,
                image: "",
              };
              vjMap.set(key, created);
              return created;
            })();
          entry.movieCount++;
          entry.count++;
          if (!entry.image && m.poster_url) entry.image = m.poster_url;
        }
        for (const s of seriesList) {
          if (!s.vj_name) continue;
          const key = s.vj_name.toLowerCase();
          const entry =
            vjMap.get(key) ??
            (() => {
              const created = {
                name: s.vj_name,
                movieCount: 0,
                seriesCount: 0,
                count: 0,
                image: "",
              };
              vjMap.set(key, created);
              return created;
            })();
          entry.seriesCount++;
          entry.count++;
          if (!entry.image && s.poster_url) entry.image = s.poster_url;
        }
        const vjSummaries = [...vjMap.values()].sort(
          (a, b) => b.count - a.count || a.name.localeCompare(b.name),
        );

        const yearMap = new Map<
          number,
          { year: number; movieCount: number; seriesCount: number; count: number }
        >();
        for (const m of movies) {
          if (!isValidCatalogYear(m.release_year)) continue;
          const entry = yearMap.get(m.release_year) ?? {
            year: m.release_year,
            movieCount: 0,
            seriesCount: 0,
            count: 0,
          };
          entry.movieCount++;
          entry.count++;
          yearMap.set(m.release_year, entry);
        }
        for (const s of seriesList) {
          if (!isValidCatalogYear(s.release_year)) continue;
          const entry = yearMap.get(s.release_year) ?? {
            year: s.release_year,
            movieCount: 0,
            seriesCount: 0,
            count: 0,
          };
          entry.seriesCount++;
          entry.count++;
          yearMap.set(s.release_year, entry);
        }
        const yearSummaries = [...yearMap.values()].sort((a, b) => b.year - a.year);

        return {
          categories: categorySummaries,
          genres: genreSummaries,
          vjs: vjSummaries,
          years: yearSummaries,
        };
      },
      { ttlMs: 120_000, staleTtlMs: 600_000 },
    );
  },
);

export const fetchCatalogMovies = createServerFn({ method: "GET" }).handler(
  async (): Promise<Movie[]> => getCachedSlimMovies(),
);

export const fetchCatalogMovieBySlug = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1) }).parse(d))
  .handler(async ({ data }): Promise<Movie | null> => {
    if (HIDE_ALL_PUBLIC_CATALOG) return null;
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:movie:v7:${CATALOG_PROVIDER_CACHE_SCOPE}:${data.slug}`,
      async () => {
        const [{ supabaseAdmin }, { fetchLiveMunowatchMovieBySlugOrId }] = await Promise.all([
          import("@/integrations/supabase/client.server"),
          import("./munowatch-live.server"),
        ]);

        // Live Munowatch movie lookup by canonical `-mw-<id>` slug, UUID, or numeric ID
        const liveMovie = await fetchLiveMunowatchMovieBySlugOrId(data.slug).catch(() => null);
        if (liveMovie) {
          return liveMovie;
        }

        const { data: row, error } = await supabaseAdmin
          .from("movies")
          .select(MOVIE_SELECT)
          .eq("slug", data.slug)
          .maybeSingle();
        if (!error && row && isVisiblePublicCatalogRecord(row)) {
          return normaliseMovie(row);
        }
        return null;
      },
      { ttlMs: 90_000, staleTtlMs: 300_000 },
    );
  });

export const fetchCatalogGenres = createServerFn({ method: "GET" }).handler(async () => {
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    "catalog:genres",
    async () => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.from("genres").select("*").order("name");
      return data ?? [];
    },
    { ttlMs: 300_000, staleTtlMs: 900_000 },
  );
});

export const fetchCatalogCategories = createServerFn({ method: "GET" }).handler(async () => {
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    "catalog:categories",
    async () => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.from("categories").select("*").order("name");
      return data ?? [];
    },
    { ttlMs: 300_000, staleTtlMs: 900_000 },
  );
});

export const fetchCatalogSeriesList = createServerFn({ method: "GET" }).handler(async () => {
  if (HIDE_ALL_PUBLIC_CATALOG) return [];
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    `catalog:series:list:v2:${CATALOG_PROVIDER_CACHE_SCOPE}`,
    async () => {
      const [{ supabaseAdmin }, { loadLiveMunowatchCatalog }] = await Promise.all([
        import("@/integrations/supabase/client.server"),
        import("./munowatch-live.server"),
      ]);
      const [liveCatalog, dbRes] = await Promise.all([
        loadLiveMunowatchCatalog().catch(() => ({ movies: [], series: [] as SeriesCardItem[] })),
        (async () => {
          let query = supabaseAdmin
            .from("series")
            .select(
              "id,slug,title,description,release_year,age_rating,rating,genre,country,vj_name,cast_members,poster_url,backdrop_url,trailer_url,is_featured,published,yocinema_id,created_at,episodes(id)",
            )
            .eq("published", true);
          if (YOCINEMA_ONLY_CATALOG) {
            query = query.not("yocinema_id", "is", null).neq("yocinema_id", "");
          }
          const { data } = await query.order("created_at", { ascending: false });
          return (data ?? []).filter(isVisiblePublicCatalogRecord);
        })(),
      ]);

      const liveAsRows = liveCatalog.series.map((s) => ({
        id: s.id,
        slug: s.slug,
        title: s.title,
        description: s.description,
        release_year: s.release_year,
        age_rating: s.age_rating,
        rating: s.rating,
        genre: s.genre,
        country: s.country,
        vj_name: s.vj_name,
        cast_members: s.cast_members,
        poster_url: s.poster_url,
        backdrop_url: s.backdrop_url,
        trailer_url: s.trailer_url,
        is_featured: s.is_featured,
        published: s.published,
        yocinema_id: s.yocinema_id,
        created_at: s.created_at,
        episodes: [{ id: s.id }],
      }));

      const seenSlugs = new Set<string>();
      const merged = [];
      for (const row of [...liveAsRows, ...dbRes]) {
        if (!row.slug || seenSlugs.has(row.slug)) continue;
        seenSlugs.add(row.slug);
        merged.push(row);
      }
      return merged;
    },
    { ttlMs: 90_000, staleTtlMs: 300_000 },
  );
});

export const fetchCatalogSeriesBySlug = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    if (HIDE_ALL_PUBLIC_CATALOG) return null;
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:series:v2:${CATALOG_PROVIDER_CACHE_SCOPE}:${data.slug}`,
      async () => {
        const [{ supabaseAdmin }, { fetchLiveMunowatchSeriesBySlugOrId }] = await Promise.all([
          import("@/integrations/supabase/client.server"),
          import("./munowatch-live.server"),
        ]);

        const liveSeries = await fetchLiveMunowatchSeriesBySlugOrId(data.slug).catch(() => null);
        if (liveSeries) return liveSeries;

        const { data: row } = await supabaseAdmin
          .from("series")
          .select("*, episodes(*)")
          .eq("slug", data.slug)
          .maybeSingle();
        if (!row || !isVisiblePublicCatalogRecord(row)) return null;
        const episodes = [...(row.episodes ?? [])].sort(
          (a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number,
        );
        return { ...row, episodes };
      },
      { ttlMs: 90_000, staleTtlMs: 300_000 },
    );
  });

export const fetchCatalogEpisodeById = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    if (HIDE_ALL_PUBLIC_CATALOG) return null;
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:episode:v2:${CATALOG_PROVIDER_CACHE_SCOPE}:${data.id}`,
      async () => {
        const [{ supabaseAdmin }, { fetchLiveMunowatchEpisodeById }] = await Promise.all([
          import("@/integrations/supabase/client.server"),
          import("./munowatch-live.server"),
        ]);

        const liveEp = await fetchLiveMunowatchEpisodeById(data.id).catch(() => null);
        if (liveEp) return liveEp;

        const { data: row } = await supabaseAdmin
          .from("episodes")
          .select("*, series(*, episodes(id, season_number, episode_number, title))")
          .eq("id", data.id)
          .maybeSingle();
        if (!row) return null;
        const parentSeries = row.series as { yocinema_id?: string | null } | null | undefined;
        if (YOCINEMA_ONLY_CATALOG && !isVisiblePublicCatalogRecord(parentSeries)) {
          return null;
        }
        return row;
      },
      { ttlMs: 90_000, staleTtlMs: 300_000 },
    );
  });

export const fetchCatalogPlans = createServerFn({ method: "GET" }).handler(async () => {
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    "catalog:plans",
    async () => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await supabaseAdmin
        .from("subscription_plans")
        .select("*")
        .order("sort_order");
      if (error) return [];
      return data ?? [];
    },
    { ttlMs: 300_000, staleTtlMs: 900_000 },
  );
});

/**
 * Admin-only server function to immediately invalidate server-side catalog caches
 * (L1 + optional L2 Redis version epoch) when movies, series, genres, categories,
 * or subscription plans are created, edited, or deleted.
 */
export const invalidateCatalogCacheFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { getCatalogCacheVersion, invalidateCatalogCache } = await import("./cache.server");
    invalidateCatalogCache();
    return { ok: true, version: getCatalogCacheVersion() };
  });

