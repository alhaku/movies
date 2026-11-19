import { createFileRoute, Link, Outlet, useMatchRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { seriesListQuery } from "@/lib/catalog";
import { PageHeader, Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/series")({
  head: () => ({
    meta: [
      { title: "TV Series — MovieStream" },
      { name: "description", content: "Binge-worthy drama series and shows, streaming now on MovieStream." },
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
  const { data = [], isLoading } = useQuery(seriesListQuery());
  return (
    <>
      <PageHeader title="Series" subtitle="Episodes you'll want to watch back-to-back." />
      <div className="mx-auto max-w-[1600px] px-4 md:px-8">
        {isLoading ? <Spinner /> : data.length === 0 ? (
          <p className="py-20 text-center text-muted-foreground">No series yet. Check back soon.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {data.map((s) => (
              <Link
                key={s.id}
                to="/series/$slug"
                params={{ slug: s.slug }}
                className="group relative block aspect-[2/3] overflow-hidden rounded-xl bg-muted shadow-card transition-transform hover:scale-[1.04]"
              >
                <img src={s.poster_url} alt={s.title} loading="lazy" className="size-full object-cover" />
                <div className="absolute inset-0 bg-card-fade" />
                {s.vj_name && (
                  <span className="absolute right-2 top-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white backdrop-blur-sm">
                    {s.vj_name}
                  </span>
                )}
                <div className="absolute bottom-0 p-3">
                  <h3 className="font-display text-xl leading-tight">{s.title}</h3>
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <Star className="size-3 fill-gold text-gold" />
                    {Number(s.rating).toFixed(1)} · {s.episodes?.length ?? 0} eps
                    {s.country ? ` · ${s.country}` : ""}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
