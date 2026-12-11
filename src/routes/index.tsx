import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Film, Mic2, Radio, RefreshCw, Trophy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAxisSportsFeedFn, type AxisSportsMatch } from "@/lib/yocinema-axis.functions";
import { Button } from "@/components/ui/button";
import { Hero } from "@/components/ms/Hero";
import { MovieRow } from "@/components/ms/MovieRow";
import {
  HIDE_ALL_PUBLIC_CATALOG,
  homepageCatalogQuery,
  isVisiblePublicCatalogRecord,
  normaliseMovie,
  MOVIE_CARD_SELECT,
  type HomepageCatalog,
} from "@/lib/catalog";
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
    if (typeof window !== "undefined") {
      void context.queryClient.prefetchQuery(homepageCatalogQuery());
      return;
    }
    // Prefetch SWR-cached slim homepage payload during SSR for instant first paint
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
    enabled: !!user && !HIDE_ALL_PUBLIC_CATALOG,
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
            r.movies &&
            isVisiblePublicCatalogRecord(r.movies) &&
            (r.duration_seconds === 0 || r.position_seconds < r.duration_seconds - 30),
        )
        .map((r) => normaliseMovie(r.movies));
    },
  });
}

function formatSportsKickoffShort(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString(undefined, {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function LiveSportsHomeStrip() {
  const fetchFeed = useServerFn(fetchAxisSportsFeedFn);
  const { data } = useQuery({
    queryKey: ["axis-sports-home-strip"],
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => fetchFeed({ data: { days: 2 } }),
  });

  if (!data?.ok) return null;
  const featured: AxisSportsMatch[] = [...data.live, ...data.fixtures].slice(0, 4);
  if (featured.length === 0) return null;
  const hasLive = data.live.length > 0;

  return (
    <section className="mx-auto max-w-[1600px] px-4 md:px-8" aria-label="Live Sports">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-lg tracking-wide text-foreground sm:text-xl">
          {hasLive ? (
            <Radio className="size-4 animate-pulse text-red-500" />
          ) : (
            <Trophy className="size-4 text-primary" />
          )}
          {hasLive ? `Live Sports (${data.live.length})` : "Upcoming Sports"}
        </h2>
        <Link to="/sports" className="text-xs text-muted-foreground hover:text-primary sm:text-sm">
          See all sports
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {featured.map((match) => {
          const isLive = match.status === "live";
          return (
            <Link
              key={match.id}
              to="/sports/$matchId"
              params={{ matchId: match.id }}
              className={`group flex flex-col justify-between rounded-xl border bg-surface/90 p-3.5 transition-colors hover:border-primary/70 hover:bg-surface ${
                isLive ? "border-red-500/45" : "border-border/80"
              }`}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate font-medium text-muted-foreground">{match.league}</span>
                {isLive ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-red-600/90 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                    <span className="size-1.5 animate-pulse rounded-full bg-white" />
                    {match.timeDesc || "LIVE"}
                  </span>
                ) : (
                  <span className="shrink-0 text-muted-foreground">
                    {formatSportsKickoffShort(match.startTime)}
                  </span>
                )}
              </div>
              <div className="space-y-1.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-foreground">
                    {match.teams.home.name}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-foreground">
                    {match.teams.home.score !== null ? match.teams.home.score : "-"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-foreground">
                    {match.teams.away.name}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-foreground">
                    {match.teams.away.score !== null ? match.teams.away.score : "-"}
                  </span>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function Home() {
  const { data, isLoading, isError, isFetching, refetch } = useQuery(homepageCatalogQuery());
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
  const topVjs = rows.topVjs?.slice(0, 14) ?? [];

  if (isError && !data) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="font-display text-3xl text-foreground">Couldn&apos;t load MovieStream</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          We couldn&apos;t reach the movie catalog right now. Please check your connection and try
          again.
        </p>
        <Button
          variant="hero"
          size="lg"
          className="mt-6"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
          {isFetching ? "Retrying…" : "Try again"}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <Hero
        movie={rows.featured}
        movies={featuredMovies}
        loading={isLoading}
        autoRotateMs={10_000}
      />
      {!HIDE_ALL_PUBLIC_CATALOG && (
        <div className="relative z-10 mt-2 space-y-6 sm:-mt-10 sm:space-y-8 md:-mt-16">
          <section className="mx-auto max-w-[1600px] px-4 md:px-8" aria-label="Explore catalogs">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <Link
              to="/movies"
              className="group flex items-center gap-3 rounded-xl border border-primary/35 bg-surface/90 px-4 py-3 transition-colors hover:border-primary hover:bg-primary/10"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Film className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground group-hover:text-primary">
                  All Direct Movies
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Browse {rows.totalCount > 0 ? rows.totalCount.toLocaleString() : "thousands of"} instant-play HD movies
                </p>
              </div>
            </Link>
            <Link
              to="/categories"
              className="group flex items-center gap-3 rounded-xl border border-border/80 bg-surface/90 px-4 py-3 transition-colors hover:border-primary hover:bg-primary/10"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Mic2 className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground group-hover:text-primary">
                  Genres &amp; VJs
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Explore movies by genre, category &amp; translator
                </p>
              </div>
            </Link>
            <Link
              to="/sports"
              className="group flex items-center gap-3 rounded-xl border border-border/80 bg-surface/90 px-4 py-3 transition-colors hover:border-primary hover:bg-primary/10"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Trophy className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground group-hover:text-primary">
                  Live Sports
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Live matches, fixtures, replays &amp; highlights
                </p>
              </div>
            </Link>
          </div>
        </section>

        <LiveSportsHomeStrip />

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
      )}
    </div>
  );
}
