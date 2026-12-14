import { useCallback, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Database,
  FileJson,
  HardDriveUpload,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Server,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getSoftwatchBackblazeDashboardFn,
  importSingleSoftwatchToBackblazeFn,
  runSoftwatchBackblazeBatchFn,
  syncSoftwatchBackblazeIndexFn,
  testSoftwatchBackblazeConnectionFn,
  type SoftwatchBackblazeFilter,
} from "@/lib/softwatch-backblaze.functions";
import type { BackblazeB2ConnectionTestResult } from "@/lib/backblaze-b2.server";

export const Route = createFileRoute("/_authenticated/admin/backblaze-mirror")({
  component: AdminBackblazeMirrorPage,
});

function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes ?? 0);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = n;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "Never";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function statusBadgeProps(status: string | undefined): {
  label: string;
  variant: "default" | "secondary" | "destructive" | "outline";
} {
  switch (status) {
    case "ready":
      return { label: "Backed Up", variant: "default" };
    case "uploading":
      return { label: "Uploading", variant: "secondary" };
    case "queued":
      return { label: "Queued", variant: "secondary" };
    case "failed":
      return { label: "Failed", variant: "destructive" };
    default:
      return { label: "Waiting", variant: "outline" };
  }
}

function stageLabel(stage: string): string {
  switch (stage) {
    case "enriching":
      return "Fetching full SoftWatch metadata";
    case "artwork":
      return "Mirroring poster & backdrop";
    case "streaming-video":
      return "Streaming video multipart to B2";
    case "metadata":
      return "Writing metadata.json";
    default:
      return "Processing";
  }
}

const FILTER_TABS: ReadonlyArray<{ id: SoftwatchBackblazeFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "ready", label: "Ready in B2" },
  { id: "uploading", label: "Uploading" },
  { id: "waiting", label: "Waiting" },
  { id: "failed", label: "Failed" },
  { id: "movies", label: "Movies" },
  { id: "episodes", label: "Episodes" },
];

