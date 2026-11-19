import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Film,
  ListVideo,
  RefreshCw,
  ServerCrash,
  Wifi,
  WifiOff,
} from "lucide-react";
import { getYocinemaDashboard, triggerYocinemaSync } from "@/lib/yocinema.functions";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["admin-yocinema"],
    queryFn: () => fetchDash(),
    refetchInterval: 15000,
  });

  const syncMut = useMutation({
    mutationFn: (maxPages?: number) => runSync({ data: maxPages ? { maxPages } : undefined }),
    onSuccess: (res) => {
      if (res.status === "failed") {
        toast.error(res.errors[0] || "Synchronization failed");
      } else {
        toast.success(
          `Synced ${res.moviesSynced} movies, ${res.seriesSynced} series (${res.episodesSynced} episodes), ${res.newlyAdded} new.`,
        );
      }
      qc.invalidateQueries({ queryKey: ["admin-yocinema"] });
      qc.invalidateQueries({ queryKey: ["movies"] });
      qc.invalidateQueries({ queryKey: ["series"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading || !data) return <Spinner />;

  const { connection, telemetry, counts, logs } = data;
  const latestLog = logs[0] as
    | {
        status: string;
        started_at: string;
        finished_at: string | null;
        movies_synced: number;
        series_synced: number;
        episodes_synced: number;
        newly_added: number;
        last_error: string | null;
      }
    | undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-5xl">YOCINEMA Integration</h1>
          <p className="text-sm text-muted-foreground">
            Manage catalogue synchronization, API health, rate limits, and error diagnostics.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={isFetching ? "animate-spin" : ""} /> Check Status
          </Button>
          <Button
            variant="secondary"
            disabled={syncMut.isPending || !connection.configured}
            onClick={() => syncMut.mutate(1)}
          >
            Quick Sync (Page 1)
          </Button>
          <Button
            variant="hero"
            disabled={syncMut.isPending || !connection.configured}
            onClick={() => syncMut.mutate(undefined)}
          >
            <RefreshCw className={syncMut.isPending ? "animate-spin" : ""} />
            {syncMut.isPending ? "Syncing Catalogue…" : "Sync Now"}
          </Button>
        </div>
      </div>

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

      {(!data.schemaReady || !data.serviceRoleConfigured) && (
        <div className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <ServerCrash className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div>
            <p className="font-semibold text-foreground">Database Setup Required for Sync</p>
            {!data.serviceRoleConfigured && (
              <p className="mt-1 text-muted-foreground">
                <code className="rounded bg-background px-1.5 py-0.5">SUPABASE_SERVICE_ROLE_KEY</code> is not set in
                the server environment, so server-side writes cannot reach remote Supabase PostgreSQL.
              </p>
            )}
            {!data.schemaReady && (
              <p className="mt-1 text-muted-foreground">
                Apply <code className="rounded bg-background px-1.5 py-0.5">drizzle/migrations/0003_yocinema_integration.sql</code>{" "}
                to your PostgreSQL database ({data.schemaError}).
              </p>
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
            {syncMut.isPending ? "Syncing" : latestLog?.status ?? "Idle"}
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
            {counts.importedEpisodes} episodes imported
            {connection.publicStats ? ` · ${connection.publicStats.totalSeries} series on YOCINEMA` : ""}
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 text-2xl">API Configuration & Rate Limits</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Base URL</dt>
              <dd className="font-mono text-xs">{telemetry.baseUrl}</dd>
            </div>
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">API Key</dt>
              <dd>{connection.configured ? "Configured (server-side)" : "Not set"}</dd>
            </div>
            <div className="flex justify-between border-b border-border pb-2">
              <dt className="text-muted-foreground">Daily Rate Limit</dt>
              <dd>
                {telemetry.rateLimit.remaining !== null && telemetry.rateLimit.limit !== null
                  ? `${telemetry.rateLimit.remaining} / ${telemetry.rateLimit.limit} remaining`
                  : "No authenticated calls yet"}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Background Schedule</dt>
              <dd>{connection.configured ? "Every 6 hours + /api/cron/yocinema-sync" : "Paused until key set"}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 flex items-center gap-2 text-2xl">
            <ServerCrash className="size-5 text-destructive" /> API Error Logs
          </h2>
          {telemetry.recentErrors.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No API errors recorded in this session.</p>
          ) : (
            <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
              {telemetry.recentErrors.map((err, i) => (
                <li key={i} className="rounded-lg border border-border bg-background p-2.5">
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-destructive">
                      HTTP {err.status} · {err.endpoint}
                    </span>
                    <span className="text-muted-foreground">{formatDateTime(err.timestamp)}</span>
                  </div>
                  <p className="mt-1 text-foreground/85">{err.message}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-4 flex items-center gap-2 text-2xl">
          <Clock className="size-5 text-primary" /> Synchronization History
        </h2>
        {logs.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No synchronization runs recorded yet. Click "Sync Now" to import from YOCINEMA.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-background text-left text-muted-foreground">
                <tr>
                  <th className="p-3">Started</th>
                  <th className="p-3">Trigger</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Movies</th>
                  <th className="p-3">Series</th>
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
    </div>
  );
}
