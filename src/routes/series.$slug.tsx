import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Globe, Mic, Play, Star } from "lucide-react";
import { seriesQuery } from "@/lib/catalog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/series/$slug")({
  loader: async ({ context, params }) => {
    const s = await context.queryClient.ensureQueryData(seriesQuery(params.slug));
    if (!s) throw notFound();
    return { title: s.title, description: s.description };
  },
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
          { title: `${loaderData.title} — Series on MovieStream` },
          { name: "description", content: loaderData.description.slice(0, 155) },
          { property: "og:title", content: `${loaderData.title} — MovieStream` },
          { property: "og:description", content: loaderData.description.slice(0, 155) },
          { property: "og:type", content: "video.tv_show" },
        ]
      : [{ title: "Series unavailable — MovieStream" }, { name: "robots", content: "noindex" }],
  }),
  pendingComponent: Spinner,
  component: SeriesDetails,
});

function SeriesDetails() {
  const { slug } = Route.useParams();
  const { user } = useAuth();
  const { data: s } = useQuery(seriesQuery(slug));
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);

  const epIds = useMemo(() => (s?.episodes ?? []).map((e) => e.id), [s]);

  const { data: history = [] } = useQuery({
    queryKey: ["series-history", user?.id, s?.id],
    enabled: !!user && epIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from("watch_history")
        .select("episode_id, position_seconds, duration_seconds, updated_at")
        .eq("user_id", user!.id)
        .in("episode_id", epIds)
        .order("updated_at", { ascending: false });
      return data ?? [];
    },
  });

  if (!s) return <Spinner />;

  const seasons = [...new Set(s.episodes.map((e) => e.season_number))].sort((a, b) => a - b);
  const activeSeason = selectedSeason && seasons.includes(selectedSeason) ? selectedSeason : seasons[0] ?? 1;
  const visibleEpisodes = s.episodes.filter((e) => e.season_number === activeSeason);

  const progressMap = new Map(history.map((h) => [h.episode_id, h]));
  const lastWatched = history[0] ? s.episodes.find((e) => e.id === history[0]!.episode_id) : undefined;
  const primaryEpisode = lastWatched ?? s.episodes[0];

  return (
    <div>
      <section className="relative min-h-[70vh] overflow-hidden">
        <img src={s.backdrop_url} alt="" className="absolute inset-0 size-full object-cover opacity-50" />
        <div className="absolute inset-0 bg-hero-x" />
        <div className="absolute inset-0 bg-hero-y" />
        <div className="relative mx-auto max-w-[1600px] space-y-4 px-4 pb-12 pt-40 md:px-8">
          <span className="rounded bg-primary px-2 py-0.5 text-xs font-bold uppercase tracking-widest text-primary-foreground">Series</span>
          <h1 className="text-6xl md:text-8xl">{s.title}</h1>
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="flex items-center gap-1 text-foreground">
              <Star className="size-4 fill-gold text-gold" />
              {Number(s.rating).toFixed(1)}
            </span>
            <span>{s.release_year}</span>
            <span className="rounded border border-border px-1.5">{s.age_rating}</span>
            <span>{s.genre}</span>
            {s.country && (
              <span className="flex items-center gap-1">
                <Globe className="size-3.5" /> {s.country}
              </span>
            )}
            {s.vj_name && (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">
                <Mic className="size-3" /> VJ {s.vj_name}
              </span>
            )}
            <span>
              {seasons.length} {seasons.length === 1 ? "season" : "seasons"} · {s.episodes.length} episodes
            </span>
          </div>
          <p className="max-w-2xl text-lg text-foreground/85">{s.description}</p>
          {s.cast_members.length > 0 && (
            <p className="text-sm text-muted-foreground">Starring {s.cast_members.slice(0, 8).join(", ")}</p>
          )}
          {primaryEpisode && (
            <Button asChild variant="hero" size="xl">
              <Link to="/watch/episode/$id" params={{ id: primaryEpisode.id }}>
                <Play className="fill-current" />{" "}
                {lastWatched ? "Resume" : "Play"} S{primaryEpisode.season_number} E{primaryEpisode.episode_number}
              </Link>
            </Button>
          )}
        </div>
      </section>

      <section className="mx-auto max-w-[1600px] px-4 py-8 md:px-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-3xl">Episodes</h2>
          {seasons.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {seasons.map((sn) => (
                <button
                  key={sn}
                  type="button"
                  onClick={() => setSelectedSeason(sn)}
                  className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
                    sn === activeSeason
                      ? "bg-primary text-primary-foreground"
                      : "bg-surface text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  Season {sn}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-3">
          {visibleEpisodes.map((e) => {
            const prog = progressMap.get(e.id);
            const pct =
              prog && prog.duration_seconds > 0
                ? Math.min(100, Math.round((prog.position_seconds / prog.duration_seconds) * 100))
                : 0;
            return (
              <Link
                key={e.id}
                to="/watch/episode/$id"
                params={{ id: e.id }}
                className="group flex gap-4 rounded-xl bg-surface p-3 transition-colors hover:bg-accent"
              >
                <div className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg bg-muted md:w-56">
                  <img src={e.thumbnail_url || s.backdrop_url} alt="" loading="lazy" className="size-full object-cover" />
                  <Play className="absolute inset-0 m-auto size-10 rounded-full bg-background/60 p-2 opacity-0 transition-opacity group-hover:opacity-100" />
                  {pct > 0 && (
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-foreground/20">
                      <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <div className="min-w-0 py-1">
                  <p className="text-xs text-muted-foreground">
                    Season {e.season_number} · Episode {e.episode_number}
                    {e.duration_minutes > 0 ? ` · ${e.duration_minutes}m` : ""}
                    {pct > 0 ? ` · ${pct}% watched` : ""}
                  </p>
                  <h3 className="font-display text-2xl">{e.title}</h3>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{e.description}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
