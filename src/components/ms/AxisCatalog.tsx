import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Info,
  Play,
  Star,
  Tv,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { markPlayClickStart, warmAxisStream } from "@/lib/stream-warm";
import type { AxisSubject } from "@/lib/yocinema-axis.functions";
import { cn } from "@/lib/utils";

export function formatAxisDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function extractAxisYear(releaseDate?: string): string {
  if (!releaseDate) return "";
  const m = /^(\d{4})/.exec(releaseDate.trim());
  return m?.[1] ?? "";
}

export const AxisHeroCarousel = memo(function AxisHeroCarousel({
  banners,
  autoRotateMs = 9000,
}: {
  banners: AxisSubject[];
  autoRotateMs?: number;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const items = banners.slice(0, 8);

  useEffect(() => {
    if (items.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setIndex((i) => (i + 1) % items.length);
    }, autoRotateMs);
    return () => window.clearInterval(timer);
  }, [items.length, autoRotateMs, paused]);

  const active = items.length > 0 ? items[index % items.length]! : null;

  if (!active) return null;
  const year = extractAxisYear(active.releaseDate);
  const genres = active.genre
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean)
    .slice(0, 3);
  const bgUrl = active.bannerImage || active.cover;

  const warmHeroWatch = () => {
    if (!active.detailPath) return;
    warmAxisStream({
      detailPath: active.detailPath,
      type: active.type === "tv" ? "tv" : "movie",
      ...(active.type === "tv" ? { season: 1, episode: 1 } : {}),
    });
  };

  return (
    <section
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative min-h-[62vh] w-full overflow-hidden bg-background sm:min-h-[70vh] lg:min-h-[76vh]"
    >
      {bgUrl && (
        <img
          key={active.subjectId || active.detailPath}
          src={bgUrl}
          alt=""
          loading="eager"
          fetchPriority="high"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full object-cover object-center opacity-55"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-background via-background/75 to-background/20" />
      <div className="absolute inset-0 bg-gradient-to-t from-background via-background/35 to-background/60" />

      <div className="relative mx-auto flex min-h-[62vh] max-w-[1600px] flex-col justify-end px-4 pb-12 pt-24 sm:min-h-[70vh] md:px-8 lg:min-h-[76vh] lg:pb-16">
        <div className="max-w-2xl space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded bg-primary/20 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary">
              {active.type === "tv" ? "TV Series" : "Original Audio"}
            </span>
            {active.imdbRating && Number(active.imdbRating) > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                <Star className="size-3.5 fill-gold text-gold" />
                {Number(active.imdbRating).toFixed(1)}
              </span>
            )}
            {year && <span>{year}</span>}
            {active.country && <span>· {active.country}</span>}
            {active.duration > 0 && <span>· {formatAxisDuration(active.duration)}</span>}
          </div>

          <h1 className="font-display text-4xl leading-[0.95] tracking-wide text-foreground sm:text-5xl md:text-6xl">
            {active.title}
          </h1>

          {genres.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {genres.map((g) => (
                <span
                  key={g}
                  className="rounded border border-border/80 bg-surface/80 px-2.5 py-0.5 text-xs text-muted-foreground"
                >
                  {g}
                </span>
              ))}
            </div>
          )}

          {active.description && (
            <p className="line-clamp-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              {active.description}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button asChild variant="hero" size="lg">
              <Link
                to="/watch/title/$detailPath"
                params={{ detailPath: active.detailPath }}
                search={{
                  type: active.type === "tv" ? "tv" : "movie",
                  ...(active.type === "tv" ? { season: 1, episode: 1 } : {}),
                }}
                onMouseEnter={warmHeroWatch}
                onFocus={warmHeroWatch}
                onClick={() => markPlayClickStart()}
              >
                <Play className="size-4 fill-current" /> Watch Now
              </Link>
            </Button>
            <Button asChild variant="glass" size="lg">
              <Link to="/title/$detailPath" params={{ detailPath: active.detailPath }}>
                <Info className="size-4" /> More Info
              </Link>
            </Button>
          </div>
        </div>

        {items.length > 1 && (
          <div className="mt-6 flex items-center gap-2">
            {items.map((item, idx) => (
              <button
                key={item.subjectId || item.detailPath}
                type="button"
                aria-label={`Show ${item.title}`}
                onClick={() => setIndex(idx)}
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  idx === index % items.length
                    ? "w-8 bg-primary"
                    : "w-2 bg-white/30 hover:bg-white/60",
                )}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
});

export const AxisSubjectCard = memo(function AxisSubjectCard({
  item,
  className,
  priority = false,
}: {
  item: AxisSubject;
  className?: string;
  priority?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const year = extractAxisYear(item.releaseDate);
  const ratingNum = Number(item.imdbRating);

  return (
    <Link
      to="/title/$detailPath"
      params={{ detailPath: item.detailPath }}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-lg bg-surface/60 transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        className,
      )}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-muted">
        {item.cover && !imgFailed ? (
          <img
            src={item.cover}
            alt={item.title}
            width={300}
            height={450}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : "auto"}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 bg-surface px-3 text-center text-muted-foreground">
            {item.type === "tv" ? <Tv className="size-8 opacity-40" /> : <Film className="size-8 opacity-40" />}
            <span className="line-clamp-2 text-xs font-medium">{item.title}</span>
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25 opacity-80 transition-opacity group-hover:opacity-100" />

        <div className="absolute left-2 top-2 flex items-center gap-1">
          <span className="rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            {item.type === "tv" ? "TV" : "Movie"}
          </span>
        </div>

        {Number.isFinite(ratingNum) && ratingNum > 0 && (
          <div className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold text-white">
            <Star className="size-3 fill-gold text-gold" />
            {ratingNum.toFixed(1)}
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <span className="flex size-11 items-center justify-center rounded-full bg-primary/95 text-primary-foreground shadow-glow">
            <Play className="ml-0.5 size-5 fill-current" />
          </span>
        </div>
      </div>

      <div className="mt-2 space-y-0.5 px-0.5">
        <p className="truncate text-sm font-medium text-foreground group-hover:text-primary">
          {item.title}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {[year, item.country, item.genre.split(",")[0]?.trim()].filter(Boolean).join(" · ")}
        </p>
      </div>
    </Link>
  );
});

export const AxisSubjectRail = memo(function AxisSubjectRail({
  title,
  items,
  action,
  loading = false,
  priority = false,
}: {
  title: string;
  items: AxisSubject[];
  action?: ReactNode;
  loading?: boolean;
  priority?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);

  if (!loading && items.length === 0) return null;

  const scroll = (dir: -1 | 1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.75), behavior: "smooth" });
  };

  return (
    <section className={cn("mx-auto max-w-[1600px] px-4 md:px-8", !priority && "cv-row")}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-xl tracking-wide text-foreground sm:text-2xl">{title}</h2>
        <div className="flex items-center gap-2">
          {action}
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              aria-label={`Scroll ${title} left`}
              onClick={() => scroll(-1)}
              className="flex size-8 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              aria-label={`Scroll ${title} right`}
              onClick={() => scroll(1)}
              className="flex size-8 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scroller}
        className="flex gap-3 overflow-x-auto pb-2 scrollbar-none sm:gap-4"
      >
        {loading
          ? Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className="w-36 shrink-0 space-y-2 sm:w-44 md:w-48"
              >
                <div className="aspect-[2/3] w-full rounded-lg shimmer" />
                <div className="h-3.5 w-3/4 rounded shimmer" />
              </div>
            ))
          : items.map((item, idx) => (
              <AxisSubjectCard
                key={item.subjectId || item.detailPath}
                item={item}
                priority={priority && idx < 5}
                className="w-36 shrink-0 sm:w-44 md:w-48"
              />
            ))}
      </div>
    </section>
  );
});

export const AxisSubjectGrid = memo(function AxisSubjectGrid({
  items,
  loading = false,
  emptyMessage = "No titles found matching your filters.",
}: {
  items: AxisSubject[];
  loading?: boolean;
  emptyMessage?: string;
}) {
  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <div className="aspect-[2/3] w-full rounded-lg shimmer" />
            <div className="h-3.5 w-3/4 rounded shimmer" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface/60 px-6 py-16 text-center">
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {items.map((item, idx) => (
        <AxisSubjectCard
          key={item.subjectId || item.detailPath}
          item={item}
          priority={idx < 6}
        />
      ))}
    </div>
  );
});
