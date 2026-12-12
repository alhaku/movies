import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Search, X } from "lucide-react";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader } from "@/components/ms/PageHeader";
import { AxisSubjectGrid } from "@/components/ms/AxisCatalog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { fetchAxisSearchFn, fetchAxisTrendingFn } from "@/lib/yocinema-axis.functions";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/search")({
  validateSearch: (s: Record<string, unknown>): BrowseFilters => parseBrowseSearch(s),
  head: () => ({
    meta: [
      { title: "Search Movies & Series — MovieStream" },
      {
        name: "description",
        content:
          "Search MovieStream movies and TV series in your active catalogue.",
      },
      { property: "og:title", content: "Search Movies & Series — MovieStream" },
      {
        property: "og:description",
        content: "Find movies and TV series across your chosen MovieStream catalogue.",
      },
    ],
  }),
  component: SearchPage,
});

function NonTranslatedSearchView({
  initialQuery,
  onQueryChange,
}: {
  initialQuery: string;
  onQueryChange: (q: string) => void;
}) {
  const fetchSearch = useServerFn(fetchAxisSearchFn);
  const fetchTrending = useServerFn(fetchAxisTrendingFn);
  const [input, setInput] = useState(initialQuery);
  const [typeFilter, setTypeFilter] = useState<"all" | "movie" | "tv">("all");

  useEffect(() => {
    setInput(initialQuery);
  }, [initialQuery]);

  const trimmed = initialQuery.trim();

  const searchQuery = useQuery({
    queryKey: ["axis-search", "page", trimmed],
    enabled: trimmed.length >= 1,
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
    queryFn: () => fetchSearch({ data: { q: trimmed, limit: 40, feedMode: "any" } }),
  });

  const trendingQuery = useQuery({
    queryKey: ["axis-trending", "search-empty"],
    enabled: trimmed.length === 0,
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
    queryFn: () => fetchTrending({ data: { limit: 24, feedMode: "any" } }),
  });

  const rawItems = trimmed
    ? searchQuery.data?.ok
      ? searchQuery.data.results
      : []
    : trendingQuery.data?.ok
      ? trendingQuery.data.items
      : [];

  const filteredItems = useMemo(() => {
    if (typeFilter === "all") return rawItems;
    return rawItems.filter((item) => item.type === typeFilter);
  }, [rawItems, typeFilter]);

  const isLoading = trimmed ? searchQuery.isLoading : trendingQuery.isLoading;

  return (
    <>
      <PageHeader
        title="Search Non-Translated"
        subtitle="Search original-language movies, TV series, anime, and Nigerian cinema on YOCINEMA."
      />
      <div className="mx-auto max-w-[1600px] space-y-6 px-4 pb-16 md:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onQueryChange(input.trim());
            }}
            className="relative flex w-full max-w-xl items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                autoFocus
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Search movies, series, anime, or Nollywood titles…"
                className="h-11 w-full rounded-xl border border-border bg-surface pl-10 pr-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary"
              />
              {input && (
                <button
                  type="button"
                  onClick={() => {
                    setInput("");
                    onQueryChange("");
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <Button type="submit" variant="hero" className="h-11 px-5">
              Search
            </Button>
          </form>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "movie", label: "Movies" },
                { id: "tv", label: "TV Series" },
              ] as const
            ).map((tab) => (
              <Button
                key={tab.id}
                type="button"
                size="sm"
                variant={typeFilter === tab.id ? "hero" : "secondary"}
                onClick={() => setTypeFilter(tab.id)}
              >
                {tab.label}
              </Button>
            ))}
          </div>
        </div>

        {trimmed && !isLoading && (
          <p className="text-sm text-muted-foreground">
            Showing <strong className="text-foreground">{filteredItems.length}</strong>{" "}
            {filteredItems.length === 1 ? "result" : "results"} for &ldquo;{trimmed}&rdquo; in
            Non-Translated Movies (YOCINEMA)
          </p>
        )}

        {!trimmed && !isLoading && filteredItems.length > 0 && (
          <h2 className="font-display text-xl tracking-wide text-foreground">
            Trending on YOCINEMA
          </h2>
        )}

        {isLoading ? (
          <div className="flex min-h-[35vh] items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-5 animate-spin text-primary" />
            <span>{trimmed ? "Searching YOCINEMA…" : "Loading trending titles…"}</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface/60 px-6 py-12 text-center">
            <p className="text-base font-medium text-foreground">No matching titles found</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Try a different title or switch the Movies / TV Series filter above.
            </p>
          </div>
        ) : (
          <AxisSubjectGrid items={filteredItems} />
        )}
      </div>
    </>
  );
}

function SearchPage() {
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  const { user, contentPreference } = useAuth();

  if (user && contentPreference === "non_translated") {
    return (
      <NonTranslatedSearchView
        initialQuery={filters.q ?? ""}
        onQueryChange={(q) => navigate({ search: q ? { q } : {}, replace: true })}
      />
    );
  }

  return (
    <>
      <PageHeader
        title="Search"
        subtitle="Find translated movies and TV series by title, genre, VJ, category, actor, or year."
      />
      <MovieBrowser
        filters={filters}
        defaultType="all"
        showTypeTabs
        autoFocusQuery
        onChange={(f) => navigate({ search: clean(f), replace: true })}
      />
    </>
  );
}
