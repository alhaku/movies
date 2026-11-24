import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchCatalogCategories,
  fetchCatalogGenres,
  fetchCatalogMovieBySlug,
  fetchCatalogMovies,
  fetchCatalogPlans,
  fetchCatalogSeriesBySlug,
  fetchCatalogSeriesList,
  fetchCatalogSummary,
  fetchHomepageCatalog,
  fetchPaginatedMovies,
  fetchSimilarMovies,
  invalidateCatalogCacheFn,
} from "./catalog.functions";

function isMissingRelationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  if (code === "42P01" || code === "PGRST205" || code === "PGRST204") return true;
  if (typeof message === "string") {
    const m = message.toLowerCase();
    return m.includes("schema cache") || m.includes("does not exist");
  }
  return false;
}

/** Full projection used on movie detail pages (includes cast_details, crew, stills, trailer). */
export const MOVIE_SELECT =
  "*, movie_genres(genres(id,name,slug)), movie_categories(categories(id,name,slug))";

/** Slim card projection used for homepage rows, browse grids, and search results (~75% smaller payload). */
export const MOVIE_CARD_SELECT =
  "id,slug,title,description,release_year,duration_minutes,age_rating,rating,imdb_rating_count,country,vj_name,director,cast_members,poster_url,backdrop_url,qualities,is_featured,view_count,published,yocinema_id,created_at,movie_genres(genres(id,name,slug)),movie_categories(categories(id,name,slug))";

export type CastDetail = {
  name: string;
  role?: string;
  character?: string;
  castId?: string;
  avatarUrl?: string;
  index?: number;
};

export type CrewDetails = {
  directors?: CastDetail[];
  writers?: CastDetail[];
  producers?: CastDetail[];
};

type Raw = {
  movie_genres?: { genres: { id: string; name: string; slug: string } | null }[];
  movie_categories?: { categories: { id: string; name: string; slug: string } | null }[];
};

export type Movie = {
  id: string;
  slug: string;
  title: string;
  description: string;
  release_year: number;
  duration_minutes: number;
  age_rating: string;
  rating: number;
  imdb_rating_count: number;
  country: string;
  vj_name: string;
  cast_members: string[];
  cast_details: CastDetail[];
  crew: CrewDetails;
  director: string;
  poster_url: string;
  backdrop_url: string;
  stills_url: string;
  trailer_url: string;
  qualities: string[];
  is_featured: boolean;
  view_count: number;
  published: boolean;
  yocinema_id: string | null;
  yocinema_synced_at: string | null;
  created_at: string;
  genres: { id: string; name: string; slug: string }[];
  categories: { id: string; name: string; slug: string }[];
};

export type GenreRow = {
  id: string;
  name: string;
  slug: string;
  count: number;
  movies: Movie[];
};

export type HomepageCatalog = {
  featured: Movie | null;
  featuredList?: Movie[];
  trending: Movie[];
  latest: Movie[];
  most: Movie[];
  action: Movie[];
  comedy: Movie[];
  romance: Movie[];
  horror: Movie[];
  african: Movie[];
  recommended: Movie[];
  /** Movies dynamically grouped & sorted by YoCinema API categories/genres (most titles first). */
  categoryRows: GenreRow[];
  totalCount: number;
};

export type PaginatedMoviesParams = {
  q?: string | undefined;
  genre?: string | undefined;
  category?: string | undefined;
  year?: string | undefined;
  vj?: string | undefined;
  sort?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
};

export type PaginatedMoviesResult = {
  items: Movie[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasMore: boolean;
  years: number[];
  vjs: string[];
};

export type CatalogSummary = {
  categories: Array<{
    id: string;
    name: string;
    slug: string;
    count: number;
    image: string;
  }>;
  genres: Array<{
    id: string;
    name: string;
    slug: string;
    count: number;
    image: string;
  }>;
};

export function normaliseMovie(row: unknown): Movie {
  const r = row as Raw & Partial<Movie>;
  return {
    id: r.id ?? "",
    slug: r.slug ?? "",
    title: r.title ?? "",
    description: r.description ?? "",
    release_year: Number(r.release_year ?? new Date().getFullYear()),
    duration_minutes: Number(r.duration_minutes ?? 0),
    age_rating: r.age_rating ?? "PG-13",
    rating: Number(r.rating ?? 0),
    imdb_rating_count: Number(r.imdb_rating_count ?? 0),
    country: r.country ?? "",
    vj_name: r.vj_name ?? "",
    cast_members: Array.isArray(r.cast_members) ? r.cast_members : [],
    cast_details: Array.isArray(r.cast_details) ? r.cast_details : [],
    crew: r.crew && typeof r.crew === "object" ? r.crew : {},
    director: r.director ?? "",
    poster_url: r.poster_url ?? "",
    backdrop_url: r.backdrop_url ?? "",
    stills_url: r.stills_url ?? "",
    trailer_url: r.trailer_url ?? "",
    qualities: Array.isArray(r.qualities) ? r.qualities : [],
    is_featured: Boolean(r.is_featured),
    view_count: Number(r.view_count ?? 0),
    published: r.published ?? true,
    yocinema_id: r.yocinema_id ?? null,
    yocinema_synced_at: r.yocinema_synced_at ?? null,
    created_at: r.created_at ?? "",
    genres: (r.movie_genres ?? []).map((g) => g.genres!).filter(Boolean),
    categories: (r.movie_categories ?? []).map((c) => c.categories!).filter(Boolean),
  };
}

const CATALOG_STALE_MS = 1000 * 60 * 2;
const CATALOG_GC_MS = 1000 * 60 * 15;

export const homepageCatalogQuery = () =>
  queryOptions({
    queryKey: ["homepage-catalog"],
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<HomepageCatalog> => fetchHomepageCatalog(),
  });

export const paginatedMoviesQuery = (params: PaginatedMoviesParams) =>
  queryOptions({
    queryKey: ["movies-paginated", params],
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<PaginatedMoviesResult> => fetchPaginatedMovies({ data: params }),
  });

export const similarMoviesQuery = (movieId: string, genreIds: string[], yocinemaIds: string[]) =>
  queryOptions({
    queryKey: ["similar-movies", movieId, genreIds.join(","), yocinemaIds.join(",")],
    staleTime: 1000 * 60 * 5,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<Movie[]> =>
      fetchSimilarMovies({ data: { movieId, genreIds, yocinemaIds } }),
  });

export const catalogSummaryQuery = () =>
  queryOptions({
    queryKey: ["catalog-summary"],
    staleTime: 1000 * 60 * 5,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<CatalogSummary> => fetchCatalogSummary(),
  });

export const moviesQuery = () =>
  queryOptions({
    queryKey: ["movies"],
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverRows = await fetchCatalogMovies().catch(() => []);
      if (serverRows.length > 0) return serverRows;
      const { data, error } = await supabase
        .from("movies")
        .select(MOVIE_CARD_SELECT)
        .eq("published", true)
        .order("created_at", { ascending: false });
      return !error && data ? data.map(normaliseMovie) : [];
    },
  });

