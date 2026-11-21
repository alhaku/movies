import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Hero } from "@/components/ms/Hero";
import { MovieRow } from "@/components/ms/MovieRow";
import {
  homepageCatalogQuery,
  normaliseMovie,
  MOVIE_CARD_SELECT,
  type HomepageCatalog,
} from "@/lib/catalog";
import { useAuth } from "@/hooks/use-auth";

const EMPTY_HOME: HomepageCatalog = {
  featured: null,
  trending: [],
  latest: [],
  most: [],
  action: [],
  comedy: [],
  romance: [],
  horror: [],
  african: [],
  recommended: [],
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
      { name: "description", content: "Trending, latest and African movies streaming in HD. Plans from UGX 3,000 a week." },
      { property: "og:title", content: "MovieStream — Watch Movies & Series Online" },
      { property: "og:description", content: "Trending, latest and African movies streaming in HD. Plans from UGX 3,000 a week." },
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
        .filter((r) => r.movies && (r.duration_seconds === 0 || r.position_seconds < r.duration_seconds - 30))
        .map((r) => normaliseMovie(r.movies));
    },
  });
}

function Home() {
  const { data, isLoading } = useQuery(homepageCatalogQuery());
  const rows: HomepageCatalog =
    data && typeof data === "object" && !Array.isArray(data)
      ? { ...EMPTY_HOME, ...data }
      : EMPTY_HOME;
  const { data: continueWatching = [] } = useContinueWatching();

  const seeAll = (search: Record<string, string>) => (
    <Link to="/search" search={search} className="text-sm text-muted-foreground hover:text-primary">
      See all
    </Link>
  );

  return (
    <div>
      <Hero movie={rows.featured} />
      <div className="relative z-10 mt-2 space-y-6 sm:-mt-10 sm:space-y-8 md:-mt-16">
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
        <MovieRow
          title="African Movies"
          movies={rows.african}
          loading={isLoading}
          defer
          action={seeAll({ category: "african" })}
        />
        <MovieRow
          title="Recommended For You"
          movies={rows.recommended}
          loading={isLoading}
          defer
        />
      </div>
    </div>
  );
}
