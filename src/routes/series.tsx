import { useState } from "react";
import { createFileRoute, Link, Outlet, useMatchRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Film, Star } from "lucide-react";
import { seriesListQuery } from "@/lib/catalog";
import { PageHeader } from "@/components/ms/PageHeader";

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

function SeriesPoster({
  posterUrl,
  backdropUrl,
  yocinemaId,
  title,
  priority,
}: {
  posterUrl: string;
  backdropUrl?: string | null;
  yocinemaId?: string | null;
  title: string;
  priority: boolean;
}) {
  const candidates: string[] = [];
  const push = (u?: string | null) => {
    if (u && u.trim() && !candidates.includes(u)) candidates.push(u);
  };
  push(posterUrl);
  if (yocinemaId) {
    push(`/api/yocinema/image?path=${encodeURIComponent(`/api/v1/movies/${yocinemaId}/cover`)}`);
  }
  push(backdropUrl);

  const [idx, setIdx] = useState(0);
  const src = candidates[idx] ?? null;

  if (!src) {
    return (
      <div
        aria-hidden
        className="flex size-full items-center justify-center bg-gradient-to-b from-surface to-background text-muted-foreground/50"
      >
        <Film className="size-10" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={priority ? "high" : "auto"}
      referrerPolicy="no-referrer"
      width={400}
      height={600}
      onError={() => setIdx((n) => n + 1)}
      className="size-full object-cover"
    />
  );
}

function SeriesList() {
  const { data = [], isLoading } = useQuery(seriesListQuery());
  return (
    <>
      <PageHeader title="Series" subtitle="Episodes you'll want to watch back-to-back." />
      <div className="mx-auto max-w-[1600px] px-4 md:px-8">
        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] w-full rounded-xl shimmer" />
            ))}
          </div>
        ) : data.length === 0 ? (
          <p className="py-20 text-center text-muted-foreground">No series yet. Check back soon.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {data.map((s, idx) => (
              <Link
                key={s.id}
                to="/series/$slug"
                params={{ slug: s.slug }}
                className="group relative block aspect-[2/3] overflow-hidden rounded-xl bg-muted shadow-card transition-transform sm:hover:scale-[1.04]"
              >
                <SeriesPoster
                  posterUrl={s.poster_url}
                  backdropUrl={s.backdrop_url}
                  yocinemaId={s.yocinema_id}
                  title={s.title}
                  priority={idx < 6}
                />
                <div className="absolute inset-0 bg-card-fade" />
                {s.vj_name && (
                  <span className="absolute right-1.5 top-1.5 max-w-[75%] truncate rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white sm:right-2 sm:top-2">
                    {s.vj_name}
                  </span>
                )}
                <div className="absolute inset-x-0 bottom-0 p-2.5 sm:p-3">
                  <h3 className="line-clamp-2 font-display text-lg leading-tight sm:text-xl">{s.title}</h3>
                  <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-muted-foreground sm:text-xs">
                    <Star className="size-3 shrink-0 fill-gold text-gold" />
                    <span className="truncate">
                      {Number(s.rating).toFixed(1)} · {s.episodes?.length ?? 0} eps
                      {s.country ? ` · ${s.country}` : ""}
                    </span>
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
