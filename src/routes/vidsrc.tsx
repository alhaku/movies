import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  ListVideo,
  Loader2,
  Play,
  PlayCircle,
  Search,
  Settings,
  Star,
  Tv,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/ms/PageHeader";
import { TheaterPlayer } from "@/components/ms/TheaterPlayer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import {
  getVidSrcCatalogFn,
  type VidSrcCatalogItem,
  type VidSrcCatalogTab,
} from "@/lib/vidsrc.functions";
import type { MediaType } from "@/lib/vidsrc-player";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/vidsrc")({
  head: () => ({
    meta: [
      { title: "VidSrc Movies & TV — MovieStream" },
      {
        name: "description",
        content:
          "Browse and stream movies, TV shows, and latest episodes with VidSrc playback on MovieStream.",
      },
      { property: "og:title", content: "VidSrc Movies & TV — MovieStream" },
      {
        property: "og:description",
        content: "Stream movies, TV series, and latest episodes on MovieStream via VidSrc.",
      },
    ],
  }),
  component: VidSrcBrowsePage,
});

type ActiveTheaterItem = {
  key: string;
  mediaType: MediaType;
  imdbId?: string | null;
  tmdbId?: number | null;
  id?: string | null;
  title: string;
  year?: number | null;
  quality?: string | null;
  season?: number;
  episode?: number;
  seasonsCount?: number | null;
};

const POSTER_PALETTES = [
  "from-red-950/90 via-zinc-950 to-black",
  "from-amber-950/85 via-zinc-950 to-black",
  "from-sky-950/85 via-zinc-950 to-black",
  "from-emerald-950/85 via-zinc-950 to-black",
  "from-rose-950/85 via-zinc-950 to-black",
  "from-indigo-950/85 via-zinc-950 to-black",
] as const;

function hashPaletteIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % POSTER_PALETTES.length;
}

