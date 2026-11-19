import { Link } from "@tanstack/react-router";
import { Play, Star } from "lucide-react";
import type { Movie } from "@/lib/catalog";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

export function MovieCard({ movie, className }: { movie: Movie; className?: string }) {
  return (
    <Link
      to="/movie/$slug"
      params={{ slug: movie.slug }}
      className={cn(
        "group relative block aspect-[2/3] overflow-hidden rounded-xl bg-muted shadow-card outline-none ring-primary transition-all duration-300 hover:z-10 hover:scale-[1.04] focus-visible:ring-2",
        className,
      )}
    >
      <img
        src={movie.poster_url}
        alt={movie.title}
        loading="lazy"
        width={768}
        height={1152}
        className="size-full object-cover transition-transform duration-500 group-hover:scale-110"
      />
      <div className="absolute inset-0 bg-card-fade" />
      <div className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-background/70 px-1.5 py-0.5 text-xs font-semibold backdrop-blur">
        <Star className="size-3 fill-gold text-gold" /> {movie.rating.toFixed(1)}
      </div>
      {movie.vj_name && (
        <div className="absolute right-2 top-2 rounded-md bg-primary/90 px-1.5 py-0.5 text-[11px] font-bold text-primary-foreground shadow">
          VJ {movie.vj_name}
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 p-3">
        <h3 className="font-display text-xl leading-tight">{movie.title}</h3>
        <p className="text-xs text-muted-foreground">
          {movie.release_year}
          {movie.country ? ` · ${movie.country}` : ""}
        </p>
        <div className="grid grid-rows-[0fr] transition-all duration-300 group-hover:grid-rows-[1fr] group-focus-visible:grid-rows-[1fr]">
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
}

export function MovieCardSkeleton() {
  return <div className="aspect-[2/3] w-full rounded-xl shimmer" />;
}
