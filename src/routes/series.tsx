import { createFileRoute, Outlet, useMatchRoute } from "@tanstack/react-router";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader } from "@/components/ms/PageHeader";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/series")({
  validateSearch: (s: Record<string, unknown>): BrowseFilters => parseBrowseSearch(s),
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
  return (
    <>
      <PageHeader
        title="Series"
        subtitle="Episodes you'll want to watch back-to-back. Search or filter by genre, VJ, and year."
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
