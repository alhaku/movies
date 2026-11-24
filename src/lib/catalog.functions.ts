import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  MOVIE_CARD_SELECT,
  MOVIE_SELECT,
  hasCategory,
  hasGenre,
  normaliseMovie,
  type CatalogSummary,
  type GenreRow,
  type HomepageCatalog,
  type Movie,
  type PaginatedMoviesResult,
} from "./catalog";

const ROW_CAP = 18;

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

/**
 * Loads the published slim movie index once on the server and caches it via SWR
 * (60s fresh, 5m stale-while-revalidate, in-flight deduplicated).
 * Avoids sending 490+ full rows (with cast_details/crew JSONB) to the browser.
 */
async function getCachedSlimMovies(): Promise<Movie[]> {
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    "catalog:movies:slim",
    async () => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await supabaseAdmin
        .from("movies")
        .select(MOVIE_CARD_SELECT)
        .eq("published", true)
        .order("created_at", { ascending: false });
      if (error) return [];
      return (data ?? []).map(normaliseMovie);
    },
    { ttlMs: 60_000, staleTtlMs: 300_000 },
  );
}

/** Curated, capped homepage payload grouped by YoCinema API categories (~60-150 slim movies instead of 490+ full rows). */
export const fetchHomepageCatalog = createServerFn({ method: "GET" }).handler(
  async (): Promise<HomepageCatalog> => {
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      "catalog:homepage",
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
        const categoryRows = groupMoviesByYocinemaCategories(movies, genres, ROW_CAP);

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
          totalCount: movies.length,
        };
      },
      { ttlMs: 60_000, staleTtlMs: 300_000 },
    );
  },
);

const paginatedSchema = z.object({
  q: z.string().max(120).optional(),
  genre: z.string().max(80).optional(),
  category: z.string().max(80).optional(),
  year: z.string().max(8).optional(),
  vj: z.string().max(80).optional(),
  sort: z.string().max(32).optional(),
  page: z.number().int().min(1).max(500).optional(),
  limit: z.number().int().min(1).max(60).optional(),
});

/** Server-side filtered, sorted, paginated movies with facets & SWR search result caching. */
export const fetchPaginatedMovies = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => paginatedSchema.parse(d ?? {}))
  .handler(async ({ data }): Promise<PaginatedMoviesResult> => {
    const { catalogCache } = await import("./cache.server");
    const q = (data.q ?? "").trim().toLowerCase();
    const genre = (data.genre ?? "").trim().toLowerCase();
    const category = (data.category ?? "").trim().toLowerCase();
    const year = (data.year ?? "").trim();
    const vj = (data.vj ?? "").trim().toLowerCase();
    const sort = (data.sort ?? "relevance").trim().toLowerCase();
    const limit = data.limit ?? 24;
    const requestedPage = Math.max(1, data.page ?? 1);

    const cacheKey = `catalog:search:${JSON.stringify([q, genre, category, year, vj, sort, requestedPage, limit])}`;

    return catalogCache.getOrLoad(
      cacheKey,
      async () => {
        const movies = await getCachedSlimMovies();

        const yearsSet = new Set<number>();
        const vjSet = new Set<string>();
        for (const m of movies) {
          if (m.release_year) yearsSet.add(m.release_year);
          if (m.vj_name) vjSet.add(m.vj_name);
        }

        let list = movies.filter((m) => {
          if (genre && !m.genres.some((g) => g.slug === genre)) return false;
          if (category && !m.categories.some((c) => c.slug === category)) return false;
          if (year && String(m.release_year) !== year) return false;
          if (vj && m.vj_name.toLowerCase() !== vj) return false;
          if (!q) return true;
          return (
            m.title.toLowerCase().includes(q) ||
            String(m.release_year) === q ||
            m.director.toLowerCase().includes(q) ||
            m.vj_name.toLowerCase().includes(q) ||
            m.country.toLowerCase().includes(q) ||
            m.cast_members.some((c) => c.toLowerCase().includes(q)) ||
            m.genres.some((g) => g.name.toLowerCase().includes(q)) ||
            m.categories.some((c) => c.name.toLowerCase().includes(q))
          );
        });

        if (sort === "category") {
          list = sortMoviesByYocinemaCategory(list);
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
          vjs: [...vjSet].sort((a, b) => a.localeCompare(b)),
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
    const { catalogCache } = await import("./cache.server");
    const key = `catalog:similar:${data.movieId}:${[...data.genreIds].sort().join(",")}:${[...data.yocinemaIds].sort().join(",")}`;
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

/** Pre-aggregated category & genre counts + cover art for /categories page (sorted by movie count descending). */
export const fetchCatalogSummary = createServerFn({ method: "GET" }).handler(
  async (): Promise<CatalogSummary> => {
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      "catalog:summary",
      async () => {
        const [movies, genres, categories] = await Promise.all([
          getCachedSlimMovies(),
          fetchCatalogGenres(),
          fetchCatalogCategories(),
        ]);

        return {
          categories: categories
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
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
          genres: genres
            .map((g) => {
              const list = movies.filter((m) => m.genres.some((x) => x.slug === g.slug));
              return {
                id: g.id,
                name: g.name,
                slug: g.slug,
                count: list.length,
                image: list[0]?.poster_url ?? "",
              };
            })
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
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
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:movie:${data.slug}`,
      async () => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: row, error } = await supabaseAdmin
          .from("movies")
          .select(MOVIE_SELECT)
          .eq("slug", data.slug)
          .maybeSingle();
        if (error || !row) return null;
        return normaliseMovie(row);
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
  const { catalogCache } = await import("./cache.server");
  return catalogCache.getOrLoad(
    "catalog:series:list",
    async () => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin
        .from("series")
        .select(
          "id,slug,title,description,release_year,age_rating,rating,genre,country,vj_name,cast_members,poster_url,backdrop_url,trailer_url,is_featured,published,yocinema_id,created_at,episodes(id)",
        )
        .eq("published", true)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
    { ttlMs: 90_000, staleTtlMs: 300_000 },
  );
});

export const fetchCatalogSeriesBySlug = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:series:${data.slug}`,
      async () => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: row } = await supabaseAdmin
          .from("series")
          .select("*, episodes(*)")
          .eq("slug", data.slug)
          .maybeSingle();
        if (!row) return null;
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
    const { catalogCache } = await import("./cache.server");
    return catalogCache.getOrLoad(
      `catalog:episode:${data.id}`,
      async () => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: row } = await supabaseAdmin
          .from("episodes")
          .select("*, series(*, episodes(id, season_number, episode_number, title))")
          .eq("id", data.id)
          .maybeSingle();
        return row ?? null;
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
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) {
      throw new Error("Forbidden");
    }
    const { getCatalogCacheVersion, invalidateCatalogCache } = await import("./cache.server");
    invalidateCatalogCache();
    return { ok: true, version: getCatalogCacheVersion() };
  });

