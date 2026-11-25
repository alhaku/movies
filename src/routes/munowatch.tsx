import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  CalendarPlus,
  Clapperboard,
  Database,
  Eye,
  Film,
  Flame,
  FolderTree,
  HardDrive,
  ListVideo,
  Mic2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Tv,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  getChannelStreamFn,
  getMunowatchPublicShowcase,
  searchMunowatchLiveFn,
  triggerMunowatchSyncFn,
} from "@/lib/munowatch.functions";
import { previewHeartbeat } from "@/lib/stream.functions";
import { applyCdnImageFallback, toCdnAssetUrl } from "@/lib/cdn";
import { formatDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { VideoPlayer } from "@/components/ms/VideoPlayer";
import { Paywall, PlayerLoading, SubscriptionRequiredModal, type PaywallVariant } from "@/components/ms/WatchGate";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/munowatch")({
  loader: async ({ context }) => {
    await context.queryClient
      .ensureQueryData({
        queryKey: ["munowatch-public-showcase"],
        queryFn: () => getMunowatchPublicShowcase(),
        staleTime: 60_000,
      })
      .catch(() => null);
  },
  head: () => ({
    meta: [
      { title: "Munowatch Live TV & Daily Stats — MovieStream" },
      {
        name: "description",
        content:
          "Live TV channels, today's newly added translated movies & series, VJ directory, and live Munowatch catalog updates.",
      },
    ],
  }),
  component: MunowatchLivePage,
});

