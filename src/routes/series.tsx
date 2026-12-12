import { createFileRoute, Outlet, useMatchRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader, Spinner } from "@/components/ms/PageHeader";
import { useAuth } from "@/hooks/use-auth";
import { fetchCatalogSearch } from "@/lib/catalog.functions";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/series")({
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
          "series",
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
              type: "series",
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
      { title: "TV Series — MovieStream" },
      {
        name: "description",
        content:
          "Binge-worthy drama series and shows, streaming now on MovieStream. Filter by genre, VJ, and release year.",
      },
      { property: "og:title", content: "TV Series — MovieStream" },
      { property: "og:description", content: "Binge-worthy series streaming now." },
    ],
  }),
  component: SeriesLayout,
});

function SeriesLayout() {
  const match = useMatchRoute();
  if (match({ to: "/series/$slug", fuzzy: true })) return <Outlet />;
  return <SeriesList />;
}

function SeriesList() {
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
        type: "tv",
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
        title="Series"
        subtitle="Episodes you'll want to watch back-to-back. Search or filter translated series by genre, VJ, and year."
      />
      <MovieBrowser
        filters={filters}
        defaultType="series"
        showQuery
        onChange={(f) => navigate({ search: clean(f), replace: true })}
      />
    </>
  );
}
