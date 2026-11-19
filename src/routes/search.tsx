import { createFileRoute } from "@tanstack/react-router";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader } from "@/components/ms/PageHeader";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/search")({
  validateSearch: (s: Record<string, unknown>): BrowseFilters => parseBrowseSearch(s),
  head: () => ({
    meta: [
      { title: "Search Movies — MovieStream" },
      { name: "description", content: "Search MovieStream by title, actor, genre, category or release year." },
      { property: "og:title", content: "Search Movies — MovieStream" },
      { property: "og:description", content: "Find your next movie by title, actor, genre or year." },
    ],
  }),
  component: SearchPage,
});

function SearchPage() {
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <>
      <PageHeader title="Search" subtitle="Find movies by title, actor, genre, category or year." />
      <MovieBrowser filters={filters} onChange={(f) => navigate({ search: clean(f), replace: true })} />
    </>
  );
}
