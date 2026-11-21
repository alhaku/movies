import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getStream, previewHeartbeat } from "@/lib/stream.functions";
import { VideoPlayer } from "@/components/ms/VideoPlayer";
import { Paywall, PlayerLoading } from "@/components/ms/WatchGate";
import { getResumePosition, useSaveProgress } from "@/hooks/use-progress";
import { fetchCatalogEpisodeById } from "@/lib/catalog.functions";

export const Route = createFileRoute("/_authenticated/watch/episode/$id")({
  head: () => ({ meta: [{ title: "Now playing — MovieStream" }, { name: "robots", content: "noindex" }] }),
  component: WatchEpisode,
});

function WatchEpisode() {
  const { id } = Route.useParams();
  const { userId } = Route.useRouteContext();
  const fetchStream = useServerFn(getStream);
  const beat = useServerFn(previewHeartbeat);
  const loadEp = useServerFn(fetchCatalogEpisodeById);
  const ep = useQuery({
    queryKey: ["episode", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("episodes").select("*, series(*, episodes(id, season_number, episode_number, title))").eq("id", id).maybeSingle();
      if (!error && data) return data;
      return loadEp({ data: { id } }).catch(() => null);
    },
  });
  const stream = useQuery({
    queryKey: ["stream-ep", id],
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      const [s, resume] = await Promise.all([fetchStream({ data: { episodeId: id } }), getResumePosition(userId, { episodeId: id })]);
      return { ...s, resume };
    },
  });
  const save = useSaveProgress(userId, { episodeId: id });

  if (ep.isLoading || stream.isLoading) return <PlayerLoading />;
  const e = ep.data;
  if (!e || !e.series) return <div className="p-20 text-center">Episode not found. <Link to="/series" className="text-primary">Browse series</Link></div>;
  const s = stream.data;
  if (!s || stream.error) return <div className="p-20 text-center">Couldn't start playback. Please try again.</div>;
  if (!s.ok && s.reason === "preview-used") {
    return <Paywall title={e.series.title} backdrop={e.series.backdrop_url} backTo={`/series/${e.series.slug}`} />;
  }
  if (!s.ok && s.reason === "provider-error") return <div className="p-20 text-center text-muted-foreground">{s.message || "Streaming provider error."}</div>;
  if (!s.ok) return <div className="p-20 text-center">This episode isn't available to stream yet.</div>;

  const list = [...(e.series.episodes ?? [])].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
  const idx = list.findIndex((x) => x.id === e.id);
  const nextEp = idx >= 0 ? list[idx + 1] : undefined;

  return (
    <VideoPlayer
      key={id}
      src={s.url}
      title={e.series.title}
      subtitle={`S${e.season_number} E${e.episode_number} · ${e.title}`}
      poster={e.thumbnail_url || e.series.backdrop_url}
      startAt={s.resume}
      subtitleUrl={s.subtitleUrl}
      subtitleLabel={s.subtitleLabel}
      onProgress={save}
      backTo={`/series/${e.series.slug}`}
      downloadTarget={{ episodeId: id }}
      preview={
        s.previewRemaining === null
          ? undefined
          : {
              remaining: s.previewRemaining,
              beat: (action) => beat({ data: { episodeId: id, action } }),
            }
      }
      next={nextEp ? { label: `E${nextEp.episode_number} · ${nextEp.title}`, episodeId: nextEp.id } : undefined}
    />
  );
}
