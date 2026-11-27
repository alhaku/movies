import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMoviePreview, movieQuery } from "@/lib/catalog";
import { toCdnAssetUrl } from "@/lib/cdn";
import { getStream, previewHeartbeat } from "@/lib/stream.functions";
import { VideoPlayer } from "@/components/ms/VideoPlayer";
import { BunnyStreamPlayer } from "@/components/ms/BunnyStreamPlayer";
import { Paywall, PlayerLoading } from "@/components/ms/WatchGate";
import { useSaveProgress } from "@/hooks/use-progress";

export const Route = createFileRoute("/_authenticated/watch/$slug")({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(movieQuery(params.slug));
  },
  head: () => ({ meta: [{ title: "Now playing — MovieStream" }, { name: "robots", content: "noindex" }] }),
  component: WatchMovie,
});

function WatchMovie() {
  const { slug } = Route.useParams();
  const { userId } = Route.useRouteContext();
  const fetchStream = useServerFn(getStream);
  const beat = useServerFn(previewHeartbeat);
  const { data: movie, isLoading } = useQuery({
    ...movieQuery(slug),
    placeholderData: () => getMoviePreview(slug),
  });
  const stream = useQuery({
    queryKey: ["stream", slug],
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () =>
      fetchStream({
        data: movie?.id ? { movieId: movie.id } : { movieSlug: slug },
      }),
  });
  const save = useSaveProgress(userId, { movieId: movie?.id });

  if (isLoading || stream.isLoading) {
    return (
      <PlayerLoading
        backdrop={movie?.backdrop_url || movie?.poster_url}
        title={movie?.title}
        subtitle={movie ? `${movie.release_year} · ${movie.age_rating}` : undefined}
        backTo={movie ? `/movie/${movie.slug}` : "/movies"}
        stage={stream.isLoading ? "Resolving video stream…" : "Loading movie details…"}
      />
    );
  }
  if (!movie) return <div className="p-20 text-center">Movie not found. <Link to="/" className="text-primary">Go home</Link></div>;
  if (stream.error) return <div className="p-20 text-center">Couldn't start playback. Please try again.</div>;
  const s = stream.data!;
  if (!s.ok && (s.reason === "preview-used" || s.reason === "promo-expired")) {
    return (
      <Paywall
        title={movie.title}
        backdrop={movie.backdrop_url}
        backTo={`/movie/${movie.slug}`}
        variant={s.reason === "promo-expired" ? "promo-expired" : "preview-ended"}
      />
    );
  }
  if (!s.ok && s.reason === "provider-error") return <div className="p-20 text-center text-muted-foreground">{s.message || "Streaming provider error."}</div>;
  if (!s.ok) return <div className="p-20 text-center">This title isn't available to stream yet.</div>;

  const previewConfig =
    s.previewRemaining === null
      ? undefined
      : {
          remaining: s.previewRemaining,
          beat: (action: "start" | "tick" | "pause") => beat({ data: { movieId: movie.id, action } }),
        };

  if (s.embedUrl) {
    return (
      <BunnyStreamPlayer
        embedUrl={s.embedUrl}
        title={movie.title}
        subtitle={`${movie.release_year} · ${movie.age_rating}`}
        poster={toCdnAssetUrl(movie.backdrop_url)}
        startAt={s.resumePosition ?? 0}
        onProgress={save}
        backTo={`/movie/${movie.slug}`}
        downloadTarget={{ movieId: movie.id }}
        preview={previewConfig}
      />
    );
  }

  return (
    <VideoPlayer
      src={s.url}
      fallbackUrl={s.fallbackUrl}
      title={movie.title}
      subtitle={`${movie.release_year} · ${movie.age_rating}`}
      poster={toCdnAssetUrl(movie.backdrop_url)}
      startAt={s.resumePosition ?? 0}
      subtitleUrl={s.subtitleUrl}
      subtitleLabel={s.subtitleLabel}
      onProgress={save}
      backTo={`/movie/${movie.slug}`}
      downloadTarget={{ movieId: movie.id }}
      preview={previewConfig}
    />
  );
}
