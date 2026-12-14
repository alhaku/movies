// Shared client/server types and official TMDB genre definitions for Movies & TV Shows.

export type TmdbMediaCategory = "trending" | "popular" | "top_rated" | "new_releases";

export type TmdbGenreOption = {
  id: number;
  slug: string;
  name: string;
  cinemetaName: string;
};

export const TMDB_CATEGORY_OPTIONS: ReadonlyArray<{
  id: TmdbMediaCategory;
  label: string;
  description: string;
}> = [
  { id: "trending", label: "Trending", description: "Most talked-about titles right now" },
  { id: "popular", label: "Popular", description: "Viewer favorites worldwide" },
  { id: "top_rated", label: "Top Rated", description: "Highest rated movies & series" },
  { id: "new_releases", label: "New Releases", description: "Fresh releases & newly added" },
] as const;

export const TMDB_MOVIE_GENRES: readonly TmdbGenreOption[] = [
  { id: 28, slug: "action", name: "Action", cinemetaName: "Action" },
  { id: 12, slug: "adventure", name: "Adventure", cinemetaName: "Adventure" },
  { id: 16, slug: "animation", name: "Animation", cinemetaName: "Animation" },
  { id: 35, slug: "comedy", name: "Comedy", cinemetaName: "Comedy" },
  { id: 80, slug: "crime", name: "Crime", cinemetaName: "Crime" },
  { id: 99, slug: "documentary", name: "Documentary", cinemetaName: "Documentary" },
  { id: 18, slug: "drama", name: "Drama", cinemetaName: "Drama" },
  { id: 10751, slug: "family", name: "Family", cinemetaName: "Family" },
  { id: 14, slug: "fantasy", name: "Fantasy", cinemetaName: "Fantasy" },
  { id: 36, slug: "history", name: "History", cinemetaName: "History" },
  { id: 27, slug: "horror", name: "Horror", cinemetaName: "Horror" },
  { id: 9648, slug: "mystery", name: "Mystery", cinemetaName: "Mystery" },
  { id: 10749, slug: "romance", name: "Romance", cinemetaName: "Romance" },
  { id: 878, slug: "sci-fi", name: "Sci-Fi", cinemetaName: "Sci-Fi" },
  { id: 53, slug: "thriller", name: "Thriller", cinemetaName: "Thriller" },
  { id: 10752, slug: "war", name: "War", cinemetaName: "War" },
  { id: 37, slug: "western", name: "Western", cinemetaName: "Western" },
] as const;

export const TMDB_TV_GENRES: readonly TmdbGenreOption[] = [
  { id: 10759, slug: "action", name: "Action & Adventure", cinemetaName: "Action" },
  { id: 16, slug: "animation", name: "Animation", cinemetaName: "Animation" },
  { id: 35, slug: "comedy", name: "Comedy", cinemetaName: "Comedy" },
  { id: 80, slug: "crime", name: "Crime", cinemetaName: "Crime" },
  { id: 99, slug: "documentary", name: "Documentary", cinemetaName: "Documentary" },
  { id: 18, slug: "drama", name: "Drama", cinemetaName: "Drama" },
  { id: 10751, slug: "family", name: "Family", cinemetaName: "Family" },
  { id: 10765, slug: "sci-fi", name: "Sci-Fi & Fantasy", cinemetaName: "Sci-Fi" },
  { id: 9648, slug: "mystery", name: "Mystery", cinemetaName: "Mystery" },
  { id: 10764, slug: "reality", name: "Reality", cinemetaName: "Reality-TV" },
  { id: 10749, slug: "romance", name: "Romance", cinemetaName: "Romance" },
  { id: 53, slug: "thriller", name: "Thriller", cinemetaName: "Thriller" },
  { id: 10768, slug: "war", name: "War & Politics", cinemetaName: "War" },
  { id: 37, slug: "western", name: "Western", cinemetaName: "Western" },
] as const;

export function getGenresForMediaType(mediaType: "all" | "movie" | "tv"): readonly TmdbGenreOption[] {
  if (mediaType === "tv") return TMDB_TV_GENRES;
  return TMDB_MOVIE_GENRES;
}
