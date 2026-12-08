import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Database,
  Film,
  FolderTree,
  HardDrive,
  Link2,
  ListVideo,
  Mic2,
  Radio,
  RefreshCw,
  Search,
  ServerCrash,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  getMunowatchAdminDashboard,
  repairMunowatchYearsFn,
  triggerMunowatchSyncFn,
  updateMunowatchBaseUrlFn,
} from "@/lib/munowatch.functions";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/_authenticated/admin/munowatch")({
  component: AdminMunowatch,
});

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "success"
      ? "bg-success/15 text-success"
      : status === "partial"
        ? "bg-warning/15 text-warning"
        : status === "running"
          ? "bg-primary/15 text-primary"
          : "bg-destructive/15 text-destructive";
  return <Badge className={cls}>{status}</Badge>;
}

function sanitizeErrorText(msg: string | null | undefined): string {
  if (!msg) return "—";
  if (/<html\b|<head\b|<!doctype/i.test(msg)) {
    const statusMatch = /\((\d{3})\)/.exec(msg);
    const endpointMatch = /on\s+(\/[^\s:]+)/i.exec(msg);
    const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(msg);
    const status = statusMatch?.[1] ?? "404";
    const endpoint = endpointMatch?.[1] ?? "/dashboard";
    const title = titleMatch?.[1]?.trim() ? ` (${titleMatch[1].trim()})` : "";
    return `Upstream returned HTTP ${status}${title} HTML on ${endpoint} — proxy service offline or moved.`;
  }
  return msg;
}

