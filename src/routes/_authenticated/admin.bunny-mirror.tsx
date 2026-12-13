import { useCallback, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Link2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Unlink,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  deleteBunnyMirrorFn,
  enqueueBunnyMirrorBatchFn,
  getBunnyMirrorDashboardFn,
  linkManualBunnyMirrorFn,
  runBunnyMirrorAutoTickFn,
  setBunnyMirrorAutoPausedFn,
  syncBunnyMirrorStatusesFn,
  testBunnyMirrorConnectionFn,
  type BunnyMirrorDashboardItem,
  type BunnyMirrorFilter,
} from "@/lib/bunny-mirror.functions";
import type { BunnyMirrorConnectionStatus } from "@/lib/bunny-mirror.server";

export const Route = createFileRoute("/_authenticated/admin/bunny-mirror")({
  component: AdminBunnyMirrorPage,
});

function mirrorStatusBadge(status: string | undefined): {
  label: string;
  variant: "default" | "secondary" | "destructive" | "outline";
} {
  switch (status) {
    case "ready":
      return { label: "Ready HLS", variant: "default" };
    case "transcoding":
      return { label: "Transcoding", variant: "secondary" };
    case "processing":
      return { label: "Fetching / Processing", variant: "secondary" };
    case "queued":
      return { label: "Queued", variant: "outline" };
    case "failed":
      return { label: "Failed", variant: "destructive" };
    default:
      return { label: "Not Migrated", variant: "outline" };
  }
}

function itemKey(item: Pick<BunnyMirrorDashboardItem, "mediaType" | "externalId">): string {
  return `${item.mediaType}:${item.externalId}`;
}

