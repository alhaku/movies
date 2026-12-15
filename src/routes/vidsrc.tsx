import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  Award,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  DownloadCloud,
  Film,
  Flame,
  Loader2,
  Play,
  PlayCircle,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  Tv,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ms/PageHeader";
import { POSTER_GRID_CLASS, UnifiedPosterCard } from "@/components/ms/PosterCardFrame";
import { TheaterPlayer } from "@/components/ms/TheaterPlayer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import {
  getGenresForMediaType,
  TMDB_CATEGORY_OPTIONS,
  type TmdbMediaCategory,
} from "@/lib/tmdb-categories";
import {
  getVidSrcCatalogFn,
  importAdminTmdbCatalogFn,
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
          "Browse Trending, Popular, Top Rated, and New Releases movies & TV shows with genre filters and instant VidSrc playback on MovieStream.",
      },
      { property: "og:title", content: "VidSrc Movies & TV — MovieStream" },
      {
        property: "og:description",
        content:
          "Stream Trending, Popular, Top Rated, and New Release movies & TV series on MovieStream via VidSrc.",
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

const CATEGORY_ICONS: Record<TmdbMediaCategory, typeof Flame> = {
  trending: Flame,
  popular: TrendingUp,
  top_rated: Award,
  new_releases: Sparkles,
};

function VidSrcTitleCard({
  item,
  isPlaying,
  priority = false,
  onPlay,
}: {
  item: VidSrcCatalogItem;
  isPlaying: boolean;
  priority?: boolean;
  onPlay: (item: VidSrcCatalogItem) => void;
}) {
  const episodeTag =
    item.itemKind === "episode" && item.season && item.episode
      ? `S${item.season} E${item.episode}`
      : null;

  const isTv = item.mediaType === "tv";
  const primaryMeta = episodeTag
    ? episodeTag
    : isTv
      ? item.seasonsCount
        ? `${item.seasonsCount} Season${item.seasonsCount > 1 ? "s" : ""}`
        : item.genres[0] ?? null
      : item.genres[0] ?? null;

  const secondaryMeta =
    item.genres.length > 0
      ? item.genres.slice(0, 3).join(" · ")
      : item.quality || (isTv ? "TV Series" : "Movie");

  return (
    <UnifiedPosterCard
      title={item.title}
      mediaType={isTv ? "tv" : "movie"}
      posterUrl={item.posterUrl}
      rating={item.rating}
      year={item.releaseYear}
      metaText={primaryMeta}
      topLeftOverride={episodeTag}
      topRightBadge={!isPlaying && item.quality ? item.quality : null}
      description={item.overview}
      secondaryMeta={secondaryMeta}
      ctaLabel={isTv ? "Watch Series" : "Watch Now"}
      isActive={isPlaying}
      priority={priority}
      onClick={() => onPlay(item)}
    />
  );
}

function VidSrcBrowsePage() {
  const { isAdmin } = useAuth();
  const fetchCatalog = useServerFn(getVidSrcCatalogFn);
  const runBulkImport = useServerFn(importAdminTmdbCatalogFn);
  const playerAnchorRef = useRef<HTMLDivElement | null>(null);

  const [tab, setTab] = useState<VidSrcCatalogTab>("all");
  const [category, setCategory] = useState<TmdbMediaCategory>("trending");
  const [selectedGenre, setSelectedGenre] = useState<string>("");
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(48);
  const [activeItem, setActiveItem] = useState<ActiveTheaterItem | null>(null);

  const genreOptions = useMemo(
    () => getGenresForMediaType(tab === "tv" ? "tv" : tab === "movie" ? "movie" : "all"),
    [tab],
  );

  // Clear selected genre if switching to TV/Movie and that genre slug doesn't exist in the new list
  useEffect(() => {
    if (!selectedGenre) return;
    if (!genreOptions.some((g) => g.slug === selectedGenre)) {
      setSelectedGenre("");
    }
  }, [genreOptions, selectedGenre]);

  useEffect(() => {
    setVisibleCount(48);
    setPage(1);
  }, [tab, category, selectedGenre, debouncedQuery]);

  useEffect(() => {
    setVisibleCount(48);
  }, [page]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const catalogQuery = useQuery({
    queryKey: ["vidsrc-catalog", tab, category, selectedGenre, debouncedQuery, page],
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: () =>
      fetchCatalog({
        data: {
          tab,
          category,
          genre: selectedGenre,
          query: debouncedQuery,
          page,
        },
      }),
  });

  const bulkImportMutation = useMutation({
    mutationFn: () =>
      runBulkImport({
        data: {
          includeMovies: true,
          includeTv: true,
          pagesPerCategory: 2,
          includePopularGenres: true,
        },
      }),
    onSuccess: (summary) => {
      toast.success(
        `Imported ${summary.moviesImported} new movies (${summary.moviesUpdated} updated) and ${summary.seriesImported} new TV shows (${summary.seriesUpdated} updated) into MovieStream.`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to import TMDB catalog.");
    },
  });

  const config = catalogQuery.data?.config;
  const items = useMemo(() => catalogQuery.data?.items ?? [], [catalogQuery.data?.items]);
  const hasMorePages = Boolean(catalogQuery.data?.hasMorePages);

  const activeCategoryLabel =
    TMDB_CATEGORY_OPTIONS.find((c) => c.id === category)?.label ?? "Trending";
  const activeGenreLabel =
    genreOptions.find((g) => g.slug === selectedGenre)?.name ?? "";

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
      window.scrollTo({ top: 0, behavior: "smooth" });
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

  if (activeItem && config?.enabled !== false) {
    return (
      <div
        data-testid="vidsrc-focused-watch"
        className="mx-auto w-full max-w-[1400px] px-3 pb-12 pt-22 sm:px-4 sm:pt-24 md:px-8 md:pt-28"
      >
        <div className="mb-3 flex items-center sm:mb-4">
          <button
            type="button"
            onClick={() => setActiveItem(null)}
            aria-label="Back to VidSrc catalog"
            data-testid="vidsrc-watch-back-btn"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface/90 px-3 text-sm font-medium text-foreground transition-colors hover:border-primary/60 hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:h-10 sm:px-3.5"
          >
            <ArrowLeft className="size-4" />
            <span>Back</span>
          </button>
        </div>

        <div ref={playerAnchorRef} className="w-full min-w-0">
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
            defaultUrlFormat={config?.urlFormat ?? "path"}
            downloadsEnabled={config?.downloadsEnabled !== false}
            onClose={() => setActiveItem(null)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="pb-16">
      <PageHeader
        title="VidSrc"
        subtitle="Explore Trending, Popular, Top Rated, and New Release movies & TV shows by genre with instant inline playback."
      />

      <div className="mx-auto w-full max-w-[1600px] px-3 sm:px-4 md:px-8">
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
            {/* Discovery Controls Panel: Media Type + Dynamic TMDB Categories + Genre Filter + Search */}
            <div className="mb-6 flex flex-col gap-3.5 rounded-xl border border-border/80 bg-surface/75 p-3.5 sm:p-4">
              {/* Row 1: Media Type Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Media type">
                  {(
                    [
                      { id: "all" as const, label: "All Titles", icon: Clapperboard },
                      ...(config?.movieEnabled !== false
                        ? [{ id: "movie" as const, label: "Movies", icon: Film }]
                        : []),
                      ...(config?.tvEnabled !== false
                        ? [{ id: "tv" as const, label: "TV Shows", icon: Tv }]
                        : []),
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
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
              </div>

              {/* Row 2: Dynamic TMDB Categories (Trending, Popular, Top Rated, New Releases) */}
              {tab !== "episode" && (
                <div
                  className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3"
                  aria-label="Media category"
                  data-testid="tmdb-category-bar"
                >
                  {TMDB_CATEGORY_OPTIONS.map((opt) => {
                    const Icon = CATEGORY_ICONS[opt.id];
                    const active = category === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCategory(opt.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                          active
                            ? "border-primary/80 bg-primary/15 text-primary"
                            : "border-border/80 bg-background/40 text-muted-foreground hover:border-border hover:text-foreground",
                        )}
                      >
                        <Icon className="size-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Row 3: Dynamic Genre Filter Bar */}
              {tab !== "episode" && (
                <div
                  className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]"
                  aria-label="Genre filters"
                  data-testid="tmdb-genre-bar"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedGenre("")}
                    className={cn(
                      "shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                      selectedGenre === ""
                        ? "border-foreground/50 bg-foreground text-background"
                        : "border-border/70 bg-background/40 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    All Genres
                  </button>
                  {genreOptions.map((genre) => {
                    const active = selectedGenre === genre.slug;
                    return (
                      <button
                        key={genre.slug}
                        type="button"
                        onClick={() => setSelectedGenre(active ? "" : genre.slug)}
                        className={cn(
                          "shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border/70 bg-background/40 text-muted-foreground hover:border-border hover:text-foreground",
                        )}
                      >
                        {genre.name}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Row 4: Search + Direct ID Play + Admin Bulk Import */}
              <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search any movie or TV show, IMDb ID (tt1300854), or TMDB ID…"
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
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="hero"
                      size="sm"
                      disabled={bulkImportMutation.isPending}
                      onClick={() => bulkImportMutation.mutate()}
                    >
                      {bulkImportMutation.isPending ? (
                        <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <DownloadCloud className="mr-1.5 size-3.5" />
                      )}
                      {bulkImportMutation.isPending ? "Importing…" : "Import All Movies & TV"}
                    </Button>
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
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {catalogQuery.isLoading && items.length === 0
                  ? "Loading catalog…"
                  : `${items.length} title${items.length === 1 ? "" : "s"} · ${
                      tab === "episode"
                        ? "Latest Episodes"
                        : debouncedQuery
                          ? `Search: "${debouncedQuery}"`
                          : `${activeCategoryLabel}${activeGenreLabel ? ` · ${activeGenreLabel}` : ""}`
                    }${!debouncedQuery ? ` · Page ${page}` : ""}`}
              </span>
              <div className="flex items-center gap-3">
                {selectedGenre && (
                  <button
                    type="button"
                    onClick={() => setSelectedGenre("")}
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    Clear genre filter
                  </button>
                )}
                {catalogQuery.isFetching && items.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-primary">
                    <Loader2 className="size-3 animate-spin" /> Updating…
                  </span>
                )}
              </div>
            </div>

            {/* Catalog Grid */}
            {catalogQuery.isLoading && items.length === 0 ? (
              <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
                <Loader2 className="size-8 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">Loading TMDB &amp; VidSrc library…</p>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface/60 px-6 py-16 text-center">
                <Clapperboard className="mb-3 size-10 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">
                  {searchInput
                    ? "No titles match your search right now."
                    : "No titles found for this category and genre filter."}
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {searchInput
                    ? "Try a different title, clear the genre/search filter, or enter an IMDb ID (e.g. tt1300854) or TMDB ID to play directly."
                    : "Try switching categories or clearing the active genre filter."}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  {(searchInput || selectedGenre) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSearchInput("");
                        setSelectedGenre("");
                      }}
                    >
                      Reset Filters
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
                <div className={POSTER_GRID_CLASS}>
                  {items.slice(0, visibleCount).map((item, idx) => (
                    <VidSrcTitleCard
                      key={item.id}
                      item={item}
                      isPlaying={activeItem?.key === item.id}
                      priority={idx < 6}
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