function StatTile({
  label,
  value,
  sub,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: typeof Film;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground sm:text-sm">
        <span className="truncate">{label}</span>
        <Icon className="size-4 shrink-0 text-primary" />
      </div>
      <p className="mt-2 font-display text-3xl leading-none tracking-wide text-foreground sm:text-4xl">
        {value}
      </p>
      {sub && <p className="mt-1.5 truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

type ActiveChannelStream = {
  externalId: string;
  name: string;
  subtitle: string;
  thumbnail: string;
  url: string;
  previewRemaining: number | null;
};

function MunowatchLivePage() {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const fetchShowcase = useServerFn(getMunowatchPublicShowcase);
  const runLiveSearch = useServerFn(searchMunowatchLiveFn);
  const fetchChannelStream = useServerFn(getChannelStreamFn);
  const runBeat = useServerFn(previewHeartbeat);
  const runSync = useServerFn(triggerMunowatchSyncFn);

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["munowatch-public-showcase"],
    queryFn: () => fetchShowcase(),
    staleTime: 60_000,
    refetchInterval: 90_000,
  });

  const [searchInput, setSearchInput] = useState("");
  const [searchType, setSearchType] = useState<"all" | "movie" | "series">("all");
  const [activeChannel, setActiveChannel] = useState<ActiveChannelStream | null>(null);
  const [resolvingChannel, setResolvingChannel] = useState<{
    externalId: string;
    name: string;
    subtitle: string;
    thumbnail: string;
  } | null>(null);
  const resolvingExternalIdRef = useRef<string | null>(null);
  const [paywall, setPaywall] = useState<{ variant: PaywallVariant; title: string } | null>(null);

  useEffect(() => {
    if (!activeChannel && !resolvingChannel && !paywall) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        resolvingExternalIdRef.current = null;
        setResolvingChannel(null);
        setActiveChannel(null);
        setPaywall(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeChannel, resolvingChannel, paywall]);

  const searchMut = useMutation({
    mutationFn: (payload: { query: string; type: "all" | "movie" | "series" }) =>
      runLiveSearch({ data: payload }),
    onError: (err: Error) => toast.error(err.message || "Search failed"),
  });

  const channelMut = useMutation({
    mutationFn: async (ch: {
      external_id: string;
      name: string;
      current_show: string;
      vj_name: string;
      thumbnail_url: string;
      resolution: string;
    }) => {
      const res = await fetchChannelStream({ data: { externalId: ch.external_id } });
      return { res, ch };
    },
    onSuccess: ({ res, ch }) => {
      if (resolvingExternalIdRef.current !== ch.external_id) return;
      resolvingExternalIdRef.current = null;
      setResolvingChannel(null);
      if (!res.ok) {
        setPaywall({
          variant: res.reason === "promo-expired" ? "promo-expired" : "preview-ended",
          title: ch.name,
        });
        return;
      }
      const subtitleParts = [
        ch.resolution || "HD",
        ch.vj_name ? `VJ ${ch.vj_name}` : null,
        ch.current_show || null,
      ].filter(Boolean);
      setActiveChannel({
        externalId: ch.external_id,
        name: ch.name,
        subtitle: subtitleParts.join(" · "),
        thumbnail: ch.thumbnail_url,
        url: res.url,
        previewRemaining: res.previewRemaining,
      });
    },
    onError: (err: Error) => {
      resolvingExternalIdRef.current = null;
      setResolvingChannel(null);
      toast.error(err.message || "Could not start live channel");
    },
  });

  const adminSyncMut = useMutation({
    mutationFn: (opts: { searchQuery?: string; seriesCode?: string }) => runSync({ data: opts }),
    onSuccess: (res) => {
      if ("episodesSynced" in res && !("moviesSynced" in res)) {
        if (res.ok) {
          toast.success(`Imported series (${res.episodesSynced} episodes synced).`);
        } else {
          toast.error(res.error || "Failed to import series.");
        }
      } else if ("moviesSynced" in res) {
        toast.success(
          `Synced ${res.moviesSynced} movies, ${res.seriesSynced} series (${res.episodesSynced} episodes), ${res.newlyAdded} new.`,
        );
      }
      qc.invalidateQueries({ queryKey: ["munowatch-public-showcase"] });
      qc.invalidateQueries({ queryKey: ["movies"] });
      qc.invalidateQueries({ queryKey: ["series"] });
      if (searchInput.trim()) {
        searchMut.mutate({ query: searchInput.trim(), type: searchType });
      }
    },
    onError: (err: Error) => toast.error(err.message || "Sync failed"),
  });

  function handleWatchChannel(ch: {
    external_id: string;
    name: string;
    current_show: string;
    vj_name: string;
    thumbnail_url: string;
    resolution: string;
  }) {
    if (!user) {
      toast.info("Sign in to watch Live TV channels.");
      navigate({ to: "/auth" });
      return;
    }
    const subtitleParts = [
      ch.resolution || "HD",
      ch.vj_name ? `VJ ${ch.vj_name}` : null,
      ch.current_show || null,
    ].filter(Boolean);
    resolvingExternalIdRef.current = ch.external_id;
    setResolvingChannel({
      externalId: ch.external_id,
      name: ch.name,
      subtitle: subtitleParts.join(" · "),
      thumbnail: ch.thumbnail_url,
    });
    channelMut.mutate(ch);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;
    searchMut.mutate({ query: q, type: searchType });
  }

  if (isLoading && !data) {
    return (
      <div className="pt-20">
        <Spinner />
      </div>
    );
  }

  const today = data?.today;
  const totals = data?.totals;
  const scheduler = data?.scheduler;
  const channels = data?.channels ?? [];
  const vjs = data?.vjs ?? [];
  const sections = data?.sections ?? [];
  const newTitlesToday = today?.newTitlesToday ?? [];

  return (
    <div className="mx-auto max-w-[1600px] space-y-10 px-4 pb-16 pt-24 md:px-8">
      {/* Resolving Live Stream Skeleton Modal */}
      {resolvingChannel && !activeChannel && (
        <div className="fixed inset-0 z-50 bg-black">
          <button
            type="button"
            onClick={() => {
              resolvingExternalIdRef.current = null;
              setResolvingChannel(null);
            }}
            aria-label="Close live player"
            className="fixed right-4 top-4 z-[60] flex items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-black"
          >
            <X className="size-4" /> Close Live
          </button>
          <PlayerLoading
            title={resolvingChannel.name}
            subtitle={resolvingChannel.subtitle}
            backdrop={resolvingChannel.thumbnail || undefined}
            stage="Resolving live Munowatch stream…"
            onCancel={() => {
              resolvingExternalIdRef.current = null;
              setResolvingChannel(null);
            }}
          />
        </div>
      )}

      {/* Live Player Modal */}
      {activeChannel && (
        <div className="fixed inset-0 z-50 bg-black">
          <button
            type="button"
            onClick={() => setActiveChannel(null)}
            aria-label="Close live player"
            className="fixed right-4 top-4 z-[60] flex items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-black"
          >
            <X className="size-4" /> Close Live
          </button>
          <VideoPlayer
            src={activeChannel.url}
            title={activeChannel.name}
            subtitle={activeChannel.subtitle}
            poster={activeChannel.thumbnail ? toCdnAssetUrl(activeChannel.thumbnail) : undefined}
            backTo="/munowatch"
            preview={
              activeChannel.previewRemaining !== null
                ? {
                    remaining: activeChannel.previewRemaining,
                    beat: (action) => runBeat({ data: { action } }),
                  }
                : undefined
            }
          />
        </div>
      )}

      {/* Paywall Overlay */}
      {paywall && !activeChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          {paywall.variant === "promo-expired" ? (
            <SubscriptionRequiredModal
              title={paywall.title}
              variant="promo-expired"
              onMaybeLater={() => setPaywall(null)}
            />
          ) : (
            <div className="w-full max-w-md">
              <Paywall title={paywall.title} backTo="/munowatch" variant={paywall.variant} />
            </div>
          )}
        </div>
      )}

      {/* Hero / Header & Auto-Updater Banner (Admin-only) */}
      {isAdmin && (
        <section className="relative overflow-hidden rounded-3xl border border-border bg-surface p-6 sm:p-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-primary/15 blur-3xl"
          />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                <Radio className="size-3.5 animate-pulse" />
                <span>Munowatch Auto-Sync &amp; Live Hub</span>
              </div>
              <h1 className="font-display text-3xl tracking-wide sm:text-5xl">
                Live TV, VJs &amp; Today&apos;s Additions
              </h1>
              <p className="text-sm text-muted-foreground sm:text-base">
                Real-time Ugandan VJ translated movies, full series seasons, Live TV streams, and
                daily catalog analytics automatically synchronized every{" "}
                {scheduler?.intervalMinutes ?? 15} minutes.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" disabled={isFetching} onClick={() => refetch()}>
                <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} /> Refresh Stats
              </Button>
              <Button asChild variant="hero" size="sm">
                <Link to="/admin/munowatch">Admin Control Center</Link>
              </Button>
            </div>
          </div>

          <div className="relative mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border/80 pt-4 text-xs text-muted-foreground sm:text-sm">
            <span className="flex items-center gap-2">
              <span
                className={`size-2.5 rounded-full ${
                  scheduler?.isSyncing
                    ? "animate-ping bg-primary"
                    : scheduler?.enabled
                      ? "bg-success"
                      : "bg-warning"
                }`}
              />
              Auto-Updater:{" "}
              <strong className="text-foreground">
                {scheduler?.isSyncing
                  ? "Syncing now…"
                  : scheduler?.enabled
                    ? `Active (every ${scheduler.intervalMinutes} min)`
                    : "Standby"}
              </strong>
            </span>
            {scheduler?.lastSyncAt && (
              <span>
                Last updated:{" "}
                <strong className="text-foreground">{formatDateTime(scheduler.lastSyncAt)}</strong>
              </span>
            )}
            {scheduler?.nextEstimatedSyncAt && (
              <span>
                Next sync:{" "}
                <strong className="text-foreground">
                  {formatDateTime(scheduler.nextEstimatedSyncAt)}
                </strong>
              </span>
            )}
            {today?.latestUpstreamTimestamp && (
              <span>
                Latest upstream drop:{" "}
                <strong className="text-foreground">{today.latestUpstreamTimestamp}</strong>
              </span>
            )}
          </div>
        </section>
      )}

      {/* Today's Data Statistics (Admin-only) */}
      {isAdmin && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="size-5 text-primary" />
              <h2 className="font-display text-2xl sm:text-3xl">Today&apos;s Data Statistics</h2>
            </div>
            <Badge variant="outline" className="font-mono text-xs">
              {today?.date ?? new Date().toISOString().slice(0, 10)}
            </Badge>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <StatTile
              label="Added Today"
              value={today?.totalAddedToday ?? 0}
              sub={`${today?.moviesAddedToday ?? 0} movies · ${today?.seriesAddedToday ?? 0} series`}
              icon={CalendarPlus}
            />
            <StatTile
              label="Updated Today"
              value={today?.itemsUpdatedToday ?? 0}
              sub={`${today?.episodesAddedToday ?? 0} episodes today`}
              icon={Sparkles}
            />
            <StatTile
              label="Sync Runs Today"
              value={today?.syncRunsToday ?? 0}
              sub={`Every ${scheduler?.intervalMinutes ?? 15}m`}
              icon={RefreshCw}
            />
            <StatTile
              label="Active VJs"
              value={totals?.uniqueVjsCount ?? vjs.length}
              sub={`${totals?.sectionsCount ?? sections.length} sections`}
              icon={Mic2}
            />
            <StatTile
              label="Live Channels"
              value={totals?.liveChannelsCount ?? channels.length}
              sub={`${totals?.totalLiveViewers ?? 0} live viewers`}
              icon={Tv}
            />
            <StatTile
              label="Catalog Volume"
              value={`${totals?.estimatedTotalGb ?? 0} GB`}
              sub={`${totals?.totalMovies ?? 0} movies · ${totals?.totalSeries ?? 0} series`}
              icon={HardDrive}
            />
          </div>
        </section>
      )}

      {/* Live TV Channels */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Tv className="size-5 text-primary" />
            <h2 className="font-display text-2xl sm:text-3xl">Live TV Channels</h2>
          </div>
          <span className="text-xs text-muted-foreground sm:text-sm">
            {channels.length} channels · {totals?.totalLiveViewers ?? 0} watching now
          </span>
        </div>

        {channels.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-muted-foreground">
            Live TV channels are synchronizing from Munowatch. Refresh in a few moments.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {channels.map((ch) => (
              <div
                key={ch.id}
                className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface transition-colors hover:border-primary/50"
              >
                <div>
                  <div className="relative aspect-video w-full overflow-hidden bg-background">
                    {ch.thumbnail_url ? (
                      <img
                        src={toCdnAssetUrl(ch.thumbnail_url)}
                        alt={ch.name}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          if (!applyCdnImageFallback(e.currentTarget)) {
                            e.currentTarget.style.display = "none";
                          }
                        }}
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-muted-foreground">
                        <Tv className="size-10 opacity-40" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                    <div className="absolute left-3 top-3 flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded bg-destructive/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                        <span className="size-1.5 animate-pulse rounded-full bg-white" /> Live
                      </span>
                      {ch.resolution && (
                        <span className="rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                          {ch.resolution}
                        </span>
                      )}
                      {ch.bitrate && (
                        <span className="rounded bg-black/75 px-2 py-0.5 text-[10px] text-white/80">
                          {ch.bitrate}
                        </span>
                      )}
                    </div>
                    {ch.viewers && (
                      <div className="absolute bottom-2.5 right-3 inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-xs text-white">
                        <Eye className="size-3 text-primary" /> {ch.viewers}
                      </div>
                    )}
                  </div>
                  <div className="space-y-1 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="truncate font-semibold text-foreground">{ch.name}</h3>
                      {ch.category && (
                        <span className="shrink-0 rounded bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                          {ch.category}
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {ch.current_show || "Live Broadcast"}
                    </p>
                    {ch.vj_name && (
                      <p className="text-xs font-medium text-primary">VJ {ch.vj_name}</p>
                    )}
                  </div>
                </div>
                <div className="px-4 pb-4">
                  <Button
                    type="button"
                    variant="hero"
                    size="sm"
                    className="w-full"
                    disabled={channelMut.isPending}
                    onClick={() => handleWatchChannel(ch)}
                  >
                    <Play className="size-3.5 fill-current" /> Watch Live
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Today's New Additions */}
      {newTitlesToday.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Flame className="size-5 text-primary" />
              <h2 className="font-display text-2xl sm:text-3xl">Today&apos;s Additions</h2>
            </div>
            <Link
              to="/movies"
              search={{ sort: "newest" }}
              className="text-sm text-muted-foreground hover:text-primary"
            >
              Browse all newest
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {newTitlesToday.map((item) => {
              const target =
                item.kind === "series"
                  ? ({ to: "/series/$slug", params: { slug: item.slug } } as const)
                  : ({ to: "/movie/$slug", params: { slug: item.slug } } as const);
              return (
                <Link
                  key={`${item.kind}-${item.id}`}
                  {...target}
                  className="group overflow-hidden rounded-xl border border-border bg-surface transition-colors hover:border-primary/60"
                >
                  <div className="relative aspect-[2/3] w-full overflow-hidden bg-background">
                    {item.posterUrl ? (
                      <img
                        src={toCdnAssetUrl(item.posterUrl)}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          if (!applyCdnImageFallback(e.currentTarget)) {
                            e.currentTarget.style.display = "none";
                          }
                        }}
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-muted-foreground">
                        <Film className="size-8 opacity-30" />
                      </div>
                    )}
                    <span className="absolute left-2 top-2 rounded bg-primary/90 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-foreground">
                      {item.kind}
                    </span>
                  </div>
                  <div className="space-y-0.5 p-2.5">
                    <p className="line-clamp-1 text-sm font-medium text-foreground">{item.title}</p>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {item.vjName ? `VJ ${item.vjName}` : item.section || "New today"}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Browse by VJ Directory */}
      {vjs.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Mic2 className="size-5 text-primary" />
              <h2 className="font-display text-2xl sm:text-3xl">Browse by VJ</h2>
            </div>
            <span className="text-xs text-muted-foreground sm:text-sm">
              {vjs.length} VJs indexed
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {vjs.map((vj) => (
              <Link
                key={vj.name}
                to="/movies"
                search={{ vj: vj.name }}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-primary/60 hover:bg-accent/40"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">VJ {vj.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {vj.movieCount} movies · {vj.seriesCount} series
                  </p>
                </div>
                <span className="shrink-0 rounded-md bg-primary/15 px-2.5 py-1 text-xs font-bold text-primary">
                  {vj.totalCount}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Sections Explorer */}
      {sections.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <FolderTree className="size-5 text-primary" />
            <h2 className="font-display text-2xl sm:text-3xl">Munowatch Sections</h2>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {sections.map((sec) => (
              <Link
                key={sec.slug}
                to="/movies"
                search={{ genre: sec.slug }}
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/60 hover:text-primary"
              >
                <span>{sec.name}</span>
                <span className="rounded bg-background px-1.5 py-0.5 text-xs text-muted-foreground">
                  {sec.count}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Live Upstream Munowatch Search */}
      <section className="space-y-4 rounded-3xl border border-border bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-2xl sm:text-3xl">
              <Search className="size-5 text-primary" /> Live Upstream Munowatch Search
            </h2>
            <p className="text-xs text-muted-foreground sm:text-sm">
              Search directly against Munowatch upstream catalog by title, series, or VJ name.
            </p>
          </div>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex flex-col gap-3 sm:flex-row">
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search movies, series, or VJ (e.g. Silo, Junior, Action)…"
            className="flex-1 bg-background"
          />
          <div className="flex gap-2">
            <select
              value={searchType}
              onChange={(e) => setSearchType(e.target.value as "all" | "movie" | "series")}
              aria-label="Filter type"
              className="rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
            >
              <option value="all">All</option>
              <option value="movie">Movies</option>
              <option value="series">Series</option>
            </select>
            <Button type="submit" variant="hero" disabled={searchMut.isPending}>
              <Search className="size-4" />
              {searchMut.isPending ? "Searching…" : "Search Live"}
            </Button>
            {isAdmin && searchInput.trim() && (
              <Button
                type="button"
                variant="secondary"
                disabled={adminSyncMut.isPending}
                onClick={() => adminSyncMut.mutate({ searchQuery: searchInput.trim() })}
              >
                <Database className="size-4" />
                {adminSyncMut.isPending ? "Syncing…" : "Sync Query"}
              </Button>
            )}
          </div>
        </form>

        {searchMut.data && (
          <div className="space-y-5 pt-2">
            <p className="text-xs text-muted-foreground">
              Found <strong className="text-foreground">{searchMut.data.total}</strong> results for
              &ldquo;
              {searchMut.data.query}&rdquo;
            </p>

            {searchMut.data.series.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  <ListVideo className="size-4 text-primary" /> Series (
                  {searchMut.data.series.length})
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {searchMut.data.series.map((s) => (
                    <div
                      key={`${s.seriesCode}-${s.slug}`}
                      className="flex items-center gap-3 rounded-xl border border-border bg-background p-3"
                    >
                      <div className="size-16 shrink-0 overflow-hidden rounded-lg bg-surface">
                        {s.image ? (
                          <img
                            src={toCdnAssetUrl(s.image)}
                            alt={s.title}
                            referrerPolicy="no-referrer"
                            className="size-full object-cover"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center text-muted-foreground">
                            <ListVideo className="size-5 opacity-40" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">{s.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {s.seasonCount} seasons · {s.episodeCount} episodes
                          {s.vjName ? ` · VJ ${s.vjName}` : ""}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {s.localSlug ? (
                            <Button asChild size="sm" variant="hero">
                              <Link to="/series/$slug" params={{ slug: s.localSlug }}>
                                Watch Series
                              </Link>
                            </Button>
                          ) : isAdmin && s.seriesCode ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={adminSyncMut.isPending}
                              onClick={() => adminSyncMut.mutate({ seriesCode: s.seriesCode })}
                            >
                              Import Series
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              Queued for next auto-sync
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {searchMut.data.movies.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  <Clapperboard className="size-4 text-primary" /> Movies (
                  {searchMut.data.movies.length})
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {searchMut.data.movies.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center gap-3 rounded-xl border border-border bg-background p-3"
                    >
                      <div className="size-16 shrink-0 overflow-hidden rounded-lg bg-surface">
                        {m.image ? (
                          <img
                            src={toCdnAssetUrl(m.image)}
                            alt={m.title}
                            referrerPolicy="no-referrer"
                            className="size-full object-cover"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center text-muted-foreground">
                            <Film className="size-5 opacity-40" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">{m.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {m.quality}
                          {m.durationMinutes ? ` · ${m.durationMinutes}m` : ""}
                          {m.vjName ? ` · VJ ${m.vjName}` : ""}
                        </p>
                        <div className="mt-2">
                          {m.localSlug ? (
                            <Button asChild size="sm" variant="hero">
                              <Link to="/movie/$slug" params={{ slug: m.localSlug }}>
                                Open Movie
                              </Link>
                            </Button>
                          ) : isAdmin ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={adminSyncMut.isPending}
                              onClick={() => adminSyncMut.mutate({ searchQuery: m.title })}
                            >
                              Import Movie
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              Queued for next auto-sync
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
