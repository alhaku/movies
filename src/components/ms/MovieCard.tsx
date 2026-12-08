import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Film, Play, Star } from "lucide-react";
import { rememberMoviePreview, type Movie } from "@/lib/catalog";
import {
  buildImageCandidateUrls,
  buildPosterFallbackUrl,
  buildResponsiveImageProps,
  markCloudflareImageResizingFailed,
} from "@/lib/cdn";
import { formatDuration } from "@/lib/format";
import { warmMovieStream } from "@/lib/stream-warm";
import { useViewportPrefetch } from "@/hooks/use-viewport-prefetch";
import { cn } from "@/lib/utils";

function appendRetryParam(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}_r=${attempt}`;
}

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
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleWarm = useCallback(() => {
    if (!movie.yocinema_id && !movie.id) return;
    if (warmTimerRef.current) clearTimeout(warmTimerRef.current);
    warmTimerRef.current = setTimeout(() => {
      warmTimerRef.current = null;
      warmMovieStream(movie.id);
    }, 180);
  }, [movie.id, movie.yocinema_id]);

  const cancelWarm = useCallback(() => {
    if (warmTimerRef.current) {
      clearTimeout(warmTimerRef.current);
      warmTimerRef.current = null;
    }
  }, []);

  const candidates = useMemo(() => {
    const coverProxy = movie.yocinema_id
      ? `/api/yocinema/image?path=${encodeURIComponent(`/api/v1/movies/${movie.yocinema_id}/cover`)}`
      : null;
    const posterFallback = buildPosterFallbackUrl({
      id: movie.id,
      title: movie.title,
      year: movie.release_year,
      kind: "movie",
    });
    return buildImageCandidateUrls([movie.poster_url, coverProxy, movie.backdrop_url, posterFallback]);
  }, [movie.id, movie.title, movie.release_year, movie.poster_url, movie.yocinema_id, movie.backdrop_url]);

  const [sourceIndex, setSourceIndex] = useState(0);
  const [retryCount, setRetryCount] = useState(0);
  const [cfBypassed, setCfBypassed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [allFailed, setAllFailed] = useState(candidates.length === 0);

  useEffect(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setSourceIndex(0);
    setRetryCount(0);
    setCfBypassed(false);
    setImgLoaded(false);
    setAllFailed(candidates.length === 0);
  }, [movie.id, movie.poster_url, candidates.length]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (warmTimerRef.current) clearTimeout(warmTimerRef.current);
    };
  }, []);

  const baseCandidate = !allFailed && candidates[sourceIndex] ? candidates[sourceIndex]! : null;
  const rawCurrentSrc = baseCandidate
    ? baseCandidate.startsWith("/api/yocinema/image")
      ? appendRetryParam(baseCandidate, retryCount)
      : baseCandidate
    : null;

  const responsiveImg = useMemo(
    () =>
      rawCurrentSrc
        ? buildResponsiveImageProps(rawCurrentSrc, "cover", {
            enabled: cfBypassed ? false : undefined,
          })
        : null,
    [rawCurrentSrc, cfBypassed],
  );

  const handleError = useCallback(() => {
    // If a Cloudflare /cdn-cgi/image transform failed, immediately fall back to the direct URL
    if (responsiveImg?.src.startsWith("/cdn-cgi/image/") && !cfBypassed) {
      markCloudflareImageResizingFailed();
      setCfBypassed(true);
      return;
    }

    const currentUrl = candidates[sourceIndex];
    const isRetryableUrl =
      Boolean(currentUrl) &&
      !currentUrl!.startsWith("/api/poster") &&
      (currentUrl!.startsWith("/api/yocinema/image") || /^https:\/\//i.test(currentUrl!));

    // Retry transient proxy or external CDN burst failures once with jittered backoff before falling back
    if (isRetryableUrl && retryCount < 1) {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      const delayMs = currentUrl!.startsWith("/api/yocinema/image")
        ? 1100
        : 450 + Math.floor(Math.random() * 450);
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        setRetryCount((r) => r + 1);
      }, delayMs);
      return;
    }

    if (sourceIndex + 1 < candidates.length) {
      setSourceIndex((idx) => idx + 1);
      setRetryCount(0);
      return;
    }

    setAllFailed(true);
    setImgLoaded(true);
  }, [candidates, sourceIndex, retryCount, responsiveImg?.src, cfBypassed]);

  const currentSrc = responsiveImg?.src || null;

  const { ref: cardRef, isInView } = useViewportPrefetch<HTMLAnchorElement>({
    priority,
    kind: "movie",
    slug: movie.slug,
    coverUrl: currentSrc,
  });

  useEffect(() => {
    if (!isInView) return;
    const img = imgRef.current;
    if (!img || allFailed) return;
    if (img.complete) {
      if (img.naturalWidth > 0) {
        setImgLoaded(true);
      } else {
        handleError();
      }
    }
  }, [isInView, sourceIndex, retryCount, allFailed, handleError]);

  return (
    <Link
      ref={cardRef}
      to="/movie/$slug"
      params={{ slug: movie.slug }}
      onPointerEnter={() => {
        rememberMoviePreview(movie);
        scheduleWarm();
      }}
      onPointerLeave={cancelWarm}
      onPointerDown={() => {
        rememberMoviePreview(movie);
        cancelWarm();
        warmMovieStream(movie.id);
      }}
      onFocus={() => {
        rememberMoviePreview(movie);
        scheduleWarm();
      }}
      onBlur={cancelWarm}
      className={cn(
        "group relative block aspect-[2/3] overflow-hidden rounded-xl bg-muted shadow-md outline-none ring-primary transition-transform duration-200 active:scale-[0.98] sm:hover:z-10 sm:hover:scale-[1.04] focus-visible:ring-2",
        className,
      )}
    >
      {isInView && !imgLoaded && !allFailed && <div aria-hidden className="absolute inset-0 shimmer" />}
      {isInView && currentSrc ? (
        <img
          key={`${sourceIndex}-${retryCount}`}
          ref={imgRef}
          src={currentSrc}
          srcSet={responsiveImg?.srcSet}
          sizes={responsiveImg?.sizes}
          alt={movie.title}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : "auto"}
          referrerPolicy="no-referrer"
          width={400}
          height={600}
          onLoad={() => setImgLoaded(true)}
          onError={handleError}
          className="relative size-full object-cover transition-transform duration-300 sm:group-hover:scale-105"
        />
      ) : allFailed || !currentSrc ? (
        <div
          aria-hidden
          className="flex size-full flex-col items-center justify-center bg-gradient-to-b from-surface to-background text-muted-foreground/50"
        >
          <Film className="size-10" />
        </div>
      ) : (
        <div aria-hidden className="size-full bg-muted/60" />
      )}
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
        <div className="hidden grid-rows-[0fr] transition-[grid-template-rows] duration-300 group-hover:grid-rows-[1fr] group-focus-visible:grid-rows-[1fr] sm:grid">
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