function AdminBunnyMirrorPage() {
  const qc = useQueryClient();
  const getDashboard = useServerFn(getBunnyMirrorDashboardFn);
  const testConnection = useServerFn(testBunnyMirrorConnectionFn);
  const enqueueBatch = useServerFn(enqueueBunnyMirrorBatchFn);
  const linkManual = useServerFn(linkManualBunnyMirrorFn);
  const syncStatuses = useServerFn(syncBunnyMirrorStatusesFn);
  const deleteMirror = useServerFn(deleteBunnyMirrorFn);
  const runAutoTick = useServerFn(runBunnyMirrorAutoTickFn);
  const setAutoPaused = useServerFn(setBunnyMirrorAutoPausedFn);

  const [filter, setFilter] = useState<BunnyMirrorFilter>("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [connResult, setConnResult] = useState<BunnyMirrorConnectionStatus | null>(null);

  // Manual link dialog
  const [linkTarget, setLinkTarget] = useState<BunnyMirrorDashboardItem | null>(null);
  const [manualVideoId, setManualVideoId] = useState("");
  const [manualLibraryId, setManualLibraryId] = useState("");
  const [manualCdnHostname, setManualCdnHostname] = useState("");

  // Unlink / delete dialog
  const [unlinkTarget, setUnlinkTarget] = useState<BunnyMirrorDashboardItem | null>(null);
  const [alsoDeleteFromBunny, setAlsoDeleteFromBunny] = useState(false);

  const dashboardQuery = useQuery({
    queryKey: ["admin-bunny-mirror", filter, appliedSearch, page],
    queryFn: () =>
      getDashboard({
        data: {
          filter,
          search: appliedSearch || undefined,
          page,
          pageSize: 25,
        },
      }),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const d = query.state.data;
      if (d?.autoStatus?.enabled && (d.stats.processingCount > 0 || d.stats.notMirroredCount > 0)) {
        return 20_000;
      }
      return false;
    },
  });

  const refreshDashboard = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-bunny-mirror"] });
  }, [qc]);

  const testConnMutation = useMutation({
    mutationFn: () => testConnection(),
    onSuccess: (res) => {
      setConnResult(res);
      if (res.reachable) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Connection test failed.");
    },
  });

  const transferMutation = useMutation({
    mutationFn: (items: Array<{ externalId: string; mediaType: "movie" | "episode" }>) =>
      enqueueBatch({ data: { items } }),
    onSuccess: (res) => {
      if (res.startedCount > 0) {
        toast.success(
          `Sent ${res.startedCount} title${res.startedCount === 1 ? "" : "s"} to your dedicated Bunny Stream library for HLS encoding.${res.failedCount > 0 ? ` (${res.failedCount} failed)` : ""}`,
        );
      } else {
        const firstErr = res.results.find((r) => !r.ok)?.message ?? "Transfer failed.";
        toast.error(firstErr);
      }
      setSelectedKeys(new Set());
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not send titles to Bunny Stream.");
    },
  });

  const syncMutation = useMutation({
    mutationFn: () => syncStatuses({ data: { limit: 30 } }),
    onSuccess: (res) => {
      if (res.checked === 0) {
        toast.info("No pending encoding jobs to check.");
      } else {
        toast.success(
          `Checked ${res.checked} jobs: ${res.ready} ready for HLS playback, ${res.processing} still encoding${res.failed > 0 ? `, ${res.failed} failed` : ""}.`,
        );
      }
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Status sync failed.");
    },
  });

  const linkMutation = useMutation({
    mutationFn: (payload: {
      externalId: string;
      mediaType: "movie" | "episode";
      bunnyVideoId: string;
      bunnyLibraryId?: string;
      bunnyCdnHostname?: string;
    }) => linkManual({ data: payload }),
    onSuccess: (res) => {
      toast.success(`Linked Bunny Stream video ${res.bunnyVideoId} (${res.status}).`);
      setLinkTarget(null);
      setManualVideoId("");
      setManualLibraryId("");
      setManualCdnHostname("");
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not link Bunny Stream video.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (payload: {
      externalId: string;
      mediaType: "movie" | "episode";
      deleteFromBunny: boolean;
    }) => deleteMirror({ data: payload }),
    onSuccess: () => {
      toast.success("Unlinked Bunny Stream mirror. Playback will fall back to external source.");
      setUnlinkTarget(null);
      setAlsoDeleteFromBunny(false);
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not unlink mirror.");
    },
  });

  const autoTickMutation = useMutation({
    mutationFn: () => runAutoTick(),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.error(res.skippedReason || "Auto-upload batch could not run.");
      } else {
        toast.success(
          `Auto-upload cycle finished: ${res.enqueuedCount} queued to Bunny, ${res.syncedReady} marked Ready HLS (${res.remainingEstimate.toLocaleString()} left).`,
        );
      }
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Auto-upload trigger failed.");
    },
  });

  const pauseToggleMutation = useMutation({
    mutationFn: (paused: boolean) => setAutoPaused({ data: { paused } }),
    onSuccess: (status) => {
      toast.success(
        status.paused
          ? "Automatic Bunny Stream uploads paused."
          : "Automatic Bunny Stream uploads resumed.",
      );
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not update auto-upload state.");
    },
  });

  const data = dashboardQuery.data;
  const cfg = data?.config;
  const autoStatus = data?.autoStatus;
  const stats = data?.stats;
  const totalPages = data ? Math.max(1, Math.ceil(data.totalFiltered / data.pageSize)) : 1;

  const selectedItems = useMemo(() => {
    if (!data?.items.length || selectedKeys.size === 0) return [];
    return data.items
      .filter((item) => selectedKeys.has(itemKey(item)))
      .slice(0, 10)
      .map((item) => ({ externalId: item.externalId, mediaType: item.mediaType }));
  }, [data?.items, selectedKeys]);

  const toggleSelect = (item: BunnyMirrorDashboardItem) => {
    const key = itemKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        if (next.size >= 10) {
          toast.info("Select up to 10 titles per transfer batch.");
          return prev;
        }
        next.add(key);
      }
      return next;
    });
  };

  const openLinkDialog = (item: BunnyMirrorDashboardItem) => {
    setLinkTarget(item);
    setManualVideoId(item.mirror?.bunnyVideoId ?? "");
    setManualLibraryId(item.mirror?.bunnyLibraryId ?? cfg?.libraryId ?? "");
    setManualCdnHostname(item.mirror?.bunnyCdnHostname ?? cfg?.cdnHostname ?? "");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <CloudUpload className="size-6 text-primary" />
            Dedicated Bunny Stream Mirror
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Host translated movies and episodes on a separate Bunny Stream library for instant adaptive HLS playback (with full Picture-in-Picture support).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={testConnMutation.isPending}
            onClick={() => testConnMutation.mutate()}
          >
            {testConnMutation.isPending ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <Server className="mr-1.5 size-4" />
            )}
            Test Connection
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={syncMutation.isPending || !cfg?.configured}
            onClick={() => syncMutation.mutate()}
          >
            {syncMutation.isPending ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 size-4" />
            )}
            Sync Encoding Status
          </Button>
        </div>
      </div>

      {/* Automatic Self-Upload Status Banner */}
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Zap className="size-4 text-primary" />
              <span className="text-sm font-semibold">Automatic Hands-Free Upload</span>
              {autoStatus?.enabled ? (
                <Badge variant="default">Active — Running Automatically</Badge>
              ) : autoStatus?.paused ? (
                <Badge variant="secondary">Paused</Badge>
              ) : (
                <Badge variant="outline">Waiting for Library Secrets</Badge>
              )}
              {autoStatus?.runningNow && (
                <Badge variant="secondary" className="gap-1">
                  <Loader2 className="size-3 animate-spin" />
                  Uploading Batch…
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Movies and episodes upload themselves automatically—both on a background timer (every{" "}
              <strong>{autoStatus?.intervalSeconds ?? 90}s</strong>, up to{" "}
              <strong>{autoStatus?.maxConcurrent ?? 6}</strong> concurrent Bunny encodings) and
              instantly whenever any viewer hits Play. No manual selection needed.
            </p>
            {autoStatus?.lastRunAt && autoStatus.lastResult && (
              <p className="text-xs text-muted-foreground">
                Last auto-cycle ({new Date(autoStatus.lastRunAt).toLocaleTimeString()}):{" "}
                <strong>{autoStatus.lastResult.enqueuedCount}</strong> sent to Bunny ·{" "}
                <strong>{autoStatus.lastResult.syncedReady}</strong> newly ready ·{" "}
                <strong>{autoStatus.lastResult.activeEncodingCount}</strong> encoding now
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={autoTickMutation.isPending || !cfg?.configured}
              onClick={() => autoTickMutation.mutate()}
            >
              {autoTickMutation.isPending ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <Zap className="mr-1.5 size-4" />
              )}
              Run Auto-Batch Now
            </Button>
            {cfg?.configured && (
              <Button
                size="sm"
                variant="outline"
                disabled={pauseToggleMutation.isPending}
                onClick={() => pauseToggleMutation.mutate(!autoStatus?.paused)}
              >
                {autoStatus?.paused ? (
                  <>
                    <Play className="mr-1.5 size-3.5" />
                    Resume Auto
                  </>
                ) : (
                  <>
                    <Pause className="mr-1.5 size-3.5" />
                    Pause Auto
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Library Connection Banner */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">Dedicated Mirror Library Status</span>
              {cfg?.configured ? (
                <Badge variant="default">Configured</Badge>
              ) : (
                <Badge variant="destructive">Not Configured</Badge>
              )}
              {cfg?.libraryId && (
                <Badge variant="outline" className="font-mono text-xs">
                  Library #{cfg.libraryId}
                </Badge>
              )}
              {cfg?.cdnHostname && (
                <Badge variant="secondary" className="font-mono text-xs">
                  HLS CDN: {cfg.cdnHostname}
                </Badge>
              )}
              {cfg?.tokenAuthEnabled && (
                <Badge variant="outline" className="text-xs">
                  Token Auth Signed
                </Badge>
              )}
            </div>

            {!cfg?.configured ? (
              <p className="text-xs text-muted-foreground">
                This mirror uses its own separate Bunny Stream environment variables (never the existing primary library). Add{" "}
                <code className="font-mono text-foreground">BUNNY_MIRROR_LIBRARY_ID</code>,{" "}
                <code className="font-mono text-foreground">BUNNY_MIRROR_API_KEY</code>, and{" "}
                <code className="font-mono text-foreground">BUNNY_MIRROR_CDN_HOSTNAME</code> (plus optional{" "}
                <code className="font-mono text-foreground">BUNNY_MIRROR_TOKEN_AUTH_KEY</code>) in your server secrets, then click Test Connection.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Any title marked <strong>Ready HLS</strong> automatically streams from this dedicated Bunny Stream library first, falling back to external links only for titles not yet migrated.
              </p>
            )}

            {cfg?.sharesPrimaryLibraryId && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-amber-400">
                <AlertTriangle className="size-4 shrink-0" />
                <span>
                  Warning: <code className="font-mono">BUNNY_MIRROR_LIBRARY_ID</code> matches your existing{" "}
                  <code className="font-mono">BUNNY_STREAM_LIBRARY_ID</code>. Use a different Bunny Stream library ID to keep them separate.
                </span>
              </div>
            )}

            {connResult && (
              <div className="mt-2 flex items-center gap-1.5 text-xs">
                {connResult.reachable ? (
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                ) : (
                  <XCircle className="size-4 shrink-0 text-rose-500" />
                )}
                <span className={connResult.reachable ? "text-emerald-400" : "text-rose-400"}>
                  {connResult.message}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">Translated Catalog</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {stats
              ? (stats.totalCatalogMovies + stats.totalCatalogEpisodes).toLocaleString()
              : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {stats
              ? `${stats.totalCatalogMovies.toLocaleString()} movies · ${stats.totalCatalogEpisodes.toLocaleString()} episodes`
              : "Loading…"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-emerald-500">Ready on Bunny HLS</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-400">
            {stats ? stats.readyCount.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Streaming directly from your new Bunny CDN
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-amber-500">Fetching / Encoding</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-400">
            {stats ? stats.processingCount.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {stats && stats.failedCount > 0
              ? `${stats.failedCount} failed — click Sync Status to refresh`
              : "Click Sync Encoding Status to check completion"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">Not Yet Migrated</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {stats ? stats.notMirroredCount.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Still using external stream fallback
          </p>
        </div>
      </div>

      {/* Filter & Batch Actions Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["all", "All"],
                ["movies", "Movies"],
                ["episodes", "Episodes"],
                ["not_mirrored", "Not Migrated"],
                ["ready", "Ready HLS"],
                ["processing", "Processing"],
                ["failed", "Failed"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={filter === key ? "default" : "outline"}
                onClick={() => {
                  setFilter(key);
                  setPage(1);
                  setSelectedKeys(new Set());
                }}
              >
                {label}
              </Button>
            ))}
          </div>

          {selectedItems.length > 0 && (
            <Button
              size="sm"
              disabled={transferMutation.isPending || !cfg?.configured}
              onClick={() => transferMutation.mutate(selectedItems)}
            >
              {transferMutation.isPending ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <CloudUpload className="mr-1.5 size-4" />
              )}
              Transfer Selected ({selectedItems.length})
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setAppliedSearch(search.trim());
                  setPage(1);
                }
              }}
              placeholder="Search by title, series, VJ, catalog ID, or Bunny Video ID…"
              className="pl-9"
            />
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAppliedSearch(search.trim());
              setPage(1);
            }}
          >
            Search
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={dashboardQuery.isFetching}
            onClick={() => refreshDashboard()}
          >
            <RefreshCw className={`mr-1.5 size-4 ${dashboardQuery.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Catalog & Migration Table */}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="w-10 px-4 py-3">Sel</th>
              <th className="px-4 py-3">Title &amp; Type</th>
              <th className="px-4 py-3">Bunny Stream Status</th>
              <th className="px-4 py-3">Bunny Video</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {dashboardQuery.isLoading ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  Loading translated catalog…
                </td>
              </tr>
            ) : !data?.items.length ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  No catalog titles match this filter.
                </td>
              </tr>
            ) : (
              data.items.map((item) => {
                const key = itemKey(item);
                const badge = mirrorStatusBadge(item.mirror?.status);
                const isSelected = selectedKeys.has(key);
                return (
                  <tr key={key} className="hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleSelect(item)}
                        aria-label={`Select ${item.title}`}
                      />
                    </td>
                    <td className="max-w-sm px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="shrink-0 text-[10px] uppercase">
                          {item.mediaType === "movie"
                            ? "Movie"
                            : `S${String(item.seasonNumber ?? 1).padStart(2, "0")}E${String(item.episodeNumber ?? 1).padStart(2, "0")}`}
                        </Badge>
                        <span className="truncate font-medium text-foreground">
                          {item.seriesTitle ? `${item.seriesTitle} — ${item.title}` : item.title}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        ID #{item.externalId}
                        {item.vjName ? ` · ${item.vjName}` : ""}
                        {item.releaseYear ? ` · ${item.releaseYear}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                        {item.mirror &&
                          item.mirror.status !== "ready" &&
                          item.mirror.status !== "failed" && (
                            <span className="font-mono text-xs text-muted-foreground">
                              {item.mirror.encodeProgress}%
                            </span>
                          )}
                        {item.mirror?.availableResolutions && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {item.mirror.availableResolutions}
                          </span>
                        )}
                      </div>
                      {item.mirror?.lastError && (
                        <p className="mt-1 text-xs text-rose-400">{item.mirror.lastError}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {item.mirror ? (
                        <div className="space-y-0.5 font-mono text-xs">
                          <div className="text-foreground">{item.mirror.bunnyVideoId}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Lib #{item.mirror.bunnyLibraryId}
                            {item.mirror.bunnyCdnHostname ? ` · ${item.mirror.bunnyCdnHostname}` : ""}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant={item.mirror?.status === "ready" ? "outline" : "default"}
                          disabled={transferMutation.isPending || !cfg?.configured}
                          onClick={() =>
                            transferMutation.mutate([
                              { externalId: item.externalId, mediaType: item.mediaType },
                            ])
                          }
                        >
                          <CloudUpload className="mr-1 size-3.5" />
                          {item.mirror ? "Re-fetch" : "Send to Bunny"}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openLinkDialog(item)}
                        >
                          <Link2 className="mr-1 size-3.5" />
                          Link ID
                        </Button>
                        {item.mirror && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setUnlinkTarget(item);
                              setAlsoDeleteFromBunny(false);
                            }}
                          >
                            <Unlink className="size-3.5 text-rose-400" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {data && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <span>
              Showing {data.totalFiltered === 0 ? 0 : (data.page - 1) * data.pageSize + 1}–
              {Math.min(data.page * data.pageSize, data.totalFiltered)} of{" "}
              {data.totalFiltered.toLocaleString()} titles
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="font-mono">
                {page} / {totalPages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Link Existing Bunny Video Dialog */}
      <Dialog open={Boolean(linkTarget)} onOpenChange={(open) => !open && setLinkTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Play className="size-4 text-primary" />
              Link Dedicated Bunny Stream Video
            </DialogTitle>
            <DialogDescription>
              {linkTarget?.seriesTitle
                ? `${linkTarget.seriesTitle} — ${linkTarget.title}`
                : linkTarget?.title}{" "}
              (#{linkTarget?.externalId})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="bunny-mirror-video-id">Bunny Video GUID</Label>
              <Input
                id="bunny-mirror-video-id"
                value={manualVideoId}
                onChange={(e) => setManualVideoId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bunny-mirror-lib-id">
                Bunny Library ID (defaults to BUNNY_MIRROR_LIBRARY_ID)
              </Label>
              <Input
                id="bunny-mirror-lib-id"
                value={manualLibraryId}
                onChange={(e) => setManualLibraryId(e.target.value)}
                placeholder={cfg?.libraryId ?? "e.g. 412345"}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bunny-mirror-cdn">
                Pull Zone CDN Hostname (optional — enables direct HLS + PiP)
              </Label>
              <Input
                id="bunny-mirror-cdn"
                value={manualCdnHostname}
                onChange={(e) => setManualCdnHostname(e.target.value)}
                placeholder={cfg?.cdnHostname ?? "vz-xxxxxxxx-xxx.b-cdn.net"}
                className="font-mono text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={linkMutation.isPending || !manualVideoId.trim()}
              onClick={() => {
                if (!linkTarget) return;
                linkMutation.mutate({
                  externalId: linkTarget.externalId,
                  mediaType: linkTarget.mediaType,
                  bunnyVideoId: manualVideoId.trim(),
                  ...(manualLibraryId.trim() ? { bunnyLibraryId: manualLibraryId.trim() } : {}),
                  ...(manualCdnHostname.trim() ? { bunnyCdnHostname: manualCdnHostname.trim() } : {}),
                });
              }}
            >
              {linkMutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Save Mirror Link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unlink / Delete Mirror Dialog */}
      <Dialog open={Boolean(unlinkTarget)} onOpenChange={(open) => !open && setUnlinkTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="size-4 text-rose-400" />
              Unlink Bunny Stream Mirror
            </DialogTitle>
            <DialogDescription>
              Remove the Bunny Stream mapping for {unlinkTarget?.title} (#{unlinkTarget?.externalId}).
              Viewers will automatically fall back to the external stream.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div>
              <p className="text-sm font-medium">Also delete video file from Bunny Stream</p>
              <p className="text-xs text-muted-foreground">
                Permanently deletes the transcoded video inside library #{unlinkTarget?.mirror?.bunnyLibraryId}.
              </p>
            </div>
            <Switch checked={alsoDeleteFromBunny} onCheckedChange={setAlsoDeleteFromBunny} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnlinkTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (!unlinkTarget) return;
                deleteMutation.mutate({
                  externalId: unlinkTarget.externalId,
                  mediaType: unlinkTarget.mediaType,
                  deleteFromBunny: alsoDeleteFromBunny,
                });
              }}
            >
              {deleteMutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Unlink Mirror
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
