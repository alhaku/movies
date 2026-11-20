import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, SearchX } from "lucide-react";
import { categoriesQuery, genresQuery, moviesQuery, type Movie } from "@/lib/catalog";
import { MovieCard, MovieCardSkeleton } from "./MovieCard";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type BrowseFilters = {
  q?: string | undefined;
  genre?: string | undefined;
  category?: string | undefined;
  year?: string | undefined;
  vj?: string | undefined;
  sort?: string | undefined;
  page?: string | undefined;
};

const ALL = "all";
const PAGE_SIZE = 24;

export function filterMovies(movies: Movie[], f: BrowseFilters) {
  const q = (f.q ?? "").trim().toLowerCase();
  let list = movies.filter((m) => {
    if (f.genre && !m.genres.some((g) => g.slug === f.genre)) return false;
    if (f.category && !m.categories.some((c) => c.slug === f.category)) return false;
    if (f.year && String(m.release_year) !== f.year) return false;
    if (f.vj && m.vj_name.toLowerCase() !== f.vj.toLowerCase()) return false;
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
  const s = f.sort ?? "relevance";
  list = [...list].sort((a, b) =>
    s === "newest"
      ? b.release_year - a.release_year
      : s === "oldest"
        ? a.release_year - b.release_year
        : s === "rating"
          ? b.rating - a.rating
          : s === "popular"
            ? b.view_count - a.view_count
            : s === "title"
              ? a.title.localeCompare(b.title)
              : 0,
  );
  return list;
}

export function MovieBrowser({
  filters,
  onChange,
  showQuery = true,
}: {
  filters: BrowseFilters;
  onChange: (f: BrowseFilters) => void;
  showQuery?: boolean;
}) {
  const { data: movies = [], isLoading } = useQuery(moviesQuery());
  const { data: genres = [] } = useQuery(genresQuery());
  const { data: categories = [] } = useQuery(categoriesQuery());
  const years = useMemo(() => [...new Set(movies.map((m) => m.release_year))].sort((a, b) => b - a), [movies]);
  const vjs = useMemo(
    () => [...new Set(movies.map((m) => m.vj_name).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [movies],
  );
  const results = useMemo(() => filterMovies(movies, filters), [movies, filters]);
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(totalPages, Math.max(1, Number(filters.page ?? "1") || 1));
  const paged = useMemo(
    () => results.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [results, currentPage],
  );

  const set = (k: keyof BrowseFilters, v: string) =>
    onChange({ ...filters, page: undefined, [k]: v === ALL || v === "" ? undefined : v });

  return (
    <div className="mx-auto max-w-[1600px] px-4 md:px-8">
      <div className="mb-6 grid grid-cols-2 gap-2.5 sm:mb-8 sm:grid-cols-3 sm:gap-3 lg:grid-cols-[2fr_repeat(5,1fr)]">
        {showQuery ? (
          <Input
            autoFocus
            placeholder="Search by title, actor, VJ, genre, year…"
            value={filters.q ?? ""}
            onChange={(e) => set("q", e.target.value)}
            className="col-span-2 h-11 bg-surface text-base sm:col-span-3 sm:text-sm lg:col-span-1"
            aria-label="Search movies"
          />
        ) : (
          <div className="hidden lg:block" />
        )}
        <Select value={filters.genre ?? ALL} onValueChange={(v) => set("genre", v)}>
          <SelectTrigger className="h-11 bg-surface" aria-label="Genre">
            <SelectValue placeholder="Genre" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All genres</SelectItem>
            {genres.map((g) => (
              <SelectItem key={g.id} value={g.slug}>
                {g.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.vj ?? ALL} onValueChange={(v) => set("vj", v)}>
          <SelectTrigger className="h-11 bg-surface" aria-label="VJ">
            <SelectValue placeholder="All VJs" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All VJs</SelectItem>
            {vjs.map((vj) => (
              <SelectItem key={vj} value={vj}>
                VJ {vj}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.category ?? ALL} onValueChange={(v) => set("category", v)}>
          <SelectTrigger className="h-11 bg-surface" aria-label="Category">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All categories</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.slug}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.year ?? ALL} onValueChange={(v) => set("year", v)}>
          <SelectTrigger className="h-11 bg-surface" aria-label="Year">
            <SelectValue placeholder="Year" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any year</SelectItem>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.sort ?? "relevance"} onValueChange={(v) => set("sort", v === "relevance" ? "" : v)}>
          <SelectTrigger className="h-11 bg-surface" aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="relevance">Relevance</SelectItem>
            <SelectItem value="newest">Newest</SelectItem>
            <SelectItem value="oldest">Oldest</SelectItem>
            <SelectItem value="rating">Top rated</SelectItem>
            <SelectItem value="popular">Most watched</SelectItem>
            <SelectItem value="title">Title A–Z</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <MovieCardSkeleton key={i} />
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center sm:py-24">
          <SearchX className="size-12 text-muted-foreground sm:size-14" />
          <h2 className="text-2xl sm:text-3xl">No movies found</h2>
          <p className="max-w-md text-sm text-muted-foreground sm:text-base">
            We couldn't find anything matching your search. Try a different title, actor, VJ or genre, or clear some filters.
          </p>
          <button onClick={() => onChange({})} className="mt-2 min-h-[40px] px-3 text-sm font-semibold text-primary hover:underline">
            Clear all filters
          </button>
        </div>
      ) : (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            {results.length} title{results.length === 1 ? "" : "s"}
            {totalPages > 1 && ` · Page ${currentPage} of ${totalPages}`}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {paged.map((m) => (
              <MovieCard key={m.id} movie={m} />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
              <Button
                variant="secondary"
                size="sm"
                className="min-h-[40px]"
                disabled={currentPage <= 1}
                onClick={() => onChange({ ...filters, page: currentPage <= 2 ? undefined : String(currentPage - 1) })}
              >
                <ChevronLeft className="size-4" /> Previous
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {currentPage} of {totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                className="min-h-[40px]"
                disabled={currentPage >= totalPages}
                onClick={() => onChange({ ...filters, page: String(currentPage + 1) })}
              >
                Next <ChevronRight className="size-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
