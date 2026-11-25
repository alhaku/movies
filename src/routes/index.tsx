import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Mic2, Radio, Tv } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Hero } from "@/components/ms/Hero";
import { MovieRow } from "@/components/ms/MovieRow";
import {
  homepageCatalogQuery,
  normaliseMovie,
  MOVIE_CARD_SELECT,
  type HomepageCatalog,
} from "@/lib/catalog";
import { getMunowatchPublicShowcase } from "@/lib/munowatch.functions";
import { useAuth } from "@/hooks/use-auth";

const EMPTY_HOME: HomepageCatalog = {
  featured: null,
  featuredList: [],
  trending: [],
  latest: [],
  most: [],
  action: [],
  comedy: [],
  romance: [],
  horror: [],
  african: [],
  recommended: [],
  categoryRows: [],
  totalCount: 0,
};

export const Route = createFileRoute("/")({
  loader: async ({ context }) => {
    // Prefetch SWR-cached slim homepage payload during SSR/navigation for instant first paint
    await context.queryClient.ensureQueryData(homepageCatalogQuery()).catch(() => null);
  },
  head: () => ({
    meta: [
      { title: "MovieStream — Watch Movies & Series Online in HD" },
      {
        name: "description",
        content:
          "Trending, latest and African movies streaming in HD. Plans from UGX 3,000 a week.",
      },
      { property: "og:title", content: "MovieStream — Watch Movies & Series Online" },
      {
        property: "og:description",
        content:
          "Trending, latest and African movies streaming in HD. Plans from UGX 3,000 a week.",
      },
    ],
  }),
  component: Home,
});

function useContinueWatching() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["continue", user?.id],
    enabled: !!user,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data } = await supabase
        .from("watch_history")
        .select(`position_seconds, duration_seconds, movies(${MOVIE_CARD_SELECT})`)
        .eq("user_id", user!.id)
        .not("movie_id", "is", null)
        .order("updated_at", { ascending: false })
        .limit(15);
      return (data ?? [])
        .filter(
          (r) =>
            r.movies && (r.duration_seconds === 0 || r.position_seconds < r.duration_seconds - 30),
        )
        .map((r) => normaliseMovie(r.movies));
    },
  });
}