function VidSrcTitleCard({
  item,
  isPlaying,
  onPlay,
}: {
  item: VidSrcCatalogItem;
  isPlaying: boolean;
  onPlay: (item: VidSrcCatalogItem) => void;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const showImage = Boolean(item.posterUrl && !imgBroken);
  const palette = POSTER_PALETTES[hashPaletteIndex(item.id)];
  const episodeTag =
    item.itemKind === "episode" && item.season && item.episode
      ? `S${item.season} E${item.episode}`
      : null;
  const displayId = item.imdbId ?? (item.tmdbId ? `#${item.tmdbId}` : "");

  return (
    <button
      type="button"
      onClick={() => onPlay(item)}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl border bg-surface text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/70 hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        isPlaying ? "border-primary ring-2 ring-primary/50" : "border-border/80",
      )}
    >
      {/* 2:3 Cinema Poster Area */}
      <div className={cn("relative aspect-[2/3] w-full overflow-hidden bg-gradient-to-br", palette)}>
        {showImage ? (
          <img
            src={item.posterUrl ?? ""}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgBroken(true)}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="relative flex size-full flex-col justify-between p-3.5">
            <div className="pointer-events-none absolute -right-10 -top-10 size-36 rounded-full bg-primary/15 blur-2xl" />
            <div className="pointer-events-none absolute -bottom-10 -left-10 size-36 rounded-full bg-white/5 blur-2xl" />
            <div className="relative flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1 rounded bg-black/60 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white/90 uppercase backdrop-blur-sm">
                {item.mediaType === "tv" ? (
                  <Tv className="size-3 text-primary" />
                ) : (
                  <Film className="size-3 text-primary" />
                )}
                {episodeTag ?? (item.mediaType === "tv" ? "TV" : "Movie")}
              </span>
              {item.rating ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400">
                  <Star className="size-3 fill-amber-400" />
                  {item.rating.toFixed(1)}
                </span>
              ) : item.quality ? (
                <span className="rounded bg-primary/80 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase">
                  {item.quality}
                </span>
              ) : null}
            </div>

            <div className="relative my-auto py-3">
              <p className="line-clamp-3 font-display text-2xl leading-[1.05] tracking-wide text-white drop-shadow sm:text-[26px]">
                {item.title}
              </p>
              {item.genres.length > 0 && (
                <p className="mt-2 truncate text-[11px] font-medium text-white/65">
                  {item.genres.slice(0, 2).join(" · ")}
                </p>
              )}
            </div>

            <div className="relative flex items-center justify-between text-[11px] text-white/60">
              <span>{item.releaseYear ?? "VidSrc"}</span>
              {displayId && <span className="font-mono text-[10px] text-white/45">{displayId}</span>}
            </div>
          </div>
        )}

        {/* Badges overlay when real poster image is shown */}
        {showImage && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-1.5 bg-gradient-to-b from-black/75 to-transparent p-2.5">
              <span className="inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase backdrop-blur-sm">
                {episodeTag ?? (item.mediaType === "tv" ? "TV" : "Movie")}
              </span>
              {item.rating ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400 backdrop-blur-sm">
                  <Star className="size-3 fill-amber-400" />
                  {item.rating.toFixed(1)}
                </span>
              ) : item.quality ? (
                <span className="rounded bg-primary/85 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase backdrop-blur-sm">
                  {item.quality}
                </span>
              ) : null}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/90 to-transparent" />
          </>
        )}

        {/* Now Playing badge or Hover Play CTA */}
        <div
          className={cn(
            "absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity duration-200",
            isPlaying
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
          )}
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-glow">
            <Play className="size-3.5 fill-current" />
            {isPlaying ? "Now Playing" : "Play Now"}
          </span>
        </div>
      </div>

      {/* Card Footer Metadata */}
      <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
        <div>
          <h3 className="line-clamp-1 text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
            {item.title}
          </h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>{item.releaseYear ?? "—"}</span>
            <span>·</span>
            <span>
              {episodeTag
                ? episodeTag
                : item.mediaType === "tv"
                  ? item.seasonsCount
                    ? `${item.seasonsCount} Season${item.seasonsCount > 1 ? "s" : ""}`
                    : "TV Series"
                  : item.quality || "Movie"}
            </span>
          </p>
        </div>
        {item.overview && (
          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground/85">
            {item.overview}
          </p>
        )}
      </div>
    </button>
  );
}

