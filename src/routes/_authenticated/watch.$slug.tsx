import { useEffect, useRef } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { getMoviePreview, movieQuery } from "@/lib/catalog";
import { toCdnAssetUrl } from "@/lib/cdn";
import { preconnectKnownVideoCdn } from "@/lib/stream-warm";
import { getStream, previewHeartbeat } from "@/lib/stream.functions";
import {
  buildAuthRedirectSearch,
  isUnauthorizedAuthError,
  savePendingAuthIntent,
} from "@/lib/auth-guard";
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
  const navigate = useNavigate();
  const fetchStream = useServerFn(getStream);
  const beat = useServerFn(previewHeartbeat);
  const authRedirectedRef = useRef(false);
  useEffect(() => {
    preconnectKnownVideoCdn();
  }, []);
  const { data: movie, isLoading } = useQuery({
    ...movieQuery(slug),
    placeholderData: () => getMoviePreview(slug),
  });
  const stream = useQuery({
    queryKey: ["stream", slug],
    staleTime: 0,
    gcTime: 0,
    retry: (failureCount, error) => !isUnauthorizedAuthError(error) && failureCount < 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () =>
      fetchStream({
        data: movie?.id ? { movieId: movie.id } : { movieSlug: slug },
      }),
  });
  const save = useSaveProgress(userId, { movieId: movie?.id });

  const isAuthErr = isUnauthorizedAuthError(stream.error);

  useEffect(() => {
    if (!isAuthErr || authRedirectedRef.current) return;
    authRedirectedRef.current = true;
    const destination = `/watch/${encodeURIComponent(slug)}`;
    savePendingAuthIntent({
      redirect: destination,
      movieId: movie?.id,
      title: movie?.title,
    });
    void supabase.auth.signOut({ scope: "local" }).catch(() => null);
    void navigate({
      to: "/auth",
      search: buildAuthRedirectSearch({
        redirect: destination,
        movieId: movie?.id,
        title: movie?.title,
      }),
      replace: true,
    });
  }, [isAuthErr, slug, movie?.id, movie?.title, navigate]);

  if (isAuthErr) {
    return (
      <PlayerLoading
        backdrop={movie?.backdrop_url || movie?.poster_url}
        title={movie?.title}
        subtitle={movie ? `${movie.release_year} · ${movie.age_rating}` : undefined}
        backTo={movie ? `/movie/${movie.slug}` : "/movies"}
        stage="Session expired — redirecting to sign in…"
      />
    );
  }

  if ((!movie && isLoading) || stream.isLoading) {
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
  const s = stream.data;
  if (stream.error || !s) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
        <p className="text-base font-medium text-foreground">Couldn&apos;t start playback.</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Please check your connection and try again.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button
            variant="hero"
            disabled={stream.isFetching}
            onClick={() => void stream.refetch()}
          >
            <RefreshCw className={`size-4 ${stream.isFetching ? "animate-spin" : ""}`} />
            {stream.isFetching ? "Retrying…" : "Try again"}
          </Button>
          <Button asChild variant="glass">
            <Link to="/movie/$slug" params={{ slug: movie.slug }}>
              Back to movie
            </Link>
          </Button>
        </div>
      </div>
    );
  }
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
      alternateAudioSources={s.alternateAudioSources}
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
