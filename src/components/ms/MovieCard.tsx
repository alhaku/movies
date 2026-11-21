import { memo, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Play, Star } from "lucide-react";
import type { Movie } from "@/lib/catalog";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

export const MovieCard = memo(function MovieCard({
  movie,
  className,
  priority = false,
}: {
  movie: Movie;
  className?: string;
  priority?: boolean;
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [imgLoaded, setImgLoaded] = useState(false);

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, [movie.poster_url]);

  return (
    <Link
      to="/movie/$slug"
      params={{ slug: movie.slug }}
      className={cn(
        "group relative block aspect-[2/3] overflow-hidden rounded-xl bg-muted shadow-card outline-none ring-primary transition-transform duration-300 sm:hover:z-10 sm:hover:scale-[1.04] focus-visible:ring-2",
        className,
      )}
    >
      {!imgLoaded && <div aria-hidden className="absolute inset-0 shimmer" />}
      <img
        ref={imgRef}
        src={movie.poster_url}
        alt={movie.title}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={priority ? "high" : "auto"}
        width={400}
        height={600}
        onLoad={() => setImgLoaded(true)}
        onError={() => setImgLoaded(true)}
        className={cn(
          "size-full object-cover transition-[opacity,transform] duration-300 sm:group-hover:scale-105",
          imgLoaded ? "opacity-100" : "opacity-0",
        )}
      />
      <div className="absolute inset-0 bg-card-fade" />
      <div className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-[11px] font-semibold sm:left-2 sm:top-2 sm:text-xs">
        <Star className="size-3 fill-gold text-gold" /> {movie.rating.toFixed(1)}
      </div>
      {movie.vj_name && (
        <div className="absolute right-1.5 top-1.5 max-w-[55%] truncate rounded-md bg-primary/90 px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground shadow sm:right-2 sm:top-2 sm:text-[11px]">
          VJ {movie.vj_name}
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 p-2.5 sm:p-3">
        <h3 className="line-clamp-2 font-display text-lg leading-tight sm:text-xl">{movie.title}</h3>
        <p className="truncate text-[11px] text-muted-foreground sm:text-xs">
          {movie.release_year}
          {movie.country ? ` · ${movie.country}` : ""}
        </p>
        <div className="hidden grid-rows-[0fr] transition-all duration-300 group-hover:grid-rows-[1fr] group-focus-visible:grid-rows-[1fr] sm:grid">
          <div className="overflow-hidden">
            <p className="mt-2 line-clamp-2 text-xs text-foreground/80">{movie.description}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {movie.genres.map((g) => g.name).join(" · ")} · {formatDuration(movie.duration_minutes)}
            </p>
            <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground">
              <Play className="size-3 fill-current" /> Watch Now
            </span>
          </div>
        </div>
      </div>
    </Link>
  );
});

export function MovieCardSkeleton() {
  return <div className="aspect-[2/3] w-full rounded-xl shimmer" />;
}