export const movieQuery = (slug: string) =>
  queryOptions({
    queryKey: ["movie", slug],
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverMovie = await fetchCatalogMovieBySlug({ data: { slug } }).catch(() => null);
      if (serverMovie) return serverMovie;
      const { data, error } = await supabase
        .from("movies")
        .select(MOVIE_SELECT)
        .eq("slug", slug)
        .maybeSingle();
      if (!error && data) return normaliseMovie(data);
      return null;
    },
  });

export const genresQuery = () =>
  queryOptions({
    queryKey: ["genres"],
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 30,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverGenres = await fetchCatalogGenres().catch(() => []);
      if (serverGenres.length > 0) return serverGenres;
      const { data, error } = await supabase.from("genres").select("*").order("name");
      if (error) {
        if (isMissingRelationError(error)) return [];
        throw error;
      }
      return data ?? [];
    },
  });

export const categoriesQuery = () =>
  queryOptions({
    queryKey: ["categories"],
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 30,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverCats = await fetchCatalogCategories().catch(() => []);
      if (serverCats.length > 0) return serverCats;
      const { data, error } = await supabase.from("categories").select("*").order("name");
      if (error) {
        if (isMissingRelationError(error)) return [];
        throw error;
      }
      return data ?? [];
    },
  });

export const seriesListQuery = () =>
  queryOptions({
    queryKey: ["series"],
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverSeries = await fetchCatalogSeriesList().catch(() => []);
      if (serverSeries.length > 0) return serverSeries;
      const { data, error } = await supabase
        .from("series")
        .select("id,slug,title,description,release_year,age_rating,rating,genre,country,vj_name,cast_members,poster_url,backdrop_url,trailer_url,is_featured,published,yocinema_id,created_at,episodes(id)")
        .eq("published", true)
        .order("created_at", { ascending: false });
      return !error && data ? data : [];
    },
  });

export const seriesQuery = (slug: string) =>
  queryOptions({
    queryKey: ["series", slug],
    staleTime: CATALOG_STALE_MS,
    gcTime: CATALOG_GC_MS,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverSeries = await fetchCatalogSeriesBySlug({ data: { slug } }).catch(() => null);
      if (serverSeries) return serverSeries;
      const { data, error } = await supabase
        .from("series")
        .select("*, episodes(*)")
        .eq("slug", slug)
        .maybeSingle();
      if (!error && data) {
        const episodes = [...(data.episodes ?? [])].sort(
          (a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number,
        );
        return { ...data, episodes };
      }
      return null;
    },
  });

export const plansQuery = () =>
  queryOptions({
    queryKey: ["plans"],
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 30,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverPlans = await fetchCatalogPlans().catch(() => []);
      if (serverPlans.length > 0) return serverPlans;
      const { data, error } = await supabase
        .from("subscription_plans")
        .select("*")
        .order("sort_order");
      if (error) {
        if (isMissingRelationError(error)) return [];
        throw error;
      }
      return data ?? [];
    },
  });

export function hasGenre(m: Movie, slug: string) {
  return m.genres.some((g) => g.slug === slug);
}
export function hasCategory(m: Movie, slug: string) {
  return m.categories.some((c) => c.slug === slug);
}

const CATALOG_QUERY_KEYS = [
  ["homepage-catalog"],
  ["movies-paginated"],
  ["catalog-summary"],
  ["similar-movies"],
  ["movies"],
  ["movie"],
  ["series"],
  ["genres"],
  ["categories"],
  ["plans"],
] as const;

/**
 * Invalidates both the server-side catalog SWR cache (and mobile catalog ETag epoch)
 * and all browser TanStack Query catalog entries so admin edits appear immediately.
 */
export async function invalidateCatalogClientAndServer(qc: QueryClient): Promise<void> {
  await invalidateCatalogCacheFn().catch(() => {});
  await Promise.all(
    CATALOG_QUERY_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })),
  );
}

