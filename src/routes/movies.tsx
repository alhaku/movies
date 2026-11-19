import { createFileRoute } from "@tanstack/react-router";
import { MovieBrowser, type BrowseFilters } from "@/components/ms/MovieBrowser";
import { PageHeader } from "@/components/ms/PageHeader";
import { clean, parseBrowseSearch } from "@/lib/search-params";

export const Route = createFileRoute("/movies")({
  validateSearch: (s: Record<string, unknown>): BrowseFilters => parseBrowseSearch(s),
  head: () => ({
    meta: [
      { title: "All Movies — MovieStream" },
      { name: "description", content: "Browse the full MovieStream movie library: action, comedy, romance, horror and African cinema." },
      { property: "og:title", content: "All Movies — MovieStream" },
      { property: "og:description", content: "Browse the full MovieStream movie library." },
    ],
  }),
  component: MoviesPage,
});

function MoviesPage() {
  const filters = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <>
      <PageHeader title="Movies" subtitle="The full MovieStream library. Filter by genre, category and year." />
      <MovieBrowser filters={filters} showQuery={false} onChange={(f) => navigate({ search: clean(f), replace: true })} />
    </>
  );
}
