import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Film,
  Globe,
  ListVideo,
  RefreshCw,
  ServerCrash,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  getYocinemaDashboard,
  purgeAndResyncYocinemaCatalog,
  triggerYocinemaSync,
} from "@/lib/yocinema.functions";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/_authenticated/admin/yocinema")({
  component: AdminYocinema,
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

function AdminYocinema() {
  const qc = useQueryClient();
  const fetchDash = useServerFn(getYocinemaDashboard);
  const runSync = useServerFn(triggerYocinemaSync);
  const runPurgeResync = useServerFn(purgeAndResyncYocinemaCatalog);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);
  const [includeSeriesOnPurge, setIncludeSeriesOnPurge] = useState(false);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["admin-yocinema"],
    queryFn: () => fetchDash(),
    refetchInterval: (query) => {
      const d = query.state.data;
      const latest = Array.isArray(d?.logs) ? (d.logs[0] as { status?: string } | undefined) : undefined;
      return d?.syncRunning || latest?.status === "running" ? 3000 : 15000;
    },
  });

  const syncMut = useMutation({
    mutationFn: (opts?: { maxPages?: number; mode?: "incremental" | "full" }) =>
      runSync({ data: opts }),
    onSuccess: (res) => {
      if (!res || typeof res !== "object" || !("status" in res)) {
        toast.error("Unexpected response from synchronization server function.");
        return;
      }
      if (res.status === "failed") {
        toast.error(res.errors?.[0] || "Synchronization failed");
      } else if (res.status === "started") {
        const alreadyRunning = "alreadyRunning" in res && res.alreadyRunning;
        toast.success(
          alreadyRunning
            ? "A YOCINEMA sync is already running in the background."
            : "YOCINEMA catalogue sync started in the background. Progress will update live below.",
        );
      } else {
        toast.success(
          `Synced ${res.moviesSynced} movies, ${res.seriesSynced} series (${res.seasonsSynced} seasons, ${res.episodesSynced} episodes), ${res.newlyAdded} new.`,
        );
      }
      qc.invalidateQueries({ queryKey: ["admin-yocinema"] });
      qc.invalidateQueries({ queryKey: ["movies"] });
      qc.invalidateQueries({ queryKey: ["series"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const purgeMut = useMutation({
    mutationFn: (includeSeries: boolean) => runPurgeResync({ data: { includeSeries } }),
    onSuccess: (res) => {
      setConfirmPurgeOpen(false);
      if (!res || typeof res !== "object" || !("ok" in res)) {
        toast.error("Unexpected response while resetting movies.");
        return;
      }
      if (!res.ok) {
        toast.error(res.errors?.[0] || "Failed to delete movies and start re-sync.");
        return;
      }
      const seriesNote = res.deletedSeries > 0 ? ` and ${res.deletedSeries} series` : "";
      toast.success(
        `Removed ${res.deletedMovies} movies${seriesNote}. Full YOCINEMA re-sync is now running in the background.`,
      );
      qc.invalidateQueries({ queryKey: ["admin-yocinema"] });
      qc.invalidateQueries({ queryKey: ["admin-movie-sources"] });
      qc.invalidateQueries({ queryKey: ["movies"] });
      qc.invalidateQueries({ queryKey: ["series"] });
    },
    onError: (e: Error) => {
      setConfirmPurgeOpen(false);
      toast.error(e.message);
    },
  });

  if (isLoading) return <Spinner />;

  const validDashboard =
    data != null &&
    typeof data === "object" &&
    "connection" in data &&
    data.connection != null &&
    "counts" in data &&
    data.counts != null &&
    "telemetry" in data &&
    data.telemetry != null &&
    Array.isArray(data.logs);

  if (isError || !validDashboard) {
    const errMsg = error instanceof Error ? error.message : "Could not load YOCINEMA status.";
    return (
      <div className="space-y-4">
        <h1 className="text-3xl sm:text-5xl">YOCINEMA Integration</h1>
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm sm:p-5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <ServerCrash className="mt-0.5 size-5 shrink-0 text-destructive" />
            <div className="min-w-0">
              <p className="font-semibold text-foreground">Unable to load YOCINEMA dashboard</p>
              <p className="mt-1 break-words text-muted-foreground">{errMsg}</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={isFetching ? "animate-spin" : ""} /> Retry
          </Button>
        </div>
      </div>
    );
  }

  const { connection, telemetry, counts, apiConfig, schemaCheck, supabaseStatus } = data;
  const logs = Array.isArray(data.logs) ? data.logs : [];
  const persistedErrors = Array.isArray(data.errorLogs) ? data.errorLogs : [];
  const credentialError =
    (schemaCheck && "credentialError" in schemaCheck ? schemaCheck.credentialError : null) ||
    (supabaseStatus?.mode === "supabase" && !supabaseStatus.serviceRoleHealthy
      ? supabaseStatus.issues[0] || supabaseStatus.serviceRoleError
      : null);
  const canSync =
    connection.configured &&
    data.schemaReady &&
    data.serviceRoleConfigured &&
    !credentialError;

  const combinedErrors = [
    ...persistedErrors.map((e) => ({
      key: e.id,
      status: e.http_status ?? 0,
      endpoint: e.endpoint,
      timestamp: e.occurred_at,
      message: e.message,
    })),
    ...telemetry.recentErrors.map((e, i) => ({
      key: `mem-${i}-${e.timestamp}`,
      status: e.status,
      endpoint: e.endpoint,
      timestamp: e.timestamp,
      message: e.message,
    })),
  ].slice(0, 30);

  const latestLog = logs[0] as
    | {
        status: string;
        started_at: string;
        finished_at: string | null;
        movies_synced: number;
        series_synced: number;
        seasons_synced?: number;
        episodes_synced: number;
        newly_added: number;
        last_error: string | null;
      }
    | undefined;

  const isSyncActive =
    syncMut.isPending || purgeMut.isPending || Boolean(data.syncRunning) || latestLog?.status === "running";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl sm:text-5xl">YOCINEMA (Translated API)</h1>
            <Badge className="bg-primary/15 text-primary">VJ Catalogue</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Manage Translated (VJ) catalogue synchronization, database schema verification, API health, rate limits, and error diagnostics.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" asChild>
            <Link to="/admin/non-translated">
              <Globe className="size-3.5" /> Non-Translated API
            </Link>
          </Button>
          <Button variant="secondary" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={isFetching ? "animate-spin" : ""} /> Check Status
          </Button>
          <Button
            variant="secondary"
            disabled={isSyncActive || !canSync}
            onClick={() => syncMut.mutate({ maxPages: 1, mode: "incremental" })}
          >
            Quick Sync (Page 1)
          </Button>
          <Button
            variant="hero"
            disabled={isSyncActive || !canSync}
            onClick={() => syncMut.mutate({ mode: "full" })}
          >
            <RefreshCw className={isSyncActive ? "animate-spin" : ""} />
            {isSyncActive ? "Syncing Catalogue…" : "Full Sync Now"}
          </Button>
          <Button
            variant="destructive"
            disabled={isSyncActive || !canSync}
            onClick={() => {
              setIncludeSeriesOnPurge(false);
              setConfirmPurgeOpen(true);
            }}
          >
            <Trash2 />
            Delete All Movies &amp; Re-Sync
          </Button>
        </div>
      </div>

      {isSyncActive && (
        <div className="flex items-start gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-4 text-sm">
          <RefreshCw className="mt-0.5 size-5 shrink-0 animate-spin text-primary" />
          <div>
            <p className="font-semibold text-foreground">Catalogue synchronization in progress</p>
            <p className="mt-1 text-muted-foreground">
              {latestLog?.status === "running"
                ? `Synced ${latestLog.movies_synced} movies and ${latestLog.series_synced} series (${latestLog.episodes_synced} episodes) so far. This page refreshes automatically every 3 seconds.`
                : "Running in the background. Counts and logs will update automatically."}
            </p>
          </div>
        </div>
      )}

      {!connection.configured && (
        <div className="flex items-start gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold text-foreground">Missing YOCINEMA_API_KEY</p>
            <p className="mt-1 text-muted-foreground">
              Add <code className="rounded bg-background px-1.5 py-0.5">YOCINEMA_API_KEY</code> to your server
              environment secrets to enable authenticated catalogue sync, image proxying, and streaming.
            </p>
          </div>
        </div>
      )}

      {(!data.schemaReady || !data.serviceRoleConfigured || !!credentialError) && (
        <div className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <Database className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div className="space-y-1.5">
            <p className="font-semibold text-foreground">
              {credentialError
                ? "Supabase Credential / Connection Error — Sync Disabled"
                : "PostgreSQL Schema Verification Failed — Sync Disabled"}
            </p>
            {!data.serviceRoleConfigured && (
              <p className="text-muted-foreground">
                <code className="rounded bg-background px-1.5 py-0.5">SUPABASE_SERVICE_ROLE_KEY</code> is not set in
                the server environment, so server-side writes cannot reach remote Supabase PostgreSQL.
              </p>
            )}
            {credentialError && (
              <div className="space-y-1 text-muted-foreground">
                <p>{credentialError}</p>
                {supabaseStatus?.issues
                  .filter((i) => i !== credentialError)
                  .map((issue, idx) => (
                    <p key={idx} className="text-xs">
                      • {issue}
                    </p>
                  ))}
              </div>
            )}
            {!credentialError && !data.schemaReady && (
              <>
                <p className="text-muted-foreground">
                  Run <code className="rounded bg-background px-1.5 py-0.5">drizzle/migrations/0003_yocinema_integration.sql</code>{" "}
                  in your Supabase SQL Editor first ({data.schemaError}).
                </p>
                {schemaCheck?.missingTables && schemaCheck.missingTables.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Missing / incomplete tables:{" "}
                    {schemaCheck.missingTables.map((m) => m.table).join(", ")}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Connection status
            {connection.authenticated ? (
              <Wifi className="size-4 text-success" />
            ) : (
              <WifiOff className="size-4 text-destructive" />
            )}
          </div>
          <p className="mt-2 font-display text-3xl">
            {connection.authenticated ? "Connected" : connection.reachable ? "Key Required" : "Offline"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{connection.message}</p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Sync status
            <CheckCircle2 className="size-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-3xl capitalize">
            {!data.schemaReady ? "Migration Required" : isSyncActive ? "Syncing" : latestLog?.status ?? "Idle"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {latestLog?.finished_at
              ? `Last run ${formatDateTime(latestLog.finished_at)}`
              : latestLog?.started_at
                ? `Started ${formatDateTime(latestLog.started_at)}`
                : "No sync run yet"}
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Movies imported
            <Film className="size-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-4xl">{counts.importedMovies}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {counts.totalMovies} total in catalogue
            {connection.publicStats ? ` · ${connection.publicStats.totalMovies} on YOCINEMA` : ""}
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            Series imported
            <ListVideo className="size-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-4xl">{counts.importedSeries}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {counts.importedSeasons} seasons · {counts.importedEpisodes} episodes
            {connection.publicStats ? ` · ${connection.publicStats.totalSeries} series on YOCINEMA` : ""}
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="mb-3 text-xl sm:text-2xl">API Configuration & Rate Limits</h2>
          <dl className="space-y-2.5 text-sm">
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">Base URL</dt>
              <dd className="break-all font-mono text-xs sm:text-right">{apiConfig?.base_url ?? telemetry.baseUrl}</dd>
            </div>
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">Supabase Project</dt>
              <dd className="break-all font-mono text-xs sm:text-right">
                {supabaseStatus?.resolvedUrl ?? "Local fallback"}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">PostgreSQL Schema</dt>
              <dd className={`${data.schemaReady ? "text-success" : "text-destructive"} sm:text-right`}>
                {data.schemaReady ? "Verified ready" : "Migration required"}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">Drizzle ORM (DATABASE_URL)</dt>
              <dd className="min-w-0 sm:text-right">
                <span className={supabaseStatus?.drizzleHealthy ? "text-success" : "text-warning"}>
                  {supabaseStatus?.drizzleHealthy
                    ? supabaseStatus.drizzleUsedPoolerFallback
                      ? "Connected (IPv4 Pooler)"
                      : "Connected"
                    : supabaseStatus?.drizzleDbConfigured
                      ? "Direct PG error (using Supabase REST)"
                      : "Not set (using Supabase REST)"}
                </span>
                {supabaseStatus?.drizzleHealthy &&
                  supabaseStatus.drizzleUsedPoolerFallback &&
                  supabaseStatus.drizzleResolvedHost && (
                    <p className="mt-1 break-words font-mono text-xs text-muted-foreground">
                      Auto-routed via {supabaseStatus.drizzleResolvedHost}:6543
                    </p>
                  )}
                {!supabaseStatus?.drizzleHealthy &&
                  supabaseStatus?.drizzleDbConfigured &&
                  supabaseStatus?.drizzleError && (
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {supabaseStatus.drizzleError}
                    </p>
                  )}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">API Key</dt>
              <dd className="sm:text-right">{connection.configured ? "Configured (server-side)" : "Not set"}</dd>
            </div>
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">Default Audio</dt>
              <dd className="capitalize sm:text-right">{apiConfig?.default_audio_type ?? "translated"}</dd>
            </div>
            <div className="flex flex-col gap-0.5 border-b border-border pb-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">Daily Rate Limit</dt>
              <dd className="sm:text-right">
                {telemetry.rateLimit.remaining !== null && telemetry.rateLimit.limit !== null
                  ? `${telemetry.rateLimit.remaining} / ${telemetry.rateLimit.limit} remaining`
                  : apiConfig?.rate_limit_remaining !== null &&
                      apiConfig?.rate_limit_remaining !== undefined &&
                      apiConfig?.rate_limit_max !== null &&
                      apiConfig?.rate_limit_max !== undefined
                    ? `${apiConfig.rate_limit_remaining} / ${apiConfig.rate_limit_max} remaining`
                    : "No authenticated calls yet"}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="shrink-0 text-muted-foreground">Background Schedule</dt>
              <dd className="break-words sm:text-right">
                {canSync
                  ? `Every ${Math.round((apiConfig?.sync_interval_minutes ?? 360) / 60)} hours + /api/cron/yocinema-sync`
                  : "Paused until schema & key ready"}
              </dd>
            </div>
          </dl>
        </div>

        <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="mb-3 flex items-center gap-2 text-xl sm:text-2xl">
            <ServerCrash className="size-5 shrink-0 text-destructive" /> API Error Logs
          </h2>
          {combinedErrors.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No API errors recorded.</p>
          ) : (
            <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
              {combinedErrors.map((err) => (
                <li key={err.key} className="rounded-lg border border-border bg-background p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                    <span className="break-all text-destructive">
                      {err.status > 0 ? `HTTP ${err.status}` : "Error"} · {err.endpoint}
                    </span>
                    <span className="shrink-0 text-muted-foreground">{formatDateTime(err.timestamp)}</span>
                  </div>
                  <p className="mt-1 break-words text-foreground/85">{err.message}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="mb-4 flex items-center gap-2 text-xl sm:text-2xl">
          <Clock className="size-5 shrink-0 text-primary" /> Synchronization History
        </h2>
        {logs.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {data.schemaReady
              ? 'No synchronization runs recorded yet. Click "Sync Now" to import from YOCINEMA.'
              : "Apply the SQL migration in Supabase SQL Editor first to initialize synchronization history."}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[700px] text-sm">
              <thead className="bg-background text-left text-muted-foreground">
                <tr>
                  <th className="p-3">Started</th>
                  <th className="p-3">Trigger</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Movies</th>
                  <th className="p-3">Series</th>
                  <th className="p-3">Seasons</th>
                  <th className="p-3">Episodes</th>
                  <th className="p-3">New</th>
                  <th className="p-3">Last Error</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-t border-border">
                    <td className="p-3 whitespace-nowrap">{formatDateTime(l.started_at)}</td>
                    <td className="p-3 capitalize">{l.trigger_type}</td>
                    <td className="p-3">
                      <StatusPill status={l.status} />
                    </td>
                    <td className="p-3">{l.movies_synced}</td>
                    <td className="p-3">{l.series_synced}</td>
                    <td className="p-3">{l.seasons_synced ?? 0}</td>
                    <td className="p-3">{l.episodes_synced}</td>
                    <td className="p-3">{l.newly_added}</td>
                    <td className="p-3 max-w-xs truncate text-xs text-muted-foreground">{l.last_error ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AlertDialog open={confirmPurgeOpen} onOpenChange={setConfirmPurgeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all movies and re-sync from YOCINEMA?</AlertDialogTitle>
            <AlertDialogDescription>
              This first verifies that the YOCINEMA API is live and returning titles. It then removes
              all {counts.totalMovies} movie records from the database (including any stale or legacy
              entries, plus their genre/category links, media sources, watch history, and watchlist
              entries) and starts a clean full re-sync in the background.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background/60 p-3 text-sm">
            <Checkbox
              checked={includeSeriesOnPurge}
              onCheckedChange={(checked) => setIncludeSeriesOnPurge(checked === true)}
            />
            <span>
              Also delete all {counts.totalSeries} series &amp; episodes before re-syncing
            </span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={purgeMut.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={purgeMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                purgeMut.mutate(includeSeriesOnPurge);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {purgeMut.isPending ? "Deleting & Starting Sync…" : "Delete All & Re-Sync"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