function AdminMunowatch() {
  const qc = useQueryClient();
  const fetchDash = useServerFn(getMunowatchAdminDashboard);
  const runSync = useServerFn(triggerMunowatchSyncFn);
  const runRepairYears = useServerFn(repairMunowatchYearsFn);
  const saveBaseUrl = useServerFn(updateMunowatchBaseUrlFn);

  const [customQuery, setCustomQuery] = useState("");
  const [seriesCodeInput, setSeriesCodeInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("");

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["admin-munowatch"],
    queryFn: () => fetchDash(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const baseUrlMut = useMutation({
    mutationFn: (nextUrl: string | null) => saveBaseUrl({ data: { baseUrl: nextUrl } }),
    onSuccess: (res) => {
      setBaseUrlInput("");
      if (res.diagnostics.reachable) {
        toast.success(`Connected to Munowatch upstream: ${res.baseUrl}`);
      } else {
        toast.warning(
          `Saved ${res.baseUrl}, but /dashboard is still unreachable: ${sanitizeErrorText(res.diagnostics.offlineReason)}`,
        );
      }
      qc.invalidateQueries({ queryKey: ["admin-munowatch"] });
      qc.invalidateQueries({ queryKey: ["munowatch-public-showcase"] });
    },
    onError: (e: Error) => toast.error(sanitizeErrorText(e.message)),
  });

  const syncMut = useMutation({
    mutationFn: (opts?: {
      discoverViaSearch?: boolean;
      includeSeriesDetails?: boolean;
      searchQuery?: string;
      seriesCode?: string;
    }) => runSync({ data: opts }),
    onSuccess: (res) => {
      if ("episodesSynced" in res && !("moviesSynced" in res)) {
        if (res.ok) {
          toast.success(`Imported series (${res.episodesSynced} episodes synced).`);
        } else {
          toast.error(res.error || "Failed importing series.");
        }
      } else if ("moviesSynced" in res) {
        if (res.status === "failed") {
          toast.error(sanitizeErrorText(res.errors?.[0] || "Munowatch sync failed"));
        } else {
          toast.success(
            `Synced ${res.moviesSynced} movies, ${res.seriesSynced} series (${res.episodesSynced} episodes), ${res.newlyAdded} new.`,
          );
        }
      }
      qc.invalidateQueries({ queryKey: ["admin-munowatch"] });
      qc.invalidateQueries({ queryKey: ["munowatch-public-showcase"] });
      qc.invalidateQueries({ queryKey: ["movies"] });
      qc.invalidateQueries({ queryKey: ["series"] });
    },
    onError: (e: Error) => toast.error(sanitizeErrorText(e.message)),
  });

  const repairYearsMut = useMutation({
    mutationFn: (opts?: { limit?: number; forceRecheck?: boolean }) =>
      runRepairYears({ data: opts }),
    onSuccess: (res) => {
      const remainingNote =
        res.remainingCandidates > 0 ? ` (${res.remainingCandidates} remaining)` : "";
      toast.success(
        `Updated release years for ${res.moviesUpdated} movies, ${res.seriesUpdated} series, and ${res.seasonsUpdated} seasons${remainingNote}.`,
      );
      qc.invalidateQueries({ queryKey: ["admin-munowatch"] });
      qc.invalidateQueries({ queryKey: ["munowatch-public-showcase"] });
      qc.invalidateQueries({ queryKey: ["movies"] });
      qc.invalidateQueries({ queryKey: ["series"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <Spinner />;

  if (isError || !data?.analytics || !data?.diagnostics) {
    const msg =
      error instanceof Error ? error.message : "Could not load Munowatch admin dashboard.";
    return (
      <div className="space-y-4">
        <h1 className="text-3xl sm:text-5xl">Munowatch Integration</h1>
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-5 text-sm">
          <div className="flex items-start gap-3">
            <ServerCrash className="mt-0.5 size-5 shrink-0 text-destructive" />
            <div>
              <p className="font-semibold text-foreground">Unable to load Munowatch status</p>
              <p className="mt-1 text-muted-foreground">{msg}</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={isFetching ? "animate-spin" : ""} /> Retry
          </Button>
        </div>
      </div>
    );
  }

  const { analytics, diagnostics } = data;
  const { today, totals, vjs, sections, scheduler, logs } = analytics;
  const lastLog = logs[0];

  return (
    <div className="space-y-6">
      {/* Header & Sync Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl sm:text-5xl">Munowatch Auto-Sync</h1>
          <p className="text-sm text-muted-foreground">
            Manage automatic Munowatch syncing, today&apos;s ingestion stats, VJ &amp; section
            indexes, and upstream endpoint health.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={isFetching ? "animate-spin" : ""} /> Check Status
          </Button>
          <Button
            variant="secondary"
            disabled={repairYearsMut.isPending || syncMut.isPending}
            onClick={() => repairYearsMut.mutate({ limit: 350 })}
          >
            <Calendar className={repairYearsMut.isPending ? "animate-pulse" : ""} />
            {repairYearsMut.isPending ? "Syncing Years…" : "Sync Release Years"}
          </Button>
          <Button
            variant="secondary"
            disabled={syncMut.isPending}
            onClick={() => syncMut.mutate({ discoverViaSearch: true, includeSeriesDetails: true })}
          >
            Deep Discovery Sync
          </Button>
          <Button
            variant="hero"
            disabled={syncMut.isPending}
            onClick={() => syncMut.mutate({ discoverViaSearch: false, includeSeriesDetails: true })}
          >
            <RefreshCw className={syncMut.isPending ? "animate-spin" : ""} />
            {syncMut.isPending ? "Syncing…" : "Sync Now"}
          </Button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Upstream Connection
            {diagnostics.reachable ? (
              <Wifi className="size-4 text-success" />
            ) : (
              <WifiOff className="size-4 text-destructive" />
            )}
          </div>
          <p className="mt-2 font-display text-3xl">
            {diagnostics.reachable
              ? "Connected"
              : diagnostics.quotaExceeded
                ? "Quota Empty"
                : diagnostics.authError
                  ? "Auth Required"
                  : "Unreachable"}
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {analytics.baseUrl} · API key{" "}
            {diagnostics.apiKeyConfigured ? "configured" : "not set"}
            {typeof diagnostics.quotaRemaining === "number"
              ? ` · ${diagnostics.quotaRemaining} reqs left`
              : ""}
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Auto-Updater Status
            <Radio className="size-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-3xl capitalize">
            {syncMut.isPending || scheduler.isSyncing ? "Syncing" : (lastLog?.status ?? "Active")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Every {scheduler.intervalMinutes} min ·{" "}
            {scheduler.lastSyncAt ? formatDateTime(scheduler.lastSyncAt) : "Initializing…"}
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Movies &amp; Series
            <Film className="size-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-4xl">
            {totals.munowatchMovies} / {totals.munowatchSeries}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {totals.munowatchEpisodes} episodes · {totals.estimatedTotalGb} GB
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Today&apos;s Ingestion
            <Activity className="size-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-4xl">{today.totalAddedToday}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {today.moviesAddedToday}m · {today.seriesAddedToday}s · {today.episodesAddedToday}ep ·{" "}
            {today.syncRunsToday} runs today
          </p>
        </div>
      </div>

      {/* Upstream Proxy Endpoint Configuration & Offline Diagnostic Banner */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = baseUrlInput.trim();
          if (!trimmed) return;
          baseUrlMut.mutate(trimmed);
        }}
        className={`rounded-2xl border p-5 ${
          diagnostics.reachable
            ? "border-border bg-surface"
            : "border-destructive/40 bg-destructive/10"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {diagnostics.reachable ? (
              <Link2 className="mt-0.5 size-5 shrink-0 text-primary" />
            ) : (
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" />
            )}
            <div className="min-w-0 space-y-1">
              <h2 className="text-lg font-semibold text-foreground">
                {diagnostics.reachable
                  ? "Upstream Proxy Endpoint"
                  : diagnostics.authError
                    ? diagnostics.apiKeyConfigured
                      ? "Munowatch API Key Rejected (HTTP 401)"
                      : "Munowatch API Key Required (HTTP 401)"
                    : "Munowatch Upstream Proxy Offline (HTTP 404 / Unreachable)"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {diagnostics.reachable ? (
                  <>
                    Active endpoint:{" "}
                    <code className="rounded bg-background px-1.5 py-0.5 text-foreground">
                      {analytics.baseUrl}
                    </code>
                    . Already-synced movies &amp; series continue working even if upstream changes.
                  </>
                ) : (
                  sanitizeErrorText(
                    diagnostics.offlineReason ??
                      `Active endpoint ${analytics.baseUrl} is unreachable on /dashboard. Point this to a working Munowatch proxy HTTPS URL or set MUNOWATCH_API_BASE_URL.`,
                  )
                )}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={baseUrlMut.isPending}
            onClick={() => baseUrlMut.mutate(null)}
          >
            Reset to Env Default
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Input
            type="url"
            value={baseUrlInput}
            onChange={(e) => setBaseUrlInput(e.target.value)}
            placeholder={`https://your-munowatch-proxy.example.com (current: ${analytics.baseUrl})`}
            className="min-w-[260px] flex-1 bg-background"
          />
          <Button
            type="submit"
            variant={diagnostics.reachable ? "secondary" : "hero"}
            disabled={baseUrlMut.isPending || !baseUrlInput.trim()}
          >
            {baseUrlMut.isPending ? "Testing…" : "Save & Test URL"}
          </Button>
        </div>
      </form>

      {/* Targeted Search / Series Code Importer */}
      <div className="grid gap-4 lg:grid-cols-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customQuery.trim()) return;
            syncMut.mutate({ searchQuery: customQuery.trim(), includeSeriesDetails: true });
          }}
          className="rounded-2xl border border-border bg-surface p-5"
        >
          <h2 className="mb-2 flex items-center gap-2 text-xl">
            <Search className="size-4 text-primary" /> Targeted Search Query Sync
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Query Munowatch <code className="rounded bg-background px-1">/search?q=...</code> and
            import all matching movies &amp; series immediately.
          </p>
          <div className="flex gap-2">
            <Input
              value={customQuery}
              onChange={(e) => setCustomQuery(e.target.value)}
              placeholder="e.g. Junior, Action, Silo…"
              className="bg-background"
            />
            <Button
              type="submit"
              variant="hero"
              disabled={syncMut.isPending || !customQuery.trim()}
            >
              Import Query
            </Button>
          </div>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!seriesCodeInput.trim()) return;
            syncMut.mutate({ seriesCode: seriesCodeInput.trim() });
          }}
          className="rounded-2xl border border-border bg-surface p-5"
        >
          <h2 className="mb-2 flex items-center gap-2 text-xl">
            <ListVideo className="size-4 text-primary" /> Import Series by Code / Slug
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Pull all seasons &amp; episodes from Munowatch{" "}
            <code className="rounded bg-background px-1">/series/&lt;series_code&gt;</code>.
          </p>
          <div className="flex gap-2">
            <Input
              value={seriesCodeInput}
              onChange={(e) => setSeriesCodeInput(e.target.value)}
              placeholder="e.g. silo, house-of-david…"
              className="bg-background"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={syncMut.isPending || !seriesCodeInput.trim()}
            >
              Import Series
            </Button>
          </div>
        </form>
      </div>

      {/* Scheduler Monitor & Upstream Diagnostics */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 flex items-center gap-2 text-xl sm:text-2xl">
            <CheckCircle2 className="size-5 text-primary" /> Auto-Updater &amp; Statistics
          </h2>
          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between gap-4 border-b border-border pb-2">
              <dt className="text-muted-foreground">Scheduler Loop</dt>
              <dd className="font-medium text-success">
                {scheduler.schedulerActive ? "Running in background" : "On-demand / Cron"}
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-border pb-2">
              <dt className="text-muted-foreground">Sync Interval</dt>
              <dd>{scheduler.intervalMinutes} minutes (+ /api/cron/munowatch-sync)</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-border pb-2">
              <dt className="text-muted-foreground">Next Estimated Sync</dt>
              <dd>
                {scheduler.nextEstimatedSyncAt
                  ? formatDateTime(scheduler.nextEstimatedSyncAt)
                  : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-border pb-2">
              <dt className="text-muted-foreground">Latest Upstream Timestamp</dt>
              <dd className="font-mono text-xs">{today.latestUpstreamTimestamp ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Updated Today</dt>
              <dd>{today.itemsUpdatedToday} titles</dd>
            </div>
          </dl>
        </div>

        <div className="min-w-0 rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 flex items-center gap-2 text-xl sm:text-2xl">
            <Database className="size-5 text-primary" /> Upstream Endpoints Audit
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="font-semibold text-foreground">
                /api/presets · /api/audit · /api/worker-code
              </p>
              <p className="mt-1 text-muted-foreground">
                Checked at {formatDateTime(diagnostics.checkedAt)} · Presets:{" "}
                {diagnostics.presets ? "Available" : "None"} · Audit:{" "}
                {diagnostics.audit ? "Available" : "None"} · Worker:{" "}
                {diagnostics.workerCode ? "Available" : "None"}
              </p>
            </div>
            {diagnostics.recentErrors.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No recent upstream HTTP errors recorded.
              </p>
            ) : (
              <ul className="max-h-44 space-y-2 overflow-y-auto">
                {diagnostics.recentErrors.map((err, idx) => (
                  <li
                    key={`${err.timestamp}-${idx}`}
                    className="rounded-lg border border-border bg-background p-2.5"
                  >
                    <div className="flex justify-between font-mono text-destructive">
                      <span>
                        {err.status > 0 ? `HTTP ${err.status}` : "Error"} · {err.endpoint}
                      </span>
                      <span className="text-muted-foreground">{formatDateTime(err.timestamp)}</span>
                    </div>
                    <p className="mt-1 text-foreground/85">{sanitizeErrorText(err.message)}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* VJ & Section Breakdown */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 flex items-center gap-2 text-xl">
            <Mic2 className="size-4 text-primary" /> Indexed VJs ({vjs.length})
          </h2>
          {vjs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No VJs indexed yet.</p>
          ) : (
            <div className="flex max-h-64 flex-wrap gap-2 overflow-y-auto">
              {vjs.map((v) => (
                <span
                  key={v.name}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                >
                  <strong className="text-foreground">VJ {v.name}</strong>
                  <span className="text-muted-foreground">
                    {v.movieCount}m / {v.seriesCount}s
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 flex items-center gap-2 text-xl">
            <FolderTree className="size-4 text-primary" /> Indexed Sections ({sections.length})
          </h2>
          {sections.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No sections indexed yet.
            </p>
          ) : (
            <div className="flex max-h-64 flex-wrap gap-2 overflow-y-auto">
              {sections.map((s) => (
                <span
                  key={s.slug}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                >
                  <strong className="text-foreground">{s.name}</strong>
                  <span className="text-muted-foreground">{s.count}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Synchronization History */}
      <div className="min-w-0 rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-4 flex items-center gap-2 text-xl sm:text-2xl">
          <Clock className="size-5 text-primary" /> Synchronization History
        </h2>
        {logs.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No sync runs logged yet. Click &ldquo;Sync Now&rdquo; to ingest from Munowatch.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-background text-left text-muted-foreground">
                <tr>
                  <th className="p-3">Started</th>
                  <th className="p-3">Trigger</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Movies</th>
                  <th className="p-3">Series</th>
                  <th className="p-3">Seasons</th>
                  <th className="p-3">Episodes</th>
                  <th className="p-3">Channels</th>
                  <th className="p-3">New</th>
                  <th className="p-3">Last Error</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-t border-border">
                    <td className="whitespace-nowrap p-3">{formatDateTime(l.started_at)}</td>
                    <td className="p-3 capitalize">{l.trigger_type}</td>
                    <td className="p-3">
                      <StatusPill status={l.status} />
                    </td>
                    <td className="p-3">{l.movies_synced}</td>
                    <td className="p-3">{l.series_synced}</td>
                    <td className="p-3">{l.seasons_synced}</td>
                    <td className="p-3">{l.episodes_synced}</td>
                    <td className="p-3">{l.channels_synced}</td>
                    <td className="p-3 font-semibold text-primary">{l.newly_added}</td>
                    <td
                      className="max-w-xs truncate p-3 text-xs text-muted-foreground"
                      title={l.last_error ? sanitizeErrorText(l.last_error) : undefined}
                    >
                      {sanitizeErrorText(l.last_error)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Footer note */}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <HardDrive className="size-3.5" />
        Streams and downloads are signed server-side and proxied via /api/munowatch/play without
        sending a Referer header to the upstream CDN.
      </p>
    </div>
  );
}
