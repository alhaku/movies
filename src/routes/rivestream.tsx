import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Clapperboard,
  Film,
  Loader2,
  Play,
  Radio,
  Search,
  Settings,
  Star,
  Tv,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/ms/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import {
  getRiveStreamCatalogFn,
  type RiveStreamCatalogItem,
  type RiveStreamPlaybackMode,
} from "@/lib/rivestream.functions";
import { cn } from "@/lib/utils";

type RiveStreamTabFilter = "all" | "movie" | "tv";

export const Route = createFileRoute("/rivestream")({
  head: () => ({
    meta: [
      { title: "RiveStream Movies & TV — MovieStream" },
      {
        name: "description",
        content:
          "Browse and stream movies and TV series with RiveStream Standard, Aggregator, and Torrent playback on MovieStream.",
      },
      { property: "og:title", content: "RiveStream Movies & TV — MovieStream" },
      {
        property: "og:description",
        content: "Stream movies and TV series directly on MovieStream via RiveStream.",
      },
    ],
  }),
  component: RiveStreamBrowsePage,
});

const MODE_OPTIONS: Array<{
  id: RiveStreamPlaybackMode;
  label: string;
  hint: string;
}> = [
  { id: "standard", label: "Standard", hint: "Default multi-server embed" },
  { id: "aggregator", label: "Aggregator", hint: "Aggregated sources" },
  { id: "torrent", label: "Torrent", hint: "Torrent streams" },
];

const POSTER_PALETTES = [
  "from-red-950/90 via-zinc-950 to-black",
  "from-amber-950/85 via-zinc-950 to-black",
  "from-sky-950/85 via-zinc-950 to-black",
  "from-emerald-950/85 via-zinc-950 to-black",
  "from-rose-950/85 via-zinc-950 to-black",
  "from-indigo-950/85 via-zinc-950 to-black",
] as const;

function RiveStreamTitleCard({
  item,
  mode,
  onPlay,
}: {
  item: RiveStreamCatalogItem;
  mode: RiveStreamPlaybackMode;
  onPlay: (item: RiveStreamCatalogItem) => void;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const showImage = Boolean(item.posterUrl && !imgBroken);
  const palette = POSTER_PALETTES[item.tmdbId % POSTER_PALETTES.length];

  return (
    <button
      type="button"
      onClick={() => onPlay(item)}
      className="group relative flex flex-col overflow-hidden rounded-xl border border-border/80 bg-surface text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/70 hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
                {item.type === "tv" ? <Tv className="size-3 text-primary" /> : <Film className="size-3 text-primary" />}
                {item.type === "tv" ? "TV" : "Movie"}
              </span>
              {item.rating ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400">
                  <Star className="size-3 fill-amber-400" />
                  {item.rating.toFixed(1)}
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
              <span>{item.releaseYear ?? "TMDB"}</span>
              <span className="font-mono text-[10px] text-white/45">#{item.tmdbId}</span>
            </div>
          </div>
        )}

        {/* Badges overlay when real poster image is shown */}
        {showImage && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-1.5 bg-gradient-to-b from-black/75 to-transparent p-2.5">
              <span className="inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase backdrop-blur-sm">
                {item.type === "tv" ? "TV" : "Movie"}
              </span>
              {item.rating ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400 backdrop-blur-sm">
                  <Star className="size-3 fill-amber-400" />
                  {item.rating.toFixed(1)}
                </span>
              ) : null}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/90 to-transparent" />
          </>
        )}

        {/* Play CTA overlay on hover/focus */}
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-glow">
            <Play className="size-3.5 fill-current" />
            Watch ({mode})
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
              {item.type === "tv"
                ? `${item.seasonsCount ?? 1} Season${(item.seasonsCount ?? 1) > 1 ? "s" : ""}`
                : "Movie"}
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