function Home() {
  const { data, isLoading } = useQuery(homepageCatalogQuery());
  const fetchShowcase = useServerFn(getMunowatchPublicShowcase);
  const { data: showcase } = useQuery({
    queryKey: ["munowatch-public-showcase"],
    queryFn: () => fetchShowcase(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const rows: HomepageCatalog =
    data && typeof data === "object" && !Array.isArray(data)
      ? { ...EMPTY_HOME, ...data }
      : EMPTY_HOME;
  const { data: continueWatching = [] } = useContinueWatching();

  const seeAll = (search: Record<string, string>) => (
    <Link to="/movies" search={search} className="text-sm text-muted-foreground hover:text-primary">
      See all
    </Link>
  );

  const categoryRows = rows.categoryRows ?? [];
  const featuredMovies =
    rows.featuredList && rows.featuredList.length > 0
      ? rows.featuredList
      : [rows.featured, ...rows.trending.slice(0, 5)].filter((m): m is NonNullable<typeof m> =>
          Boolean(m),
        );
  const topVjs = showcase?.vjs?.slice(0, 14) ?? [];
  const liveChannels = showcase?.channels ?? [];
  const addedToday = showcase?.today?.totalAddedToday ?? 0;

  return (
    <div>
      <Hero movie={rows.featured} movies={featuredMovies} autoRotateMs={10_000} />
      <div className="relative z-10 mt-2 space-y-6 sm:-mt-10 sm:space-y-8 md:-mt-16">
        {categoryRows.length > 0 && (
          <section className="mx-auto max-w-[1600px] px-4 md:px-8" aria-label="Browse by category">
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              <Link
                to="/movies"
                search={{ sort: "category" }}
                className="shrink-0 rounded-md border border-primary/50 bg-primary/15 px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-primary hover:text-primary-foreground sm:text-sm"
              >
                All Categories ({rows.totalCount})
              </Link>
              {categoryRows.map((cat) => (
                <Link
                  key={cat.id}
                  to="/movies"
                  search={{ genre: cat.slug }}
                  className="shrink-0 rounded-md border border-border/70 bg-surface/90 px-3.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground sm:text-sm"
                >
                  {cat.name}
                  <span className="ml-1.5 text-[11px] opacity-70">{cat.count}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {(liveChannels.length > 0 || addedToday > 0) && (
          <section
            className="mx-auto max-w-[1600px] px-4 md:px-8"
            aria-label="Live TV and Today's Updates"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface/90 px-4 py-3">
              <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
                <Link
                  to="/munowatch"
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary/15 px-2.5 py-1 font-semibold text-primary hover:bg-primary hover:text-primary-foreground"
                >
                  <Radio className="size-3.5 animate-pulse" />
                  <span>Live TV ({liveChannels.length})</span>
                </Link>
                {addedToday > 0 && (
                  <span className="text-muted-foreground">
                    <strong className="text-foreground">{addedToday}</strong> new additions synced
                    today
                  </span>
                )}
                <div className="hidden items-center gap-2 md:flex">
                  {liveChannels.slice(0, 3).map((ch) => (
                    <Link
                      key={ch.id}
                      to="/munowatch"
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/80 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                    >
                      <Tv className="size-3 text-primary" />
                      <span>{ch.name}</span>
                    </Link>
                  ))}
                </div>
              </div>
              <Link
                to="/munowatch"
                className="text-xs font-medium text-primary hover:underline sm:text-sm"
              >
                Open Live &amp; Daily Stats &rarr;
              </Link>
            </div>
          </section>
        )}

        {topVjs.length > 0 && (
          <section className="mx-auto max-w-[1600px] px-4 md:px-8" aria-label="Browse by VJ">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-display text-lg tracking-wide text-foreground sm:text-xl">
                <Mic2 className="size-4 text-primary" /> Browse by VJ
              </h2>
              <Link
                to="/categories"
                className="text-xs text-muted-foreground hover:text-primary sm:text-sm"
              >
                All VJs
              </Link>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              {topVjs.map((vj) => (
                <Link
                  key={vj.name}
                  to="/search"
                  search={{ vj: vj.name }}
                  className="shrink-0 rounded-md border border-border/70 bg-surface/90 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground sm:text-sm"
                >
                  VJ {vj.name}
                  <span className="ml-1.5 text-[11px] opacity-70">{vj.totalCount}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {continueWatching.length > 0 && (
          <MovieRow title="Continue Watching" movies={continueWatching} priority />
        )}
        <MovieRow
          title="Trending Now"
          movies={rows.trending}
          loading={isLoading}
          priority={continueWatching.length === 0}
        />
        <MovieRow
          title="Latest Releases"
          movies={rows.latest}
          loading={isLoading}
          action={seeAll({ sort: "newest" })}
        />
        <MovieRow
          title="Most Watched"
          movies={rows.most}
          loading={isLoading}
          defer
          action={seeAll({ sort: "popular" })}
        />

        {categoryRows.length > 0 ? (
          categoryRows.map((cat) => (
            <MovieRow
              key={cat.id}
              title={cat.name}
              movies={cat.movies}
              loading={isLoading}
              defer
              action={seeAll({ genre: cat.slug })}
            />
          ))
        ) : (
          <>
            <MovieRow
              title="Action"
              movies={rows.action}
              loading={isLoading}
              defer
              action={seeAll({ genre: "action" })}
            />
            <MovieRow
              title="Comedy"
              movies={rows.comedy}
              loading={isLoading}
              defer
              action={seeAll({ genre: "comedy" })}
            />
            <MovieRow
              title="Romance"
              movies={rows.romance}
              loading={isLoading}
              defer
              action={seeAll({ genre: "romance" })}
            />
            <MovieRow
              title="Horror"
              movies={rows.horror}
              loading={isLoading}
              defer
              action={seeAll({ genre: "horror" })}
            />
          </>
        )}

        <MovieRow
          title="African Movies"
          movies={rows.african}
          loading={isLoading}
          defer
          action={seeAll({ category: "african" })}
        />
        <MovieRow title="Recommended For You" movies={rows.recommended} loading={isLoading} defer />
      </div>
    </div>
  );
}