function AdminBackblazeMirrorPage() {
  const qc = useQueryClient();
  const getDashboard = useServerFn(getSoftwatchBackblazeDashboardFn);
  const testConnection = useServerFn(testSoftwatchBackblazeConnectionFn);
  const runBatch = useServerFn(runSoftwatchBackblazeBatchFn);
  const importSingle = useServerFn(importSingleSoftwatchToBackblazeFn);
  const syncIndex = useServerFn(syncSoftwatchBackblazeIndexFn);

  const [filter, setFilter] = useState<SoftwatchBackblazeFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [connResult, setConnResult] = useState<BackblazeB2ConnectionTestResult | null>(null);
  const [importingRowKey, setImportingRowKey] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);

  const dashboardQuery = useQuery({
    queryKey: ["admin-backblaze-mirror", filter, appliedSearch, page],
    queryFn: () =>
      getDashboard({
        data: {
          filter,
          search: appliedSearch || undefined,
          page,
          pageSize: 25,
        },
      }),
    staleTime: 8_000,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const d = query.state.data;
      if (d?.autoStatus?.runningNow || d?.autoStatus?.activeUpload) {
        return 4_000;
      }
      if (d?.autoStatus?.enabled && (d.stats.uploadingCount > 0 || d.stats.waitingQueueCount > 0)) {
        return 20_000;
      }
      return false;
    },
  });

  const refreshDashboard = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-backblaze-mirror"] });
  }, [qc]);

  const testConnMutation = useMutation({
    mutationFn: () => testConnection(),
    onSuccess: (res) => {
      setConnResult(res);
      if (res.ok) {
        toast.success(`Connected to Backblaze B2 bucket "${res.bucketName}" (${res.latencyMs}ms).`);
      } else {
        toast.error(res.error || "Backblaze B2 connection failed.");
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Backblaze B2 connection test failed.");
    },
  });

  const runBatchMutation = useMutation({
    mutationFn: (opts?: { retryFailed?: boolean }) =>
      runBatch({
        data: {
          retryFailed: opts?.retryFailed ?? false,
        },
      }),
    onSuccess: (res) => {
      refreshDashboard();
      if (!res.ok) {
        toast.error(res.skippedReason || "Backblaze auto-import batch could not run.");
        return;
      }
      if (res.skippedReason) {
        toast.message(res.skippedReason);
        return;
      }
      toast.success(
        `Batch complete: ${res.importedCount} imported, ${res.adoptedCount} adopted, ${res.failedCount} failed (${formatBytes(res.bytesUploaded)}).`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Auto-import batch failed.");
    },
  });

  const syncIndexMutation = useMutation({
    mutationFn: () => syncIndex(),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`Published ${res.objectKey} with ${res.itemCount} titles.`);
      } else {
        toast.error(res.error || "Failed to publish catalog index.");
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Catalog index update failed.");
    },
  });

  const importSingleMutation = useMutation({
    mutationFn: async (params: {
      externalId: string;
      mediaType: "movie" | "episode";
      forceReimport?: boolean;
    }) => {
      setImportingRowKey(`${params.mediaType}:${params.externalId}`);
      return importSingle({
        data: {
          externalId: params.externalId,
          mediaType: params.mediaType,
          forceReimport: params.forceReimport ?? false,
        },
      });
    },
    onSuccess: (res) => {
      refreshDashboard();
      if (res.ok) {
        if (res.action === "skipped_duplicate") {
          toast.message(`"${res.title}" is already backed up in Backblaze B2.`);
        } else if (res.action === "adopted") {
          toast.success(`Adopted existing B2 video & updated metadata for "${res.title}".`);
        } else {
          toast.success(
            `Imported "${res.title}" (${formatBytes(res.bytesUploaded)}) + metadata to Backblaze B2.`,
          );
        }
      } else {
        toast.error(res.error || `Failed to import "${res.title}".`);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Import failed.");
    },
    onSettled: () => {
      setImportingRowKey(null);
    },
  });

  const data = dashboardQuery.data;
  const cfg = data?.config;
  const autoStatus = data?.autoStatus;
  const stats = data?.stats;
  const activeUpload = autoStatus?.activeUpload ?? null;
  const totalPages = data ? Math.max(1, Math.ceil(data.totalFiltered / data.pageSize)) : 1;
  const completionPct =
    stats && stats.totalUniqueTitles > 0
      ? Math.min(100, Math.round((stats.readyCount / stats.totalUniqueTitles) * 1000) / 10)
      : 0;

  const handleCopySql = useCallback(() => {
    if (!data?.setupSql) return;
    void navigator.clipboard.writeText(data.setupSql);
    toast.success("Copied table SQL to clipboard.");
  }, [data?.setupSql]);

  const handleSearchSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setAppliedSearch(searchInput.trim());
      setPage(1);
    },
    [searchInput],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
            <HardDriveUpload className="size-6 text-primary" />
            Backblaze B2 Backup
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Automatic SoftWatch full-movie streaming archive, artwork mirroring, and JSON metadata pipeline.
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
            disabled={!cfg?.configured || syncIndexMutation.isPending}
            onClick={() => syncIndexMutation.mutate()}
          >
            {syncIndexMutation.isPending ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <FileJson className="mr-1.5 size-4" />
            )}
            Publish Index
          </Button>
          <Button
            size="sm"
            disabled={!cfg?.configured || runBatchMutation.isPending || Boolean(autoStatus?.runningNow)}
            onClick={() => runBatchMutation.mutate({ retryFailed: false })}
          >
            {runBatchMutation.isPending || autoStatus?.runningNow ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <Play className="mr-1.5 size-4" />
            )}
            Run Auto-Import Batch
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={dashboardQuery.isFetching}
            onClick={refreshDashboard}
          >
            <RefreshCw className={`mr-1.5 size-4 ${dashboardQuery.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Configuration / Warning Notices */}
      {cfg && !cfg.configured && (
        <div className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            Backblaze B2 credentials are not configured
          </div>
          <p className="text-muted-foreground">
            Add server-side environment variables{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              {cfg.missingVars.join(", ") || "B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET_NAME"}
            </code>{" "}
            to start archiving SoftWatch movies automatically.
          </p>
        </div>
      )}

      {cfg?.credentialWarning && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3.5 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <span className="text-muted-foreground">{cfg.credentialWarning}</span>
        </div>
      )}

      {connResult && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3.5 text-sm ${
            connResult.ok
              ? "border-emerald-500/30 bg-emerald-500/5"
              : "border-destructive/40 bg-destructive/5"
          }`}
        >
          <div className="flex items-center gap-2">
            {connResult.ok ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
            ) : (
              <XCircle className="size-4 shrink-0 text-destructive" />
            )}
            <span>
              {connResult.ok
                ? `Connected to bucket ${connResult.bucketName} via ${connResult.transport ?? "s3"} (${connResult.objectCountSample} objects sampled in ${connResult.latencyMs}ms).`
                : connResult.error || "Connection check failed."}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setConnResult(null)}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Active Upload Progress Banner */}
      {activeUpload && (
        <div className="rounded-lg border border-primary/30 bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex items-center gap-2 font-medium">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span>
                Importing <span className="text-foreground">{activeUpload.title}</span>
              </span>
              <Badge variant="secondary" className="text-xs font-normal">
                {stageLabel(activeUpload.stage)}
              </Badge>
            </div>
            <div className="font-mono text-xs text-muted-foreground tabular-nums">
              {formatBytes(activeUpload.bytesUploaded)}
              {activeUpload.totalBytes ? ` / ${formatBytes(activeUpload.totalBytes)}` : ""} (
              {activeUpload.progressPct}%)
            </div>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-[width] duration-300"
              style={{ width: `${Math.min(100, Math.max(2, activeUpload.progressPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground">Ready in Backblaze B2</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tabular-nums">
              {stats ? stats.readyCount.toLocaleString() : "—"}
            </span>
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {completionPct}% of {stats ? stats.totalUniqueTitles.toLocaleString() : "—"}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${completionPct}%` }}
            />
          </div>
          <div className="mt-2 text-xs text-muted-foreground tabular-nums">
            {formatBytes(stats?.totalBytesBackedUp)} archived
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground">Queue & Catalog</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tabular-nums">
              {stats ? stats.waitingQueueCount.toLocaleString() : "—"}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {stats ? `${stats.failedCount} failed` : ""}
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>{stats ? `${stats.totalCatalogMovies.toLocaleString()} movies` : "—"}</span>
            <span>{stats ? `${stats.totalCatalogEpisodes.toLocaleString()} episodes` : "—"}</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground tabular-nums">
            {stats ? `${stats.duplicatesFiltered.toLocaleString()} duplicates deduplicated` : ""}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground">Full Metadata & Artwork</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tabular-nums">
              {stats ? stats.metadataBackedUpCount.toLocaleString() : "—"}
            </span>
            <span className="text-xs text-muted-foreground">metadata.json</span>
          </div>
          <div className="mt-2.5 flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1">
              <ImageIcon className="size-3.5" />
              {stats ? stats.postersBackedUpCount.toLocaleString() : 0} posters
            </span>
            <span className="inline-flex items-center gap-1">
              <Database className="size-3.5" />
              {autoStatus?.dbPersisted ? "Postgres synced" : "Memory store"}
            </span>
          </div>
          <div className="mt-1 truncate font-mono text-xs text-muted-foreground">
            {cfg?.bucketName ? `${cfg.bucketName}/${cfg.softwatchPrefix}/` : "No bucket configured"}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground">Pipeline & Playback</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-base font-semibold">
              {autoStatus?.enabled ? "Auto-Import Active" : "Manual Mode"}
            </span>
            <Badge variant={cfg?.playbackEnabled ? "default" : "outline"} className="text-xs">
              {cfg?.playbackEnabled ? "B2 Playback On" : "Archive Only"}
            </Badge>
          </div>
          <div className="mt-2.5 flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>Every {cfg?.intervalSeconds ?? 120}s</span>
            <span>Batch {cfg?.maxBatch ?? 2}</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Last tick: {formatRelativeTime(autoStatus?.lastRunAt)}
          </div>
        </div>
      </div>

      {/* Filters & Search Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setPage(1);
                }}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          {stats && stats.failedCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="ml-1 h-7 text-xs"
              disabled={!cfg?.configured || runBatchMutation.isPending}
              onClick={() => runBatchMutation.mutate({ retryFailed: true })}
            >
              Retry Failed Batch
            </Button>
          )}
        </div>

        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search title, series, VJ, ID..."
              className="h-9 pl-8 text-sm"
            />
          </div>
          <Button type="submit" variant="secondary" size="sm" className="h-9">
            Search
          </Button>
          {appliedSearch && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9"
              onClick={() => {
                setSearchInput("");
                setAppliedSearch("");
                setPage(1);
              }}
            >
              Clear
            </Button>
          )}
        </form>
      </div>

      {/* Catalog Backup Table */}
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                <th className="px-4 py-3">Title & Metadata</th>
                <th className="px-4 py-3">Backblaze Objects</th>
                <th className="px-4 py-3 text-right">Size</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {dashboardQuery.isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                    <Loader2 className="mx-auto mb-2 size-5 animate-spin" />
                    Loading SoftWatch catalog & Backblaze B2 status...
                  </td>
                </tr>
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                    No titles matched the current filter.
                  </td>
                </tr>
              ) : (
                data.items.map((item) => {
                  const rowKey = `${item.mediaType}:${item.externalId}`;
                  const badge = statusBadgeProps(item.mirror?.status);
                  const isImportingThis = importingRowKey === rowKey;
                  const isReady = item.mirror?.status === "ready";
                  return (
                    <tr key={rowKey} className="transition-colors hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-3">
                          {item.posterUrl ? (
                            <img
                              src={item.posterUrl}
                              alt=""
                              loading="lazy"
                              className="h-14 w-10 shrink-0 rounded border border-border object-cover"
                            />
                          ) : (
                            <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded border border-border bg-muted text-muted-foreground">
                              <ImageIcon className="size-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                              <span className="truncate">{item.title}</span>
                              <Badge variant="outline" className="text-[10px] uppercase">
                                {item.mediaType === "episode"
                                  ? `S${item.seasonNumber ?? 1}E${item.episodeNumber ?? 1}`
                                  : "Movie"}
                              </Badge>
                              {item.releaseYear && (
                                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                                  {item.releaseYear}
                                </span>
                              )}
                            </div>
                            {item.seriesTitle && item.mediaType === "episode" && (
                              <div className="truncate text-xs text-muted-foreground">
                                {item.seriesTitle}
                              </div>
                            )}
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              {item.vjName && <span>VJ: {item.vjName}</span>}
                              {item.quality && <span>{item.quality}</span>}
                              {item.genres.length > 0 && (
                                <span className="truncate">{item.genres.slice(0, 3).join(", ")}</span>
                              )}
                              <span className="font-mono text-[11px] opacity-70">#{item.externalId}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        {item.mirror ? (
                          <div className="space-y-1 text-xs">
                            <div
                              className="max-w-[260px] truncate font-mono text-[11px] text-foreground"
                              title={item.mirror.videoKey}
                            >
                              {item.mirror.videoKey}
                            </div>
                            <div className="flex items-center gap-2 text-muted-foreground">
                              <span>{item.mirror.metadataKey ? "metadata.json" : "No JSON"}</span>
                              <span>•</span>
                              <span>{item.mirror.posterKey ? "Poster" : "No poster"}</span>
                              {item.mirror.backdropKey && (
                                <>
                                  <span>•</span>
                                  <span>Backdrop</span>
                                </>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {item.hasHealthySourceUrl ? "Ready for B2 upload" : "Awaiting live URL resolve"}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {item.mirror && item.mirror.bytesUploaded > 0
                          ? formatBytes(item.mirror.bytesUploaded)
                          : item.reportedSize || "—"}
                      </td>

                      <td className="px-4 py-3">
                        <div className="space-y-1">
                          <Badge variant={badge.variant} className="text-xs">
                            {badge.label}
                            {item.mirror?.status === "uploading" && item.mirror.progressPct > 0
                              ? ` (${item.mirror.progressPct}%)`
                              : ""}
                          </Badge>
                          {item.mirror?.lastError && (
                            <div
                              className="max-w-[220px] truncate text-xs text-destructive"
                              title={item.mirror.lastError}
                            >
                              {item.mirror.lastError}
                            </div>
                          )}
                          {item.mirror?.updatedAt && (
                            <div className="text-[11px] text-muted-foreground">
                              {formatRelativeTime(item.mirror.updatedAt)}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <Button
                          variant={isReady ? "ghost" : "outline"}
                          size="sm"
                          className="h-8 text-xs"
                          disabled={
                            !cfg?.configured ||
                            isImportingThis ||
                            importSingleMutation.isPending
                          }
                          onClick={() =>
                            importSingleMutation.mutate({
                              externalId: item.externalId,
                              mediaType: item.mediaType,
                              forceReimport: isReady,
                            })
                          }
                        >
                          {isImportingThis ? (
                            <>
                              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                              Importing
                            </>
                          ) : isReady ? (
                            "Re-sync"
                          ) : item.mirror?.status === "failed" ? (
                            "Retry"
                          ) : (
                            "Import to B2"
                          )}
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Showing {data?.items.length ?? 0} of {data?.totalFiltered.toLocaleString() ?? 0} titles
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2"
              disabled={page <= 1 || dashboardQuery.isFetching}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="tabular-nums">
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2"
              disabled={page >= totalPages || dashboardQuery.isFetching}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Collapsible Setup & Cron Reference */}
      <div className="rounded-lg border border-border bg-card">
        <button
          type="button"
          onClick={() => setShowSetup((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium"
        >
          <span>Database Schema & External Cron Trigger Reference</span>
          {showSetup ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>

        {showSetup && (
          <div className="space-y-4 border-t border-border p-4 text-xs">
            <div className="space-y-1.5">
              <div className="font-medium text-foreground">External Cron Endpoint</div>
              <p className="text-muted-foreground">
                Trigger batches automatically on serverless deployments using your server{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono">CRON_SECRET</code>:
              </p>
              <pre className="overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-[11px]">
                {`curl -X POST "https://YOUR_DOMAIN/api/cron/backblaze-mirror?batch=2" \\\n  -H "Authorization: Bearer $CRON_SECRET"`}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">
                  Supabase / Postgres Table SQL (auto-created when DATABASE_URL is configured)
                </span>
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={handleCopySql}>
                  <Copy className="mr-1.5 size-3.5" />
                  Copy SQL
                </Button>
              </div>
              <pre className="max-h-56 overflow-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-[11px]">
                {data?.setupSql?.trim() ?? ""}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
