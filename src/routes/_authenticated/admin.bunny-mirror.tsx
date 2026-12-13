import { useCallback, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getBunnyMirrorDashboardFn,
  testBunnyMirrorConnectionFn,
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
      return { label: "Uploading / Processing", variant: "secondary" };
    case "queued":
      return { label: "Claimed in Queue", variant: "secondary" };
    case "failed":
      return { label: "Failed (Auto-Retry 6h)", variant: "destructive" };
    default:
      return { label: "Waiting in Auto-Queue", variant: "outline" };
  }
}

function AdminBunnyMirrorPage() {
  const qc = useQueryClient();
  const getDashboard = useServerFn(getBunnyMirrorDashboardFn);
  const testConnection = useServerFn(testBunnyMirrorConnectionFn);

  const [filter, setFilter] = useState<BunnyMirrorFilter>("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [connResult, setConnResult] = useState<BunnyMirrorConnectionStatus | null>(null);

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
    staleTime: 10_000,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const d = query.state.data;
      if (d?.autoStatus?.enabled && (d.stats.processingCount > 0 || d.stats.waitingQueueCount > 0)) {
        return 15_000;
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

  const data = dashboardQuery.data;
  const cfg = data?.config;
  const autoStatus = data?.autoStatus;
  const stats = data?.stats;
  const totalPages = data ? Math.max(1, Math.ceil(data.totalFiltered / data.pageSize)) : 1;
  const completionPct =
    stats && stats.totalUniqueTitles > 0
      ? Math.min(100, Math.round((stats.readyCount / stats.totalUniqueTitles) * 1000) / 10)
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <CloudUpload className="size-6 text-primary" />
            Automatic Bunny Stream Mirror
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Fully automatic background uploading and deduplication to your dedicated Bunny Stream library. No manual selection or uploads needed.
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
            disabled={dashboardQuery.isFetching}
            onClick={() => refreshDashboard()}
          >
            <RefreshCw className={`mr-1.5 size-4 ${dashboardQuery.isFetching ? "animate-spin" : ""}`} />
            Refresh Status
          </Button>
        </div>
      </div>

      {/* Automatic Self-Upload Status & Progress */}
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Zap className="size-4 text-primary" />
              <span className="text-sm font-semibold">100% Automatic Background Upload</span>
              {autoStatus?.enabled ? (
                <Badge variant="default">Active — Self-Uploading</Badge>
              ) : (
                <Badge variant="outline">Waiting for Library Secrets</Badge>
              )}
              {autoStatus?.playbackEnabled ? (
                <Badge variant="default">Live Playback: Bunny Stream HLS</Badge>
              ) : (
                <Badge variant="secondary">Live Playback: Backup Server (Uploading Only)</Badge>
              )}
              {autoStatus?.runningNow && (
                <Badge variant="secondary" className="gap-1">
                  <Loader2 className="size-3 animate-spin" />
                  Processing Cycle…
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Every unique movie and episode uploads itself automatically every{" "}
              <strong>{autoStatus?.intervalSeconds ?? 60}s</strong> (up to{" "}
              <strong>{autoStatus?.maxConcurrent ?? 6}</strong> concurrent Bunny encodings) and
              immediately when viewers press Play.{" "}
              {autoStatus?.playbackEnabled
                ? "Ready titles are actively streaming via Bunny Stream HLS."
                : "Viewers are streaming on the backup server for now while Bunny Stream uploads in the background. Set BUNNY_MIRROR_PLAYBACK_ENABLED=true when ready to switch."}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xl font-bold tabular-nums text-primary">{completionPct}%</p>
            <p className="text-[11px] text-muted-foreground">Ready HLS</p>
          </div>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-500"
            style={{ width: `${Math.max(completionPct, stats && stats.readyCount > 0 ? 1 : 0)}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 text-emerald-400">
            <ShieldCheck className="size-3.5" />
            Zero-Duplicate Guard Active
          </span>
          <span className="inline-flex items-center gap-1 text-sky-400">
            <ImageIcon className="size-3.5" />
            Auto Posters &amp; Full Metadata
            {cfg?.r2PosterMirrorEnabled ? " (Bunny + R2 CDN + DB)" : " (Bunny + DB)"}
            {stats && (stats.postersSyncedCount > 0 || stats.metadataSyncedCount > 0)
              ? ` · ${stats.postersSyncedCount.toLocaleString()} posters · ${stats.metadataSyncedCount.toLocaleString()} details`
              : ""}
          </span>
          {stats && stats.duplicatesFiltered > 0 && (
            <span>
              <strong>{stats.duplicatesFiltered.toLocaleString()}</strong> duplicate catalog entries filtered
            </span>
          )}
          {autoStatus && autoStatus.totalAdoptedExisting > 0 && (
            <span>
              <strong>{autoStatus.totalAdoptedExisting.toLocaleString()}</strong> existing Bunny videos reused
            </span>
          )}
          {autoStatus?.lastRunAt && autoStatus.lastResult && (
            <span>
              Last cycle ({new Date(autoStatus.lastRunAt).toLocaleTimeString()}):{" "}
              <strong>{autoStatus.lastResult.enqueuedCount}</strong> started ·{" "}
              <strong>{autoStatus.lastResult.syncedReady}</strong> newly ready ·{" "}
              <strong>{autoStatus.lastResult.postersSyncedCount ?? 0}</strong> posters ·{" "}
              <strong>{autoStatus.lastResult.metadataSyncedCount ?? 0}</strong> details ·{" "}
              <strong>{autoStatus.lastResult.activeEncodingCount}</strong> encoding now
            </span>
          )}
        </div>
      </div>

      {/* Dedicated Library Connection Banner */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">Dedicated Mirror Library</span>
            {cfg?.configured ? (
              <Badge variant="default">Connected</Badge>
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
                Token Signed
              </Badge>
            )}
          </div>

          {!cfg?.configured ? (
            <p className="text-xs text-muted-foreground">
              Add <code className="font-mono text-foreground">BUNNY_MIRROR_LIBRARY_ID</code>,{" "}
              <code className="font-mono text-foreground">BUNNY_MIRROR_API_KEY</code>, and{" "}
              <code className="font-mono text-foreground">BUNNY_MIRROR_CDN_HOSTNAME</code> (plus optional{" "}
              <code className="font-mono text-foreground">BUNNY_MIRROR_TOKEN_AUTH_KEY</code>) in server secrets. Automatic uploading starts immediately once saved—never touching your primary Bunny Stream library.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Isolated from your primary Bunny Stream library. Finished titles switch viewers to adaptive HLS automatically with full Picture-in-Picture support.
            </p>
          )}

          {cfg?.sharesPrimaryLibraryId && (
            <div className="mt-2 flex items-center gap-1.5 text-xs text-amber-400">
              <AlertTriangle className="size-4 shrink-0" />
              <span>
                Warning: <code className="font-mono">BUNNY_MIRROR_LIBRARY_ID</code> matches{" "}
                <code className="font-mono">BUNNY_STREAM_LIBRARY_ID</code>. Set a separate library ID to keep them independent.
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

      {/* KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">Unique Translated Titles</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {stats ? stats.totalUniqueTitles.toLocaleString() : "—"}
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
            Playing directly from your Bunny CDN
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-amber-500">Uploading / Encoding Now</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-400">
            {stats ? stats.processingCount.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {stats && stats.failedCount > 0
              ? `${stats.failedCount} failed (auto-retries after 6h)`
              : "Auto-syncs to Ready HLS when finished"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">Waiting in Auto-Queue</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {stats ? stats.waitingQueueCount.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Picked up automatically as slots open
          </p>
        </div>
      </div>

      {/* Filter & Search Toolbar (Read-Only Monitor) */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", "All Unique"],
              ["movies", "Movies"],
              ["episodes", "Episodes"],
              ["ready", "Ready HLS"],
              ["processing", "Uploading / Encoding"],
              ["waiting", "Waiting Auto-Queue"],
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
              }}
            >
              {label}
            </Button>
          ))}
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
        </div>
      </div>

      {/* Automatic Status Table */}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Title &amp; Type</th>
              <th className="px-4 py-3">Automatic Upload Status</th>
              <th className="px-4 py-3">Bunny Stream Video</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {dashboardQuery.isLoading ? (
              <tr>
                <td colSpan={3} className="px-4 py-10 text-center text-muted-foreground">
                  Loading automatic upload queue…
                </td>
              </tr>
            ) : !data?.items.length ? (
              <tr>
                <td colSpan={3} className="px-4 py-10 text-center text-muted-foreground">
                  No catalog titles match this filter.
                </td>
              </tr>
            ) : (
              data.items.map((item) => {
                const badge = mirrorStatusBadge(item.mirror?.status);
                const isPendingClaim = item.mirror?.bunnyVideoId.startsWith("pending:");
                return (
                  <tr key={`${item.mediaType}:${item.externalId}`} className="hover:bg-muted/20">
                    <td className="max-w-md px-4 py-3">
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
                      {item.mirror && !isPendingClaim ? (
                        <div className="space-y-0.5 font-mono text-xs">
                          <div className="text-foreground">{item.mirror.bunnyVideoId}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>
                              Lib #{item.mirror.bunnyLibraryId}
                              {item.mirror.bunnyCdnHostname ? ` · ${item.mirror.bunnyCdnHostname}` : ""}
                            </span>
                            {item.mirror.bunnyThumbnailSyncedAt && (
                              <span className="inline-flex items-center gap-0.5 font-sans text-emerald-400">
                                <ImageIcon className="size-3" />
                                Poster
                              </span>
                            )}
                            {item.mirror.bunnyMetadataSyncedAt && (
                              <span className="inline-flex items-center gap-0.5 font-sans text-sky-400">
                                Details synced
                              </span>
                            )}
                          </div>
                        </div>
                      ) : isPendingClaim ? (
                        <span className="text-xs text-muted-foreground">Sending to Bunny…</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">Queued automatically</span>
                      )}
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
              {data.totalFiltered.toLocaleString()} unique titles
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
    </div>
  );
}
