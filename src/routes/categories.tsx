import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Mic2 } from "lucide-react";
import { catalogSummaryQuery } from "@/lib/catalog";
import { applyCdnImageFallback, toCdnAssetUrl } from "@/lib/cdn";
import { PageHeader } from "@/components/ms/PageHeader";
import { ProviderRestrictedNotice } from "@/components/ms/CatalogueSelectionScreen";
import { useAuth } from "@/hooks/use-auth";
import { usePosterTilt } from "@/hooks/use-poster-3d";

export const Route = createFileRoute("/categories")({
  loader: async ({ context }) => {
    if (typeof window !== "undefined") {
      const prefEntries = context.queryClient.getQueriesData({ queryKey: ["content-preference"] });
      if (prefEntries.some(([, val]) => val === "non_translated")) return;
      void context.queryClient.prefetchQuery(catalogSummaryQuery()).catch(() => null);
      return;
    }
    await context.queryClient.ensureQueryData(catalogSummaryQuery()).catch(() => null);
  },
  head: () => ({
    meta: [
      { title: "Categories, Genres, VJs & Years — MovieStream" },
      {
        name: "description",
        content:
          "Explore MovieStream movies and TV series by category, genre, VJ translator, and release year.",
      },
      { property: "og:title", content: "Categories, Genres, VJs & Years — MovieStream" },
      {
        property: "og:description",
        content: "Explore movies and series by category, genre, VJ, and release year.",
      },
    ],
  }),
  component: CategoriesPageGuard,
});

function CategoriesPageGuard() {
  const { user, contentPreference } = useAuth();
  if (user && contentPreference === "non_translated") {
    return <ProviderRestrictedNotice required="translated" />;
  }
  return <CategoriesPage />;
}

function Tile({
  title,
  count,
  image,
  search,
}: {
  title: string;
  count: number;
  image?: string | undefined;
  search: Record<string, string>;
}) {
  const tiltHandlers = usePosterTilt<HTMLAnchorElement>({
    maxRotateX: 5,
    maxRotateY: 6.5,
    maxParallax: 4,
  });

  return (
    <div className="ms-poster-stage">
      <Link
        to="/search"
        search={search}
        draggable={false}
        {...tiltHandlers}
        className="ms-poster-card group relative block aspect-video w-full overflow-hidden rounded-xl bg-muted outline-none ring-primary focus-visible:ring-2"
      >
        {image && (
          <img
            src={toCdnAssetUrl(image)}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(e) => {
              if (!applyCdnImageFallback(e.currentTarget)) {
                e.currentTarget.style.display = "none";
              }
            }}
            className="ms-poster-media pointer-events-none size-full select-none object-cover opacity-65 transition-opacity duration-300 group-hover:opacity-85"
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-card-fade" />
        <div aria-hidden className="ms-poster-sheen pointer-events-none absolute inset-0" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 sm:p-4">
          <h3 className="truncate text-2xl leading-tight sm:text-3xl">{title}</h3>
          <p className="text-xs text-muted-foreground">
            {count.toLocaleString("en-US")} title{count === 1 ? "" : "s"}
          </p>
        </div>
      </Link>
    </div>
  );
}

function CategoriesPage() {
  const { data, isLoading } = useQuery(catalogSummaryQuery());
  const categories = (data?.categories ?? []).filter((c) => c.count > 0);
  const genres = (data?.genres ?? []).filter((g) => g.count > 0);
  const vjs = (data?.vjs ?? []).filter((v) => v.count > 0);
  const years = (data?.years ?? []).filter((y) => y.count > 0);

  if (isLoading) {
    return (
      <>
        <PageHeader
          title="Categories"
          subtitle="Browse movies and series by collection, genre, VJ, or release year."
        />
        <div className="mx-auto max-w-[1600px] space-y-8 px-4 sm:space-y-10 md:px-8">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aspect-video w-full rounded-xl shimmer" />
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Categories"
        subtitle="Browse movies and series by collection, genre, VJ, or release year."
      />
      <div className="mx-auto max-w-[1600px] space-y-8 px-4 sm:space-y-10 md:px-8">
        {categories.length === 0 && genres.length === 0 && vjs.length === 0 && years.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
            <h2 className="font-display text-2xl tracking-wide text-foreground sm:text-3xl">
              No categories available yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              Collections, genres, VJs, and release years will appear here once new titles are added.
            </p>
          </div>
        )}
        {categories.length > 0 && (
          <section>
            <h2 className="mb-3 text-2xl sm:mb-4 sm:text-3xl">Collections</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
              {categories.map((c) => (
                <Tile
                  key={c.id}
                  title={c.name}
                  count={c.count}
                  image={c.image}
                  search={c.slug === "tv-series" ? { type: "series" } : { category: c.slug }}
                />
              ))}
            </div>
          </section>
        )}

        {genres.length > 0 && (
          <section className="cv-row">
            <h2 className="mb-3 text-2xl sm:mb-4 sm:text-3xl">Genres</h2>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {genres.map((g) => (
                <Tile
                  key={g.id}
                  title={g.name}
                  count={g.count}
                  image={g.image}
                  search={{ genre: g.slug }}
                />
              ))}
            </div>
          </section>
        )}

        {vjs.length > 0 && (
          <section className="cv-row">
            <div className="mb-3 flex items-center gap-2 sm:mb-4">
              <Mic2 className="size-5 text-primary" />
              <h2 className="text-2xl sm:text-3xl">Browse by VJ</h2>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {vjs.map((vj) => (
                <Link
                  key={vj.name}
                  to="/search"
                  search={{ vj: vj.name }}
                  className="group flex flex-col justify-between rounded-xl border border-border/80 bg-surface/90 p-3.5 transition-colors hover:border-primary/60 hover:bg-surface"
                >
                  <div className="truncate font-semibold text-foreground group-hover:text-primary">
                    VJ {vj.name}
                  </div>
                  <div className="mt-1.5 text-xs text-muted-foreground">
                    {vj.count.toLocaleString("en-US")} title{vj.count === 1 ? "" : "s"}
                    {vj.movieCount > 0 && vj.seriesCount > 0
                      ? ` · ${vj.movieCount}m / ${vj.seriesCount}s`
                      : vj.seriesCount > 0
                        ? " · Series"
                        : ""}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {years.length > 0 && (
          <section className="cv-row">
            <div className="mb-3 flex items-center gap-2 sm:mb-4">
              <Calendar className="size-5 text-primary" />
              <h2 className="text-2xl sm:text-3xl">Browse by Year</h2>
            </div>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3 md:grid-cols-6 lg:grid-cols-8">
              {years.map((y) => (
                <Link
                  key={y.year}
                  to="/search"
                  search={{ year: String(y.year) }}
                  className="group rounded-xl border border-border/80 bg-surface/90 px-3 py-3 text-center transition-colors hover:border-primary/60 hover:bg-surface"
                >
                  <div className="font-display text-xl text-foreground group-hover:text-primary">
                    {y.year}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {y.count.toLocaleString("en-US")} title{y.count === 1 ? "" : "s"}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
