import { memo, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Info, Play, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Movie } from "@/lib/catalog";
import { buildImageCandidateUrls } from "@/lib/cdn";
import { formatDuration } from "@/lib/format";
import { warmMovieStream } from "@/lib/stream-warm";

export const Hero = memo(function Hero({ movie }: { movie: Movie | null | undefined }) {
  const backdropUrl = movie?.backdrop_url;
  const posterUrl = movie?.poster_url;
  const candidates = useMemo(
    () => (backdropUrl || posterUrl ? buildImageCandidateUrls([backdropUrl, posterUrl]) : []),
    [backdropUrl, posterUrl],
  );
  const [srcIdx, setSrcIdx] = useState(0);

  useEffect(() => {
    setSrcIdx(0);
  }, [movie?.id, movie?.backdrop_url, movie?.poster_url]);

  const src = candidates[srcIdx] ?? "";

  // Warm the featured movie's CDN redirect after initial hero paint so clicking Watch Now starts immediately
  useEffect(() => {
    if (!movie?.id) return;
    const timer = window.setTimeout(() => warmMovieStream(movie.id), 1200);
    return () => window.clearTimeout(timer);
  }, [movie?.id]);

  if (!movie) return <div className="h-[68svh] min-h-[460px] w-full shimmer md:h-[80vh]" />;
  return (
    <section className="relative flex min-h-[500px] w-full items-end overflow-hidden bg-background sm:min-h-[540px] md:h-[85vh] md:min-h-[560px]">
      {src && (
        <img
          src={src}
          alt=""
          loading="eager"
          decoding="async"
          fetchPriority="high"
          referrerPolicy="no-referrer"
          onError={() => setSrcIdx((idx) => idx + 1)}
          className="absolute inset-0 size-full object-cover"
          width={1920}
          height={1088}
        />
      )}
      <div className="absolute inset-0 bg-hero-x" />
      <div className="absolute inset-0 bg-hero-y" />
      <div className="relative mx-auto flex w-full max-w-[1600px] flex-col justify-end px-4 pb-12 pt-24 sm:pb-20 sm:pt-28 md:px-8 md:pb-28">
        <div className="max-w-xl animate-fade-up space-y-3 sm:space-y-4">
          <span className="inline-block rounded bg-primary/90 px-2 py-0.5 text-xs font-bold uppercase tracking-widest text-primary-foreground">
            Featured
          </span>
          <h1 className="break-words text-4xl leading-none sm:text-6xl md:text-7xl lg:text-8xl">{movie.title}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground sm:text-sm">
            <span className="flex items-center gap-1 font-semibold text-foreground">
              <Star className="size-3.5 fill-gold text-gold sm:size-4" /> {movie.rating.toFixed(1)}
            </span>
            <span>{movie.release_year}</span>
            <span className="rounded border border-border px-1.5">{movie.age_rating}</span>
            {movie.duration_minutes > 0 && <span>{formatDuration(movie.duration_minutes)}</span>}
            {movie.genres.length > 0 && <span className="line-clamp-1">{movie.genres.map((g) => g.name).join(" · ")}</span>}
          </div>
          <p className="line-clamp-3 text-sm text-foreground/85 sm:line-clamp-4 sm:text-base md:text-lg">{movie.description}</p>
          <div className="flex flex-col gap-2.5 pt-2 sm:flex-row sm:flex-wrap sm:gap-3">
            <Button asChild variant="hero" size="xl" className="w-full sm:w-auto">
              <Link
                to="/watch/$slug"
                params={{ slug: movie.slug }}
                onPointerEnter={() => warmMovieStream(movie.id)}
                onFocus={() => warmMovieStream(movie.id)}
                onTouchStart={() => warmMovieStream(movie.id)}
              >
                <Play className="fill-current" /> Watch Now
              </Link>
            </Button>
            <Button asChild variant="glass" size="xl" className="w-full sm:w-auto">
              <Link to="/movie/$slug" params={{ slug: movie.slug }}>
                <Info /> More info
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
});