function RiveStreamBrowsePage() {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const fetchCatalog = useServerFn(getRiveStreamCatalogFn);

  const [tab, setTab] = useState<RiveStreamTabFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedMode, setSelectedMode] = useState<RiveStreamPlaybackMode>("standard");
  const [modeTouched, setModeTouched] = useState(false);
  const [visibleCount, setVisibleCount] = useState(48);

  useEffect(() => {
    setVisibleCount(48);
  }, [tab, debouncedQuery]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const catalogQuery = useQuery({
    queryKey: ["rivestream-catalog", tab, debouncedQuery],
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: () => fetchCatalog({ data: { type: tab, query: debouncedQuery } }),
  });

  const config = catalogQuery.data?.config;
  const items = useMemo(() => catalogQuery.data?.items ?? [], [catalogQuery.data?.items]);

  useEffect(() => {
    if (!modeTouched && config?.defaultMode) {
      setSelectedMode(config.defaultMode);
    }
  }, [config?.defaultMode, modeTouched]);

  const counts = useMemo(() => {
    let movies = 0;
    let tv = 0;
    for (const item of items) {
      if (item.type === "movie") movies += 1;
      else tv += 1;
    }
    return { all: items.length, movies, tv };
  }, [items]);

  function openItem(item: RiveStreamCatalogItem) {
    void navigate({
      to: "/watch/rivestream",
      search: {
        type: item.type,
        tmdbId: item.tmdbId,
        mode: selectedMode,
        title: item.title,
        ...(item.releaseYear ? { year: item.releaseYear } : {}),
        ...(item.posterUrl ? { poster: item.posterUrl } : {}),
        ...(item.type === "tv"
          ? { season: 1, episode: 1, seasonsCount: item.seasonsCount ?? 5 }
          : {}),
      },
    });
  }

  return (
    <div className="pb-16">
      <PageHeader
        title="RiveStream"
        subtitle="Watch movies and TV shows directly through RiveStream Standard, Aggregator, or Torrent playback."
      />

      <div className="mx-auto max-w-[1600px] px-4 md:px-8">
        {/* Provider Disabled State */}
        {config && !config.enabled ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-border bg-surface p-8 text-center">
            <Radio className="mx-auto mb-3 size-10 text-muted-foreground" />
            <h2 className="font-display text-2xl text-foreground">
              RiveStream Is Currently Paused
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The RiveStream playback provider is turned off right now. You can continue watching
              on MovieStream&apos;s main Movies and Series libraries.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button asChild variant="hero">
                <Link to="/movies">Browse Movies</Link>
              </Button>
              {isAdmin && (
                <Button asChild variant="outline">
                  <Link to="/admin/rivestream">
                    <Settings className="mr-1.5 size-4" />
                    Enable in Admin
                  </Link>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Top Controls Row: Type Filter + Playback Mode + Search + Quick TMDB ID */}
            <div className="mb-6 flex flex-col gap-3 rounded-xl border border-border/80 bg-surface/70 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Content Type Tabs */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: "All Titles", icon: Clapperboard },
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

                {/* Playback Mode Selector */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-medium text-muted-foreground">Mode:</span>
                  {MODE_OPTIONS.map((m) => {
                    const active = selectedMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        title={m.hint}
                        onClick={() => {
                          setModeTouched(true);
                          setSelectedMode(m.id);
                        }}
                        className={cn(
                          "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                          active
                            ? "border-primary/80 bg-primary/15 text-foreground"
                            : "border-border bg-background/50 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Search Row */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search imported RiveStream movies and TV shows…"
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

                {isAdmin && (
                  <div className="flex items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                      <Link to="/admin/rivestream">
                        <Settings className="mr-1.5 size-3.5" />
                        Import &amp; Settings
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
                  ? "Loading imported RiveStream titles…"
                  : `${counts.all} imported title${counts.all === 1 ? "" : "s"} ready to play · Mode: ${selectedMode}`}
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
                <p className="text-sm text-muted-foreground">Loading RiveStream library…</p>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface/60 px-6 py-16 text-center">
                <Clapperboard className="mb-3 size-10 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">
                  {searchInput
                    ? "No imported RiveStream titles match your search."
                    : "No imported RiveStream movies or TV shows are ready yet."}
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {searchInput
                    ? "Try a different title or clear the search filter."
                    : "Only imported and matched titles ready for playback are displayed here."}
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
                      <Link to="/admin/rivestream">
                        <Settings className="mr-1.5 size-3.5" />
                        Import Movies &amp; TV in Admin
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {items.slice(0, visibleCount).map((item) => (
                    <RiveStreamTitleCard
                      key={item.id}
                      item={item}
                      mode={selectedMode}
                      onPlay={openItem}
                    />
                  ))}
                </div>
                {items.length > visibleCount && (
                  <div className="mt-8 flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setVisibleCount((c) => c + 48)}
                    >
                      Load More ({items.length - visibleCount} remaining)
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