function VidSrcBrowsePage() {
  const { isAdmin } = useAuth();
  const fetchCatalog = useServerFn(getVidSrcCatalogFn);
  const playerAnchorRef = useRef<HTMLDivElement | null>(null);

  const [tab, setTab] = useState<VidSrcCatalogTab>("all");
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(48);
  const [activeItem, setActiveItem] = useState<ActiveTheaterItem | null>(null);

  useEffect(() => {
    setVisibleCount(48);
    setPage(1);
  }, [tab, debouncedQuery]);

  useEffect(() => {
    setVisibleCount(48);
  }, [page]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const catalogQuery = useQuery({
    queryKey: ["vidsrc-catalog", tab, debouncedQuery, page],
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: () => fetchCatalog({ data: { tab, query: debouncedQuery, page } }),
  });

  const config = catalogQuery.data?.config;
  const items = useMemo(() => catalogQuery.data?.items ?? [], [catalogQuery.data?.items]);
  const hasMorePages = Boolean(catalogQuery.data?.hasMorePages);

  const directMediaId = useMemo(() => {
    const trimmed = searchInput.trim();
    if (/^tt\d{5,12}$/i.test(trimmed)) {
      return { kind: "imdb" as const, value: trimmed.toLowerCase() };
    }
    if (/^\d{2,12}$/.test(trimmed)) {
      return { kind: "tmdb" as const, value: Number(trimmed) };
    }
    return null;
  }, [searchInput]);

  const scrollToPlayer = () => {
    window.requestAnimationFrame(() => {
      playerAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  function openItem(item: VidSrcCatalogItem) {
    setActiveItem({
      key: item.id,
      mediaType: item.mediaType,
      imdbId: item.imdbId,
      tmdbId: item.tmdbId,
      id: item.imdbId ?? (item.tmdbId ? String(item.tmdbId) : null),
      title: item.title,
      year: item.releaseYear,
      quality: item.quality,
      season: item.mediaType === "tv" ? item.season ?? 1 : undefined,
      episode: item.mediaType === "tv" ? item.episode ?? 1 : undefined,
      seasonsCount: item.seasonsCount,
    });
    scrollToPlayer();
  }

  function openDirectId(mediaType: MediaType) {
    if (!directMediaId) return;
    setActiveItem({
      key: `direct-${mediaType}-${directMediaId.value}`,
      mediaType,
      imdbId: directMediaId.kind === "imdb" ? directMediaId.value : null,
      tmdbId: directMediaId.kind === "tmdb" ? directMediaId.value : null,
      id: String(directMediaId.value),
      title: `${mediaType === "tv" ? "TV Series" : "Movie"} ${directMediaId.value}`,
      season: mediaType === "tv" ? 1 : undefined,
      episode: mediaType === "tv" ? 1 : undefined,
    });
    scrollToPlayer();
  }

  return (
    <div className="pb-16">
      <PageHeader
        title="VidSrc"
        subtitle="Browse and stream movies, TV series, and latest episodes inline with VidSrc playback."
      />

      <div className="mx-auto max-w-[1600px] px-4 md:px-8">
        {/* Provider Disabled State */}
        {config && !config.enabled ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-border bg-surface p-8 text-center">
            <PlayCircle className="mx-auto mb-3 size-10 text-muted-foreground" />
            <h2 className="font-display text-2xl text-foreground">VidSrc Is Currently Paused</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The VidSrc playback provider is turned off right now. You can continue watching on
              MovieStream&apos;s main Movies, Series, or RiveStream libraries.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button asChild variant="hero">
                <Link to="/movies">Browse Movies</Link>
              </Button>
              {isAdmin && (
                <Button asChild variant="outline">
                  <Link to="/admin/vidsrc">
                    <Settings className="mr-1.5 size-4" />
                    Enable in Admin
                  </Link>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Inline TheaterPlayer rendered directly above the media library */}
            <div ref={playerAnchorRef} className="scroll-mt-20">
              {activeItem && (
                <TheaterPlayer
                  mediaType={activeItem.mediaType}
                  imdbId={activeItem.imdbId}
                  tmdbId={activeItem.tmdbId}
                  id={activeItem.id}
                  title={activeItem.title}
                  year={activeItem.year}
                  quality={activeItem.quality}
                  initialSeason={activeItem.season ?? 1}
                  initialEpisode={activeItem.episode ?? 1}
                  initialSeasonsCount={activeItem.seasonsCount}
                  defaultDomain={config?.allowedOrigin}
                  onClose={() => setActiveItem(null)}
                />
              )}
            </div>

            {/* Top Controls Row: Content Type Filter + Search + Direct ID Play + Admin */}
            <div className="mb-6 flex flex-col gap-3 rounded-xl border border-border/80 bg-surface/70 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Content Type Tabs */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all" as const, label: "All Titles", icon: Clapperboard },
                      ...(config?.movieEnabled !== false
                        ? [{ id: "movie" as const, label: "Movies", icon: Film }]
                        : []),
                      ...(config?.tvEnabled !== false
                        ? [
                            { id: "tv" as const, label: "TV Shows", icon: Tv },
                            { id: "episode" as const, label: "Latest Episodes", icon: ListVideo },
                          ]
                        : []),
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background/60 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="size-3.5" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                {/* Page switcher when browsing feed */}
                {!debouncedQuery && (page > 1 || hasMorePages) && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={page <= 1 || catalogQuery.isFetching}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="h-8 px-2.5"
                    >
                      <ChevronLeft className="size-3.5" />
                      Prev
                    </Button>
                    <span className="px-2 font-medium text-muted-foreground">Page {page}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!hasMorePages || catalogQuery.isFetching}
                      onClick={() => setPage((p) => p + 1)}
                      className="h-8 px-2.5"
                    >
                      Next
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>

              {/* Search Row */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search VidSrc titles, IMDb ID (tt1300854), or TMDB ID…"
                    className="pl-9 pr-9"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput("")}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </div>

                {directMediaId && (
                  <div className="flex items-center gap-1.5">
                    {config?.movieEnabled !== false && (
                      <Button
                        type="button"
                        variant="hero"
                        size="sm"
                        onClick={() => openDirectId("movie")}
                      >
                        <Play className="mr-1 size-3.5 fill-current" />
                        Play Movie
                      </Button>
                    )}
                    {config?.tvEnabled !== false && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openDirectId("tv")}
                      >
                        <Tv className="mr-1 size-3.5" />
                        Play TV
                      </Button>
                    )}
                  </div>
                )}

                {isAdmin && (
                  <div className="flex items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                      <Link to="/admin/vidsrc">
                        <Settings className="mr-1.5 size-3.5" />
                        VidSrc Settings
                      </Link>
                    </Button>
                  </div>
                )}
              </div>
            </div>

            {/* Results summary line */}
            <div className="mb-4 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {catalogQuery.isLoading && items.length === 0
                  ? "Loading VidSrc titles…"
                  : `${items.length} title${items.length === 1 ? "" : "s"} available on VidSrc${!debouncedQuery ? ` · Page ${page}` : ""}`}
              </span>
              {catalogQuery.isFetching && items.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-primary">
                  <Loader2 className="size-3 animate-spin" /> Updating…
                </span>
              )}
            </div>

            {/* Catalog Grid */}
            {catalogQuery.isLoading && items.length === 0 ? (
              <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
                <Loader2 className="size-8 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">Loading VidSrc library…</p>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface/60 px-6 py-16 text-center">
                <Clapperboard className="mb-3 size-10 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">
                  {searchInput
                    ? "No VidSrc titles match your search on this page."
                    : "No VidSrc movies or TV shows are available right now."}
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {searchInput
                    ? "Try a different title, clear the search filter, or enter an IMDb ID (e.g. tt1300854) or TMDB ID to play directly."
                    : "Try refreshing or check your VidSrc provider settings."}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  {searchInput && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSearchInput("")}
                    >
                      Clear Search
                    </Button>
                  )}
                  {isAdmin && (
                    <Button asChild variant="hero" size="sm">
                      <Link to="/admin/vidsrc">
                        <Settings className="mr-1.5 size-3.5" />
                        Open VidSrc Admin
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {items.slice(0, visibleCount).map((item) => (
                    <VidSrcTitleCard
                      key={item.id}
                      item={item}
                      isPlaying={activeItem?.key === item.id}
                      onPlay={openItem}
                    />
                  ))}
                </div>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  {items.length > visibleCount && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setVisibleCount((c) => c + 48)}
                    >
                      Show More ({items.length - visibleCount} remaining on page)
                    </Button>
                  )}
                  {!debouncedQuery && (page > 1 || hasMorePages) && (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={page <= 1 || catalogQuery.isFetching}
                        onClick={() => {
                          setPage((p) => Math.max(1, p - 1));
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        <ChevronLeft className="mr-1 size-4" />
                        Previous Page
                      </Button>
                      <span className="px-2 text-xs font-medium text-muted-foreground">
                        Page {page}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!hasMorePages || catalogQuery.isFetching}
                        onClick={() => {
                          setPage((p) => p + 1);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        Next Page
                        <ChevronRight className="ml-1 size-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
