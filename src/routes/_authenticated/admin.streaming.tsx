import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  FileUp,
  Globe,
  History,
  Link2,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  Upload,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  batchVerifyStreamingUrlsFn,
  correctMoviePlaybackUrlFn,
  getStreamingDashboardFn,
  importMoviesLinksFileFn,
  resolvePlaybackFailureFn,
  verifyStreamingUrlFn,
} from "@/lib/direct-cdn.functions";
import type { StreamingAuditItem, StreamUrlVerificationResult } from "@/lib/direct-cdn.server";

export const Route = createFileRoute("/_authenticated/admin/streaming")({
  component: AdminStreamingPage,
});

type FilterMode =
  | "all"
  | "valid"
  | "missing"
  | "preview_only"
  | "invalid"
  | "duplicate"
  | "mismatch"
  | "matched";

function statusBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "valid":
      return "default";
    case "invalid":
    case "expired":
    case "unavailable":
      return "destructive";
    case "missing":
    case "preview_only":
      return "secondary";
    default:
      return "outline";
  }
}

function AdminStreamingPage() {
  const qc = useQueryClient();
  const getDashboard = useServerFn(getStreamingDashboardFn);
  const runImport = useServerFn(importMoviesLinksFileFn);
  const verifyUrl = useServerFn(verifyStreamingUrlFn);
  const batchVerify = useServerFn(batchVerifyStreamingUrlsFn);
  const correctUrl = useServerFn(correctMoviePlaybackUrlFn);
  const resolveFailure = useServerFn(resolvePlaybackFailureFn);

  const [filter, setFilter] = useState<FilterMode>("all");
  const [domainFilter, setDomainFilter] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);

  // Import panel state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadFilename, setUploadFilename] = useState("");
  const [uploadText, setUploadText] = useState("");
  const [dryRun, setDryRun] = useState(true);
  const [forceOverwrite, setForceOverwrite] = useState(false);

  // Live single-URL verification tester
  const [probeUrl, setProbeUrl] = useState("");
  const [probeResult, setProbeResult] = useState<StreamUrlVerificationResult | null>(null);

  // Manual URL correction modal
  const [editTarget, setEditTarget] = useState<{
    movieId: string | null;
    externalMovieId: string | null;
    title: string;
    currentUrl: string;
  } | null>(null);
  const [editNewUrl, setEditNewUrl] = useState("");
  const [editVerifyFirst, setEditVerifyFirst] = useState(true);

  const dashboardQuery = useQuery({
    queryKey: ["admin-streaming", filter, domainFilter, appliedSearch, page],
    queryFn: () =>
      getDashboard({
        data: {
          filter,
          domain: domainFilter || undefined,
          search: appliedSearch || undefined,
          page,
          pageSize: 25,
        },
      }),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const refreshDashboard = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-streaming"] });
  }, [qc]);

  const importMutation = useMutation({
    mutationFn: (payload: {
      useSuppliedFile?: boolean;
      filename?: string;
      content?: string;
      dryRun: boolean;
      forceOverwrite: boolean;
    }) => runImport({ data: payload }),
    onSuccess: (res) => {
      toast.success(
        res.status === "dry_run"
          ? `Dry run complete: ${res.parsedRecords.toLocaleString()} parsed, ${res.matchedCount.toLocaleString()} matched, ${res.updatedCount.toLocaleString()} ready to update.`
          : `Import complete: ${res.updatedCount.toLocaleString()} updated, ${res.skippedVerifiedCount.toLocaleString()} verified URLs preserved.`,
      );
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Import failed.");
    },
  });

  const verifyOneMutation = useMutation({
    mutationFn: (payload: { url: string; externalMovieId?: string | null }) =>
      verifyUrl({ data: payload }),
    onSuccess: (res) => {
      setProbeResult(res);
      if (res.ok) {
        toast.success(
          `Verified HTTP ${res.status} (${res.acceptsRanges ? "Range supported" : "No range"}, ${res.latencyMs}ms)`,
        );
      } else {
        toast.error(`Verification failed (${res.verificationStatus}): ${res.error ?? "Unavailable"}`);
      }
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Verification request failed.");
    },
  });

  const batchVerifyMutation = useMutation({
    mutationFn: (items: Array<{ url: string; externalMovieId?: string | null }>) =>
      batchVerify({ data: { items } }),
    onSuccess: (res) => {
      toast.success(`Checked ${res.checked} links: ${res.valid} valid, ${res.failed} failed.`);
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Batch verification failed.");
    },
  });

  const correctUrlMutation = useMutation({
    mutationFn: (payload: {
      movieId?: string | null;
      externalMovieId?: string | null;
      newUrl: string;
      verifyFirst: boolean;
    }) => correctUrl({ data: payload }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.message);
        setEditTarget(null);
        setEditNewUrl("");
        refreshDashboard();
      } else {
        toast.error(res.message);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to update playback URL.");
    },
  });

  const resolveFailureMutation = useMutation({
    mutationFn: (failureId: string) => resolveFailure({ data: { failureId } }),
    onSuccess: () => {
      toast.success("Playback failure marked as resolved.");
      refreshDashboard();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not resolve failure report.");
    },
  });

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error("File exceeds 15 MB limit.");
      return;
    }
    const text = await file.text();
    setUploadFilename(file.name);
    setUploadText(text);
    toast.info(`Loaded ${file.name} (${(file.size / 1024).toFixed(1)} KB) ready to import.`);
  };

  const openEditDialog = (item: {
    movieId: string | null;
    externalMovieId: string | null;
    title: string;
    currentUrl: string;
  }) => {
    setEditTarget(item);
    setEditNewUrl(item.currentUrl && item.currentUrl !== "NO_STREAM_URL" ? item.currentUrl : "");
    setEditVerifyFirst(true);
  };

  const data = dashboardQuery.data;
  const overview = data?.overview;
  const totalPages = data ? Math.max(1, Math.ceil(data.totalFiltered / data.pageSize)) : 1;

  const handleBatchVerifyVisible = () => {
    if (!data?.items.length) return;
    const targets = data.items
      .filter((item) => item.playbackUrl)
      .slice(0, 10)
      .map((item) => ({ url: item.playbackUrl!, externalMovieId: item.externalMovieId }));
    if (targets.length === 0) {
      toast.info("No playable URLs on this page to verify.");
      return;
    }
    batchVerifyMutation.mutate(targets);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Cloud className="size-6 text-primary" />
            Direct CDN Streaming Management
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage direct MP4/HLS CDN links from movieslinks.txt, inspect domain health, verify HTTP Range streaming, and fix broken URLs without proxying video bytes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={dashboardQuery.isFetching}
            onClick={() => refreshDashboard()}
          >
            <RefreshCw className={`mr-1.5 size-4 ${dashboardQuery.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            size="sm"
            disabled={importMutation.isPending}
            onClick={() =>
              importMutation.mutate({
                useSuppliedFile: true,
                dryRun: false,
                forceOverwrite: false,
              })
            }
          >
            {importMutation.isPending ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <Upload className="mr-1.5 size-4" />
            )}
            Sync Supplied movieslinks.txt
          </Button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">Total Imported Links</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {overview ? overview.totalImportedLinks.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {overview ? `${overview.matchedCatalogMovies.toLocaleString()} matched in catalog` : "Loading…"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-emerald-500">Valid Direct CDN Links</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-400">
            {overview ? overview.validDirectLinks.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {overview
              ? `${overview.directMp4Links.toLocaleString()} MP4 · ${overview.storageshareLinks.toLocaleString()} StorageShare · ${overview.hlsLinks} HLS`
              : "Loading…"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-amber-500">Missing / Preview / Invalid</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-400">
            {overview
              ? (
                  overview.missingUrls +
                  overview.previewPageUrls +
                  overview.invalidUrls
                ).toLocaleString()
              : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {overview
              ? `${overview.missingUrls} missing · ${overview.previewPageUrls} preview · ${overview.invalidUrls} invalid`
              : "Loading…"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-rose-500">Duplicates &amp; Failure Reports</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-rose-400">
            {overview
              ? `${overview.openFailureReports} open`
              : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {overview
              ? `${overview.duplicateIds} dup IDs · ${overview.duplicateUrls} shared URLs · ${overview.titleMismatches} title mismatches`
              : "Loading…"}
          </p>
        </div>
      </div>

      <Tabs defaultValue="links" className="space-y-4">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="links" className="gap-1.5">
            <Link2 className="size-3.5" />
            Link Audit &amp; Corrections
          </TabsTrigger>
          <TabsTrigger value="domains" className="gap-1.5">
            <Globe className="size-3.5" />
            CDN Domain Distribution
          </TabsTrigger>
          <TabsTrigger value="failures" className="gap-1.5">
            <ShieldAlert className="size-3.5" />
            Playback Failures ({overview?.openFailureReports ?? 0})
          </TabsTrigger>
          <TabsTrigger value="import" className="gap-1.5">
            <FileUp className="size-3.5" />
            Import &amp; Recheck Tools
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5">
            <History className="size-3.5" />
            Import History &amp; Logs
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Link Audit & Manual URL Correction */}
        <TabsContent value="links" className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["all", "All"],
                  ["valid", "Valid Direct"],
                  ["matched", "Matched Movies"],
                  ["missing", "Missing URLs"],
                  ["preview_only", "Preview Pages"],
                  ["invalid", "Invalid"],
                  ["duplicate", "Duplicates"],
                  ["mismatch", "Title Mismatches"],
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
                  placeholder="Search by movie ID, title, VJ, or CDN URL…"
                  className="pl-9"
                />
              </div>
              {domainFilter && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDomainFilter("");
                    setPage(1);
                  }}
                >
                  Domain: {domainFilter} ×
                </Button>
              )}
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
                disabled={batchVerifyMutation.isPending || !data?.items.length}
                onClick={handleBatchVerifyVisible}
              >
                {batchVerifyMutation.isPending ? (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 size-4" />
                )}
                Verify Top 10 Live
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Title &amp; VJ</th>
                  <th className="px-4 py-3">CDN Domain / URL</th>
                  <th className="px-4 py-3">Type / Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dashboardQuery.isLoading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                      Loading streaming links…
                    </td>
                  </tr>
                ) : !data?.items.length ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                      No streaming records match this filter.
                    </td>
                  </tr>
                ) : (
                  data.items.map((item: StreamingAuditItem) => (
                    <tr key={item.externalMovieId} className="hover:bg-muted/20">
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                        #{item.externalMovieId}
                        {item.movieId && (
                          <div className="mt-1">
                            <Badge variant="outline" className="text-[10px]">
                              Linked
                            </Badge>
                          </div>
                        )}
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <div className="font-medium text-foreground">{item.fileTitle}</div>
                        {item.titleMismatch && item.dbTitle && (
                          <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-400">
                            <AlertTriangle className="size-3 shrink-0" />
                            DB title: {item.dbTitle}
                          </div>
                        )}
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {item.vjName || "Unknown VJ"} · {item.category || "Uncategorized"}
                        </div>
                      </td>
                      <td className="max-w-sm px-4 py-3">
                        <div className="font-mono text-xs text-foreground">
                          {item.cdnDomain ?? "—"}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={item.rawUrl}>
                          {item.rawUrl}
                        </div>
                        {item.lastError && (
                          <div className="mt-0.5 text-[11px] text-rose-400">{item.lastError}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={statusBadgeVariant(item.verificationStatus)}>
                            {item.verificationStatus}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {item.urlKind}
                          </Badge>
                          {item.acceptsRanges === true && (
                            <Badge variant="secondary" className="text-[10px]">
                              206 Range
                            </Badge>
                          )}
                          {item.httpStatus && (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              HTTP {item.httpStatus}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          {item.playbackUrl && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={verifyOneMutation.isPending}
                              onClick={() =>
                                verifyOneMutation.mutate({
                                  url: item.playbackUrl!,
                                  externalMovieId: item.externalMovieId,
                                })
                              }
                            >
                              Recheck
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              openEditDialog({
                                movieId: item.movieId,
                                externalMovieId: item.externalMovieId,
                                title: item.dbTitle || item.fileTitle,
                                currentUrl: item.playbackUrl || item.rawUrl,
                              })
                            }
                          >
                            <Pencil className="mr-1 size-3.5" />
                            Edit URL
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {data && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span>
                  Showing {(data.page - 1) * data.pageSize + 1}–
                  {Math.min(data.page * data.pageSize, data.totalFiltered)} of{" "}
                  {data.totalFiltered.toLocaleString()} records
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
        </TabsContent>

        {/* TAB 2: CDN Domain Distribution */}
        <TabsContent value="domains" className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">CDN Domain Distribution</h2>
                <p className="text-xs text-muted-foreground">
                  Click any CDN host to filter the Link Audit table by that domain.
                </p>
              </div>
              <Server className="size-5 text-muted-foreground" />
            </div>

            <div className="space-y-3">
              {(data?.domainDistribution ?? []).map((entry) => (
                <button
                  key={entry.domain}
                  type="button"
                  onClick={() => {
                    setDomainFilter(entry.domain);
                    setFilter("all");
                    setPage(1);
                    toast.info(`Filtered Link Audit by ${entry.domain}`);
                  }}
                  className="block w-full rounded-lg border border-border/60 bg-background/40 p-3 text-left transition hover:border-primary/60"
                >
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-mono font-medium">{entry.domain}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {entry.count.toLocaleString()} links ({entry.percent}%) ·{" "}
                      {entry.playableCount.toLocaleString()} playable
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${Math.min(100, Math.max(1.5, entry.percent * 2.5))}%` }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </div>

          {data && data.duplicateUrls.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Copy className="size-4 text-amber-400" />
                Shared / Duplicate Stream URLs ({data.duplicateUrls.length} sample groups)
              </h3>
              <div className="mt-3 divide-y divide-border text-xs">
                {data.duplicateUrls.slice(0, 15).map((dup) => (
                  <div key={dup.url} className="py-2">
                    <div className="truncate font-mono text-foreground">{dup.url}</div>
                    <div className="mt-0.5 text-muted-foreground">
                      IDs: {dup.externalMovieIds.join(", ")} · Titles: {dup.titles.join(" / ")}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </TabsContent>

        {/* TAB 3: Playback Failure Reports */}
        <TabsContent value="failures" className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-base font-semibold">Reported Playback Failures</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Captured automatically from web, mobile browser, and Android players when a direct CDN URL expires, fails range reads, or returns media errors.
            </p>

            {!data?.failureReports.length ? (
              <div className="mt-6 flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-10 text-center">
                <CheckCircle2 className="size-8 text-emerald-500" />
                <p className="mt-2 text-sm font-medium">No playback failures reported</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Direct CDN playback errors reported by user devices will appear here with instant recheck &amp; URL correction actions.
                </p>
              </div>
            ) : (
              <div className="mt-4 divide-y divide-border">
                {data.failureReports.map((rep) => (
                  <div
                    key={rep.id}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{rep.title || "Untitled movie"}</span>
                        <Badge variant={rep.resolved ? "secondary" : "destructive"}>
                          {rep.resolved ? "resolved" : rep.errorCode}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {rep.platform} · {rep.networkType}
                        </Badge>
                      </div>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {rep.playbackUrl}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {rep.errorMessage || "Stream playback failed"} · Position {rep.positionSeconds}s ·{" "}
                        {new Date(rep.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={verifyOneMutation.isPending}
                        onClick={() =>
                          verifyOneMutation.mutate({
                            url: rep.playbackUrl,
                            externalMovieId: rep.externalMovieId,
                          })
                        }
                      >
                        Recheck
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          openEditDialog({
                            movieId: rep.movieId,
                            externalMovieId: rep.externalMovieId,
                            title: rep.title || "Movie",
                            currentUrl: rep.playbackUrl,
                          })
                        }
                      >
                        Fix URL
                      </Button>
                      {!rep.resolved && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={resolveFailureMutation.isPending}
                          onClick={() => resolveFailureMutation.mutate(rep.id)}
                        >
                          Resolve
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        {/* TAB 4: Import Additional Files & Live URL Recheck Tester */}
        <TabsContent value="import" className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-border bg-card p-5">
            <div>
              <h2 className="text-base font-semibold">Import Movie Links File</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Upload or paste additional <code className="font-mono">movieslinks.txt</code> files
                (<code className="font-mono">ID | Title | VJ | Category | URL</code>). Matches by
                stable movie ID, never duplicates movies, and preserves valid existing URLs unless
                override is enabled.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,text/plain"
                className="hidden"
                onChange={(e) => void handleFileChange(e)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileUp className="mr-1.5 size-4" />
                Choose .txt File
              </Button>
              {uploadFilename && (
                <span className="font-mono text-xs text-muted-foreground">{uploadFilename}</span>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="links-paste">Or paste pipe-delimited link rows</Label>
              <Textarea
                id="links-paste"
                rows={6}
                value={uploadText}
                onChange={(e) => setUploadText(e.target.value)}
                placeholder="83214 | Love Better Than Immortality 20 | VJ Little T | Series & Action | https://munotech2.b-cdn.net/..."
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Dry Run Preview</p>
                  <p className="text-xs text-muted-foreground">
                    Audit matches, duplicates, and mismatches without writing to the database.
                  </p>
                </div>
                <Switch checked={dryRun} onCheckedChange={setDryRun} />
              </div>
              <div className="flex items-center justify-between pt-2">
                <div>
                  <p className="text-sm font-medium">Force Overwrite Valid Existing URLs</p>
                  <p className="text-xs text-muted-foreground">
                    Off by default so verified working URLs are never overwritten accidentally.
                  </p>
                </div>
                <Switch checked={forceOverwrite} onCheckedChange={setForceOverwrite} />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                disabled={importMutation.isPending || !uploadText.trim()}
                onClick={() =>
                  importMutation.mutate({
                    filename: uploadFilename || "pasted_movieslinks.txt",
                    content: uploadText,
                    dryRun,
                    forceOverwrite,
                  })
                }
              >
                {importMutation.isPending ? (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 size-4" />
                )}
                {dryRun ? "Run Dry-Run Audit" : "Import Links Now"}
              </Button>
              <Button
                variant="outline"
                disabled={importMutation.isPending}
                onClick={() =>
                  importMutation.mutate({
                    useSuppliedFile: true,
                    dryRun,
                    forceOverwrite,
                  })
                }
              >
                {dryRun ? "Dry-Run Supplied File" : "Import Supplied File"}
              </Button>
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-border bg-card p-5">
            <div>
              <h2 className="text-base font-semibold">Live HTTP Range &amp; CDN URL Verifier</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Tests any public CDN URL with a <code className="font-mono">Range: bytes=0-1023</code>{" "}
                request to confirm HTTP 206 byte-range streaming, content type, file size, and latency.
              </p>
            </div>

            <div className="flex gap-2">
              <Input
                value={probeUrl}
                onChange={(e) => setProbeUrl(e.target.value)}
                placeholder="https://munotech2.b-cdn.net/.../movie.mp4"
                className="font-mono text-xs"
              />
              <Button
                disabled={verifyOneMutation.isPending || !probeUrl.trim()}
                onClick={() => verifyOneMutation.mutate({ url: probeUrl.trim() })}
              >
                {verifyOneMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  "Verify"
                )}
              </Button>
            </div>

            {probeResult && (
              <div className="space-y-2 rounded-lg border border-border bg-background/60 p-4 text-xs">
                <div className="flex items-center gap-2">
                  {probeResult.ok ? (
                    <CheckCircle2 className="size-4 text-emerald-500" />
                  ) : (
                    <XCircle className="size-4 text-rose-500" />
                  )}
                  <span className="font-semibold uppercase">{probeResult.verificationStatus}</span>
                  {probeResult.status && (
                    <Badge variant="outline">HTTP {probeResult.status}</Badge>
                  )}
                  <Badge variant={probeResult.acceptsRanges ? "default" : "secondary"}>
                    {probeResult.acceptsRanges ? "Byte-Range Supported" : "No Byte-Range"}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-muted-foreground">
                  <div>
                    Content-Type: <span className="font-mono text-foreground">{probeResult.contentType ?? "—"}</span>
                  </div>
                  <div>
                    Latency: <span className="font-mono text-foreground">{probeResult.latencyMs} ms</span>
                  </div>
                  <div>
                    File Size:{" "}
                    <span className="font-mono text-foreground">
                      {probeResult.contentLength
                        ? `${(probeResult.contentLength / (1024 * 1024)).toFixed(1)} MB`
                        : "—"}
                    </span>
                  </div>
                  {probeResult.error && (
                    <div className="col-span-2 text-rose-400">Error: {probeResult.error}</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </TabsContent>

        {/* TAB 5: Import History & Error Logs */}
        <TabsContent value="history" className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-base font-semibold">Import History &amp; Audit Logs</h2>
            {!data?.importRuns.length ? (
              <p className="mt-4 text-sm text-muted-foreground">
                No import runs logged yet. Click &ldquo;Sync Supplied movieslinks.txt&rdquo; above to run your first ID-matched database sync.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {data.importRuns.map((run) => (
                  <div key={run.id} className="rounded-lg border border-border p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold">{run.filename}</span>
                        <Badge variant={run.status === "completed" ? "default" : "secondary"}>
                          {run.status}
                        </Badge>
                      </div>
                      <span className="text-muted-foreground">
                        {new Date(run.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div>Parsed: <strong>{run.parsedRecords.toLocaleString()}</strong></div>
                      <div>Matched: <strong>{run.matchedCount.toLocaleString()}</strong></div>
                      <div>Updated: <strong>{run.updatedCount.toLocaleString()}</strong></div>
                      <div>Preserved Valid: <strong>{run.skippedVerifiedCount.toLocaleString()}</strong></div>
                      <div>Missing URLs: <strong>{run.missingUrlCount.toLocaleString()}</strong></div>
                      <div>Preview Pages: <strong>{run.previewUrlCount.toLocaleString()}</strong></div>
                      <div>Invalid URLs: <strong>{run.invalidUrlCount.toLocaleString()}</strong></div>
                      <div>Title Mismatches: <strong>{run.titleMismatchCount.toLocaleString()}</strong></div>
                    </div>

                    {run.errorLogs.length > 0 && (
                      <div className="mt-3 rounded bg-muted/40 p-2.5">
                        <p className="font-medium text-muted-foreground">
                          Error &amp; Skip Log ({run.errorLogs.length} entries shown)
                        </p>
                        <ul className="mt-1 max-h-36 space-y-1 overflow-y-auto font-mono text-[11px] text-muted-foreground">
                          {run.errorLogs.slice(0, 20).map((e, idx) => (
                            <li key={idx}>
                              {e.lineNumber ? `Line ${e.lineNumber}: ` : ""}
                              {e.externalMovieId ? `#${e.externalMovieId} — ` : ""}
                              {e.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Manual URL Correction Dialog */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Correct Direct CDN Playback URL</DialogTitle>
            <DialogDescription>
              {editTarget?.title} {editTarget?.externalMovieId ? `(#${editTarget.externalMovieId})` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="manual-url">Authorized Direct CDN URL (MP4 / HLS / Supported Provider)</Label>
              <Input
                id="manual-url"
                value={editNewUrl}
                onChange={(e) => setEditNewUrl(e.target.value)}
                placeholder="https://munotech2.b-cdn.net/.../movie.mp4"
                className="font-mono text-xs"
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium">Verify live HTTP Range before saving</p>
                <p className="text-xs text-muted-foreground">
                  Confirms the CDN returns valid video media before replacing the existing link.
                </p>
              </div>
              <Switch checked={editVerifyFirst} onCheckedChange={setEditVerifyFirst} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={correctUrlMutation.isPending || !editNewUrl.trim()}
              onClick={() => {
                if (!editTarget) return;
                correctUrlMutation.mutate({
                  movieId: editTarget.movieId,
                  externalMovieId: editTarget.externalMovieId,
                  newUrl: editNewUrl.trim(),
                  verifyFirst: editVerifyFirst,
                });
              }}
            >
              {correctUrlMutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Save Verified URL
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
