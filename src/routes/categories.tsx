import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { categoriesQuery, genresQuery, moviesQuery } from "@/lib/catalog";
import { PageHeader, Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/categories")({
  head: () => ({
    meta: [
      { title: "Categories & Genres — MovieStream" },
      { name: "description", content: "Explore MovieStream by genre and category, from action and horror to African movies." },
      { property: "og:title", content: "Categories & Genres — MovieStream" },
      { property: "og:description", content: "Explore movies by genre and category." },
    ],
  }),
  component: CategoriesPage,
});

function Tile({ title, count, image, search }: { title: string; count: number; image?: string | undefined; search: Record<string, string> }) {
  return (
    <Link to="/search" search={search} className="group relative block aspect-video overflow-hidden rounded-xl bg-muted shadow-card">
      {image && <img src={image} alt="" loading="lazy" className="size-full object-cover opacity-60 transition-all duration-500 sm:group-hover:scale-110 group-hover:opacity-80" />}
      <div className="absolute inset-0 bg-card-fade" />
      <div className="absolute inset-x-0 bottom-0 p-3 sm:p-4">
        <h3 className="truncate text-2xl leading-tight sm:text-3xl">{title}</h3>
        <p className="text-xs text-muted-foreground">{count} title{count === 1 ? "" : "s"}</p>
      </div>
    </Link>
  );
}

function CategoriesPage() {
  const { data: movies = [], isLoading } = useQuery(moviesQuery());
  const { data: genres = [] } = useQuery(genresQuery());
  const { data: categories = [] } = useQuery(categoriesQuery());
  if (isLoading) return <><PageHeader title="Categories" /><Spinner /></>;
  const pick = (fn: (m: (typeof movies)[number]) => boolean) => movies.filter(fn);
  return (
    <>
      <PageHeader title="Categories" subtitle="Pick a mood. We'll handle the rest." />
      <div className="mx-auto max-w-[1600px] space-y-8 px-4 sm:space-y-10 md:px-8">
        <section>
          <h2 className="mb-3 text-2xl sm:mb-4 sm:text-3xl">Collections</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {categories.map((c) => {
              const list = pick((m) => m.categories.some((x) => x.slug === c.slug));
              return <Tile key={c.id} title={c.name} count={list.length} image={list[0]?.backdrop_url} search={{ category: c.slug }} />;
            })}
          </div>
        </section>
        <section>
          <h2 className="mb-3 text-2xl sm:mb-4 sm:text-3xl">Genres</h2>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
            {genres.map((g) => {
              const list = pick((m) => m.genres.some((x) => x.slug === g.slug));
              return <Tile key={g.id} title={g.name} count={list.length} image={list[0]?.poster_url} search={{ genre: g.slug }} />;
            })}
          </div>
        </section>
      </div>
    </>
  );
}
