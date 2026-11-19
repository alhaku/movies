import { Link } from "@tanstack/react-router";
import { Info, Play, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Movie } from "@/lib/catalog";
import { formatDuration } from "@/lib/format";

export function Hero({ movie }: { movie: Movie | undefined }) {
  if (!movie) return <div className="h-[80vh] w-full shimmer" />;
  return (
    <section className="relative h-[85vh] min-h-[560px] w-full overflow-hidden">
      <img src={movie.backdrop_url} alt="" className="absolute inset-0 size-full object-cover" width={1920} height={1088} />
      <div className="absolute inset-0 bg-hero-x" />
      <div className="absolute inset-0 bg-hero-y" />
      <div className="relative mx-auto flex h-full max-w-[1600px] flex-col justify-end px-4 pb-20 md:px-8 md:pb-28">
        <div className="max-w-xl animate-fade-up space-y-4">
          <span className="inline-block rounded bg-primary/90 px-2 py-0.5 text-xs font-bold uppercase tracking-widest text-primary-foreground">
            Featured
          </span>
          <h1 className="text-6xl leading-none md:text-8xl">{movie.title}</h1>
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="flex items-center gap-1 font-semibold text-foreground">
              <Star className="size-4 fill-gold text-gold" /> {movie.rating.toFixed(1)}
            </span>
            <span>{movie.release_year}</span>
            <span className="rounded border border-border px-1.5">{movie.age_rating}</span>
            <span>{formatDuration(movie.duration_minutes)}</span>
            <span>{movie.genres.map((g) => g.name).join(" · ")}</span>
          </div>
          <p className="text-base text-foreground/85 md:text-lg">{movie.description}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild variant="hero" size="xl">
              <Link to="/watch/$slug" params={{ slug: movie.slug }}>
                <Play className="fill-current" /> Watch Now
              </Link>
            </Button>
            <Button asChild variant="glass" size="xl">
              <Link to="/movie/$slug" params={{ slug: movie.slug }}>
                <Info /> More info
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
