import { createFileRoute } from "@tanstack/react-router";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader } from "@/components/ms/PageHeader";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/search")({
  validateSearch: (s: Record<string, unknown>): BrowseFilters => parseBrowseSearch(s),
  head: () => ({
    meta: [
      { title: "Search Movies & Series — MovieStream" },
      {
        name: "description",
        content:
          "Search MovieStream movies and TV series by title, genre, VJ, category, actor, or release year.",
      },
      { property: "og:title", content: "Search Movies & Series — MovieStream" },
      {
        property: "og:description",
        content: "Find movies and TV series by title, genre, VJ, category, or year.",
      },
    ],
  }),
  component: SearchPage,
});

function SearchPage() {
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <>
      <PageHeader
        title="Search"
        subtitle="Find movies and TV series by title, genre, VJ, category, actor, or year."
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
