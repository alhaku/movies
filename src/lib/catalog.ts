import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchCatalogCategories,
  fetchCatalogGenres,
  fetchCatalogMovieBySlug,
  fetchCatalogMovies,
  fetchCatalogPlans,
  fetchCatalogSeriesBySlug,
  fetchCatalogSeriesList,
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

export const MOVIE_SELECT =
  "*, movie_genres(genres(id,name,slug)), movie_categories(categories(id,name,slug))";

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

export function normaliseMovie(row: unknown): Movie {
  const r = row as Raw & Movie;
  return {
    ...r,
    rating: Number(r.rating ?? 0),
    imdb_rating_count: Number(r.imdb_rating_count ?? 0),
    country: r.country ?? "",
    vj_name: r.vj_name ?? "",
    stills_url: r.stills_url ?? "",
    cast_details: Array.isArray(r.cast_details) ? r.cast_details : [],
    crew: r.crew && typeof r.crew === "object" ? r.crew : {},
    yocinema_id: r.yocinema_id ?? null,
    yocinema_synced_at: r.yocinema_synced_at ?? null,
    genres: (r.movie_genres ?? []).map((g) => g.genres!).filter(Boolean),
    categories: (r.movie_categories ?? []).map((c) => c.categories!).filter(Boolean),
  };
}

export const moviesQuery = () =>
  queryOptions({
    queryKey: ["movies"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("movies")
        .select(MOVIE_SELECT)
        .order("created_at", { ascending: false });
      const rows = !error && data ? data.map(normaliseMovie) : [];
      if (rows.length > 0 && rows.some((m) => !!m.yocinema_id)) return rows;
      const serverRows = await fetchCatalogMovies().catch(() => []);
      if (serverRows.some((m) => !!m.yocinema_id) || rows.length === 0) {
        return serverRows.length > 0 ? serverRows : rows;
      }
      return rows;
    },
  });

export const movieQuery = (slug: string) =>
  queryOptions({
    queryKey: ["movie", slug],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("movies")
        .select(MOVIE_SELECT)
        .eq("slug", slug)
        .maybeSingle();
      if (!error && data) return normaliseMovie(data);
      return fetchCatalogMovieBySlug({ data: { slug } }).catch(() => null);
    },
  });

export const genresQuery = () =>
  queryOptions({
    queryKey: ["genres"],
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
    queryFn: async () => {
      const { data, error } = await supabase
        .from("series")
        .select("*, episodes(id)")
        .order("created_at", { ascending: false });
      const rows = !error && data ? data : [];
      if (rows.some((s) => !!(s as { yocinema_id?: string | null }).yocinema_id)) return rows;
      const serverSeries = await fetchCatalogSeriesList().catch(() => []);
      return serverSeries.length > 0 ? serverSeries : rows;
    },
  });

export const seriesQuery = (slug: string) =>
  queryOptions({
    queryKey: ["series", slug],
    queryFn: async () => {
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
      return fetchCatalogSeriesBySlug({ data: { slug } }).catch(() => null);
    },
  });

export const plansQuery = () =>
  queryOptions({
    queryKey: ["plans"],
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
