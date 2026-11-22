import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { movieQuery } from "@/lib/catalog";
import { getStream, previewHeartbeat } from "@/lib/stream.functions";
import { VideoPlayer } from "@/components/ms/VideoPlayer";
import { Paywall, PlayerLoading } from "@/components/ms/WatchGate";
import { getResumePosition, useSaveProgress } from "@/hooks/use-progress";

export const Route = createFileRoute("/_authenticated/watch/$slug")({
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(movieQuery(params.slug)).catch(() => null);
  },
  head: () => ({ meta: [{ title: "Now playing — MovieStream" }, { name: "robots", content: "noindex" }] }),
  component: WatchMovie,
});

function WatchMovie() {
  const { slug } = Route.useParams();
  const { userId } = Route.useRouteContext();
  const fetchStream = useServerFn(getStream);
  const beat = useServerFn(previewHeartbeat);
  const { data: movie, isLoading } = useQuery(movieQuery(slug));
  const stream = useQuery({
    queryKey: ["stream", movie?.id],
    enabled: !!movie,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      const [s, resume] = await Promise.all([fetchStream({ data: { movieId: movie!.id } }), getResumePosition(userId, { movieId: movie!.id })]);
      return { ...s, resume };
    },
  });
  const save = useSaveProgress(userId, { movieId: movie?.id });

  if (isLoading || stream.isLoading) return <PlayerLoading />;
  if (!movie) return <div className="p-20 text-center">Movie not found. <Link to="/" className="text-primary">Go home</Link></div>;
  if (stream.error) return <div className="p-20 text-center">Couldn't start playback. Please try again.</div>;
  const s = stream.data!;
  if (!s.ok && s.reason === "preview-used") {
    return <Paywall title={movie.title} backdrop={movie.backdrop_url} backTo={`/movie/${movie.slug}`} />;
  }
  if (!s.ok && s.reason === "provider-error") return <div className="p-20 text-center text-muted-foreground">{s.message || "Streaming provider error."}</div>;
  if (!s.ok) return <div className="p-20 text-center">This title isn't available to stream yet.</div>;

  return (
    <VideoPlayer
      src={s.url}
      title={movie.title}
      subtitle={`${movie.release_year} · ${movie.age_rating}`}
      poster={movie.backdrop_url}
      startAt={s.resume}
      subtitleUrl={s.subtitleUrl}
      subtitleLabel={s.subtitleLabel}
      onProgress={save}
      backTo={`/movie/${movie.slug}`}
      downloadTarget={{ movieId: movie.id }}
      preview={
        s.previewRemaining === null
          ? undefined
          : {
              remaining: s.previewRemaining,
              beat: (action) => beat({ data: { movieId: movie!.id, action } }),
            }
      }
    />
  );
}
