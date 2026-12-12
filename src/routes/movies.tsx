import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader, Spinner } from "@/components/ms/PageHeader";
import { useAuth } from "@/hooks/use-auth";
import { fetchCatalogSearch } from "@/lib/catalog.functions";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/movies")({
  validateSearch: (s: Record<string, unknown>): BrowseFilters => parseBrowseSearch(s),
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    if (typeof window === "undefined") return;
    const prefEntries = context.queryClient.getQueriesData({ queryKey: ["content-preference"] });
    if (prefEntries.some(([, val]) => val === "non_translated")) return;
    void context.queryClient
      .prefetchInfiniteQuery({
        queryKey: [
          "catalog-search-infinite",
          "movie",
          deps.q ?? "",
          deps.genre ?? "",
          deps.category ?? "",
          deps.year ?? "",
          deps.vj ?? "",
          deps.sort ?? "relevance",
        ],
        initialPageParam: 1,
        staleTime: 1000 * 60 * 2,
        queryFn: ({ pageParam }) =>
          fetchCatalogSearch({
            data: {
              q: deps.q,
              type: "movie",
              genre: deps.genre,
              category: deps.category,
              year: deps.year,
              vj: deps.vj,
              sort: deps.sort,
              page: pageParam,
              limit: 24,
            },
          }),
        getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
      })
      .catch(() => null);
  },
  head: () => ({
    meta: [
      { title: "All Movies — MovieStream" },
      {
        name: "description",
        content:
          "Browse the full MovieStream movie library by title, genre, category, VJ, and release year.",
      },
      { property: "og:title", content: "All Movies — MovieStream" },
      { property: "og:description", content: "Browse the full MovieStream movie library." },
    ],
  }),
  component: MoviesPage,
});

function MoviesPage() {
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  const rootNavigate = useNavigate();
  const { user, contentPreference } = useAuth();
  const isNonTranslated = Boolean(user && contentPreference === "non_translated");

  useEffect(() => {
    if (!isNonTranslated) return;
    void rootNavigate({
      to: "/originals",
      search: {
        view: "browse",
        type: "movie",
        ...(filters.q ? { q: filters.q } : {}),
      },
      replace: true,
    });
  }, [isNonTranslated, filters.q, rootNavigate]);

  if (isNonTranslated) {
    return <Spinner />;
  }

  return (
    <>
      <PageHeader
        title="Movies"
        subtitle="The full translated movie library on SoftWatch. Search or filter by genre, category, VJ, and year."
      />
      <MovieBrowser
        filters={filters}
        defaultType="movie"
        showQuery
        onChange={(f) => navigate({ search: clean(f), replace: true })}
      />
    </>
  );
}
