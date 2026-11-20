import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Hero } from "@/components/ms/Hero";
import { MovieRow } from "@/components/ms/MovieRow";
import { hasCategory, hasGenre, moviesQuery, normaliseMovie, MOVIE_SELECT, type Movie } from "@/lib/catalog";
import { useAuth } from "@/hooks/use-auth";

export const Route = createFileRoute("/")({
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
    queryFn: async () => {
      const { data } = await supabase
        .from("watch_history")
        .select(`position_seconds, duration_seconds, movies(${MOVIE_SELECT})`)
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
  const { data: movies = [], isLoading } = useQuery(moviesQuery());
  const { data: continueWatching = [] } = useContinueWatching();

  const rows = useMemo(() => {
    const by = (fn: (m: Movie) => boolean) => movies.filter(fn);
    const sorted = (f: (a: Movie, b: Movie) => number) => [...movies].sort(f);
    const trendingList = by((m) => hasCategory(m, "trending"));
    return {
      featured: movies.find((m) => m.is_featured) ?? movies[0],
      trending: trendingList.length > 0 ? trendingList : sorted((a, b) => b.rating - a.rating).slice(0, 15),
      latest: sorted((a, b) => b.release_year - a.release_year || b.created_at.localeCompare(a.created_at)).slice(0, 15),
      most: sorted((a, b) => b.view_count - a.view_count).slice(0, 15),
      action: by((m) => hasGenre(m, "action")),
      comedy: by((m) => hasGenre(m, "comedy")),
      romance: by((m) => hasGenre(m, "romance")),
      horror: by((m) => hasGenre(m, "horror")),
      african: by((m) => hasCategory(m, "african")),
      recommended: sorted((a, b) => b.rating - a.rating).slice(0, 15),
    };
  }, [movies]);

  const seeAll = (search: Record<string, string>) => (
    <Link to="/search" search={search} className="text-sm text-muted-foreground hover:text-primary">See all</Link>
  );

  return (
    <div>
      <Hero movie={rows.featured} />
      <div className="relative z-10 mt-2 space-y-6 sm:-mt-10 sm:space-y-8 md:-mt-16">
        {continueWatching.length > 0 && <MovieRow title="Continue Watching" movies={continueWatching} />}
        <MovieRow title="Trending Now" movies={rows.trending} loading={isLoading} />
        <MovieRow title="Latest Releases" movies={rows.latest} loading={isLoading} action={seeAll({ sort: "newest" })} />
        <MovieRow title="Most Watched" movies={rows.most} loading={isLoading} action={seeAll({ sort: "popular" })} />
        <MovieRow title="Action" movies={rows.action} loading={isLoading} action={seeAll({ genre: "action" })} />
        <MovieRow title="Comedy" movies={rows.comedy} loading={isLoading} action={seeAll({ genre: "comedy" })} />
        <MovieRow title="Romance" movies={rows.romance} loading={isLoading} action={seeAll({ genre: "romance" })} />
        <MovieRow title="Horror" movies={rows.horror} loading={isLoading} action={seeAll({ genre: "horror" })} />
        <MovieRow title="African Movies" movies={rows.african} loading={isLoading} action={seeAll({ category: "african" })} />
        <MovieRow title="Recommended For You" movies={rows.recommended} loading={isLoading} />
      </div>
    </div>
  );
}
