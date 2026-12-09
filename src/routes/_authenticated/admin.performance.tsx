import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, lazy, memo, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Film,
  Gauge,
  Image as ImageIcon,
  Monitor,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  clearStreamLinkCacheFn,
  clearWebVitalsFn,
  getWebVitalsDashboardFn,
} from "@/lib/vitals.functions";
import {
  flushPerformanceMetrics,
  getLocalPerformanceSnapshot,
  type PerfMetricsSnapshot,
} from "@/lib/perf-monitor";
import { isCloudflareImageResizingEnabled } from "@/lib/cdn";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type {
  DeviceType,
  MetricAggregate,
  WebVitalName,
  WebVitalRating,
} from "@/lib/vitals.server";

const LazyPerformanceTrendAndMixCharts = lazy(() =>
  import("@/components/ms/admin/AdminPerformanceCharts").then((m) => ({
    default: m.PerformanceTrendAndMixCharts,
  })),
);

const LazySlowestRoutesBarChart = lazy(() =>
  import("@/components/ms/admin/AdminPerformanceCharts").then((m) => ({
    default: m.SlowestRoutesBarChart,
  })),
);

export const Route = createFileRoute("/_authenticated/admin/performance")({
  component: AdminPerformanceDashboard,
});

const METRIC_ORDER: WebVitalName[] = ["LCP", "CLS", "INP", "FCP", "TTFB"];

const WINDOW_OPTIONS = [
  { label: "1h", hours: 1 },
  { label: "24h", hours: 24 },
  { label: "7d", hours: 168 },
  { label: "All", hours: 0 },
] as const;

const DEVICE_OPTIONS: Array<{ label: string; value: DeviceType | "all" }> = [
  { label: "All devices", value: "all" },
  { label: "Mobile", value: "mobile" },
  { label: "Tablet", value: "tablet" },
  { label: "Desktop", value: "desktop" },
];

function formatVitalValue(name: WebVitalName, value: number | null): string {
  if (value === null) return "—";
  if (name === "CLS") return value.toFixed(3);
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

function formatMsValue(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

function ttffStatus(p75Ms: number | null | undefined): WebVitalRating | "no-data" {
  if (p75Ms === null || p75Ms === undefined) return "no-data";
  if (p75Ms <= 2000) return "good";
  if (p75Ms <= 4000) return "needs-improvement";
  return "poor";
}

function statusBadgeClass(status: WebVitalRating | "no-data"): string {
  switch (status) {
    case "good":
      return "border-emerald-500/30 bg-emerald-500/15 text-emerald-400";
    case "needs-improvement":
      return "border-amber-500/30 bg-amber-500/15 text-amber-400";
    case "poor":
      return "border-rose-500/30 bg-rose-500/15 text-rose-400";
    default:
      return "border-border bg-muted/40 text-muted-foreground";
  }
}

function statusLabel(status: WebVitalRating | "no-data"): string {
  switch (status) {
    case "good":
      return "Good";
    case "needs-improvement":
      return "Needs work";
    case "poor":
      return "Poor";
    default:
      return "No data";
  }
}

const MetricCard = memo(function MetricCard({ metric }: { metric: MetricAggregate }) {
  const targetText =
    metric.name === "CLS"
      ? `Target <= ${metric.goodThreshold}`
      : `Target <= ${metric.goodThreshold >= 1000 ? `${(metric.goodThreshold / 1000).toFixed(1)}s` : `${metric.goodThreshold}ms`}`;

  return (
    <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {metric.name}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{metric.label}</p>
        </div>
        <span
          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(metric.status)}`}
        >
          {statusLabel(metric.status)}
        </span>
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-2">
        <p className="font-display text-3xl leading-none sm:text-4xl">
          {formatVitalValue(metric.name, metric.p75)}
        </p>
        <span className="text-[11px] text-muted-foreground">p75 · {metric.count} samples</span>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted/70">
        {metric.count > 0 ? (
          <div className="flex h-full w-full">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${metric.goodPct}%` }}
            />
            <div
              className="h-full bg-amber-400 transition-all"
              style={{ width: `${metric.needsImprovementPct}%` }}
            />
            <div
              className="h-full bg-rose-500 transition-all"
              style={{ width: `${metric.poorPct}%` }}
            />
          </div>
        ) : null}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{targetText}</span>
        <span>
          p50 {formatVitalValue(metric.name, metric.p50)} · p95{" "}
          {formatVitalValue(metric.name, metric.p95)}
        </span>
      </div>
    </div>
  );
});

const CurrentSessionLiveCard = memo(function CurrentSessionLiveCard() {
  const [localSnapshot, setLocalSnapshot] = useState<PerfMetricsSnapshot | null>(null);

  useEffect(() => {
    const syncLocal = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const snap = getLocalPerformanceSnapshot();
      if (snap) setLocalSnapshot({ ...snap });
    };
    syncLocal();
    const timer = window.setInterval(syncLocal, 2500);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg sm:text-xl">
        <Activity className="size-4 text-emerald-400" /> Current Session Live
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Real-time Core Web Vitals measured in your active browser tab
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-border bg-background/50 p-2.5">
          <span className="text-muted-foreground">LCP</span>
          <p className="mt-0.5 font-semibold">
            {formatVitalValue("LCP", localSnapshot?.lcpMs ?? null)}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background/50 p-2.5">
          <span className="text-muted-foreground">CLS</span>
          <p className="mt-0.5 font-semibold">
            {formatVitalValue("CLS", localSnapshot?.cls ?? 0)}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background/50 p-2.5">
          <span className="text-muted-foreground">INP</span>
          <p className="mt-0.5 font-semibold">
            {formatVitalValue("INP", localSnapshot?.inpMs ?? null)}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background/50 p-2.5">
          <span className="text-muted-foreground">TTFB</span>
          <p className="mt-0.5 font-semibold">
            {formatVitalValue("TTFB", localSnapshot?.ttfbMs ?? null)}
          </p>
        </div>
      </div>
    </div>
  );
});

function AdminPerformanceDashboard() {
  const qc = useQueryClient();
  const [windowHours, setWindowHours] = useState<number>(24);
  const [deviceType, setDeviceType] = useState<DeviceType | "all">("all");
  const [routeQuery, setRouteQuery] = useState("");
  const debouncedRouteQuery = useDebouncedValue(routeQuery, 250);
  const [culpritTab, setCulpritTab] = useState<"ALL" | "CLS" | "LCP" | "INP">("ALL");
  const [cfResizingActive, setCfResizingActive] = useState(false);

  useEffect(() => {
    setCfResizingActive(isCloudflareImageResizingEnabled());
  }, []);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-web-vitals", windowHours, deviceType, debouncedRouteQuery],
    queryFn: () =>
      getWebVitalsDashboardFn({
        data: {
          windowHours,
          deviceType,
          routeQuery: debouncedRouteQuery.trim() || undefined,
        },
      }),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });

  const clearMutation = useMutation({
    mutationFn: () => clearWebVitalsFn(),
    onSuccess: () => {
      toast.success("Web Vitals telemetry cleared");
      void qc.invalidateQueries({ queryKey: ["admin-web-vitals"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to clear telemetry");
    },
  });

  const clearLinkCacheMutation = useMutation({
    mutationFn: () => clearStreamLinkCacheFn(),
    onSuccess: (res) => {
      toast.success(`Cleared ${res.clearedEntries} cached streaming links`);
      void qc.invalidateQueries({ queryKey: ["admin-web-vitals"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to clear streaming link cache");
    },
  });

  const handleFlushSession = async () => {
    flushPerformanceMetrics(false);
    // Also submit current local snapshot metrics immediately if available
    const snap = getLocalPerformanceSnapshot();
    const metricsToSend: Array<{
      name: WebVitalName;
      value: number;
      path: string;
      attributionTarget: string | null;
      attributionDetail: string | null;
      deviceType: DeviceType;
      viewportWidth: number;
    }> = [];
    const width = typeof window !== "undefined" ? window.innerWidth : 1280;
    const dev: DeviceType = width < 640 ? "mobile" : width < 1024 ? "tablet" : "desktop";
    const path = typeof window !== "undefined" ? window.location.pathname : "/admin/performance";

    if (snap) {
      if (snap.lcpMs !== null) {
        metricsToSend.push({
          name: "LCP",
          value: snap.lcpMs,
          path: snap.attribution?.LCP?.path || path,
          attributionTarget: snap.attribution?.LCP?.target ?? null,
          attributionDetail: snap.attribution?.LCP?.detail ?? null,
          deviceType: dev,
          viewportWidth: width,
        });
      }
      if (typeof snap.cls === "number") {
        metricsToSend.push({
          name: "CLS",
          value: snap.cls,
          path: snap.attribution?.CLS?.path || path,
          attributionTarget: snap.attribution?.CLS?.target ?? null,
          attributionDetail: snap.attribution?.CLS?.detail ?? null,
          deviceType: dev,
          viewportWidth: width,
        });
      }
      if (snap.inpMs !== null) {
        metricsToSend.push({
          name: "INP",
          value: snap.inpMs,
          path: snap.attribution?.INP?.path || path,
          attributionTarget: snap.attribution?.INP?.target ?? null,
          attributionDetail: snap.attribution?.INP?.detail ?? null,
          deviceType: dev,
          viewportWidth: width,
        });
      }
      if (snap.fcpMs !== null) {
        metricsToSend.push({
          name: "FCP",
          value: snap.fcpMs,
          path: snap.attribution?.FCP?.path || path,
          attributionTarget: snap.attribution?.FCP?.target ?? null,
          attributionDetail: snap.attribution?.FCP?.detail ?? null,
          deviceType: dev,
          viewportWidth: width,
        });
      }
      if (snap.ttfbMs !== null) {
        metricsToSend.push({
          name: "TTFB",
          value: snap.ttfbMs,
          path: snap.attribution?.TTFB?.path || path,
          attributionTarget: snap.attribution?.TTFB?.target ?? null,
          attributionDetail: snap.attribution?.TTFB?.detail ?? null,
          deviceType: dev,
          viewportWidth: width,
        });
      }
    }

    if (metricsToSend.length > 0) {
      try {
        await fetch("/api/vitals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ metrics: metricsToSend }),
        });
        toast.success(`Recorded ${metricsToSend.length} live session metrics`);
      } catch {
        toast.error("Could not send session metrics");
      }
    } else {
      toast.message("Browse a few pages first to capture LCP, CLS, and INP samples.");
    }
    void refetch();
  };

  const filteredCulprits = useMemo(() => {
    const list = data?.culprits ?? [];
    if (culpritTab === "ALL") return list;
    return list.filter((c) => c.metric === culpritTab);
  }, [data?.culprits, culpritTab]);

  const routeChartData = useMemo(
    () =>
      (data?.routes ?? []).slice(0, 8).map((r) => ({
        path: r.path.length > 20 ? `${r.path.slice(0, 19)}…` : r.path,
        LCP: r.lcpP75 ?? 0,
        INP: r.inpP75 ?? 0,
        FCP: r.fcpP75 ?? 0,
      })),
    [data?.routes],
  );

  const distributionData = useMemo(
    () =>
      METRIC_ORDER.map((name) => {
        const m = data?.metrics[name];
        return {
          name,
          Good: m?.goodPct ?? 0,
          "Needs Work": m?.needsImprovementPct ?? 0,
          Poor: m?.poorPct ?? 0,
        };
      }),
    [data?.metrics],
  );

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-3xl sm:text-4xl">
            <Gauge className="size-7 text-primary" /> Real-User Performance
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Core Web Vitals telemetry (LCP, CLS, INP, FCP, TTFB) with DOM culprit attribution to
            pinpoint layout shifts and interaction lag.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => setWindowHours(opt.hours)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  windowHours === opt.hours
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleFlushSession()}
            className="gap-1.5"
          >
            <Send className="size-3.5" /> Record Session
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="gap-1.5"
          >
            <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => clearMutation.mutate()}
            disabled={clearMutation.isPending}
            className="gap-1.5 text-destructive hover:text-destructive"
          >
            <Trash2 className="size-3.5" /> Clear
          </Button>
        </div>
      </div>

      {/* Filter Bar + Image Resizing Status */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {DEVICE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setDeviceType(opt.value)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                deviceType === opt.value
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border bg-background/40 text-muted-foreground hover:text-foreground"
              }`}
            >
              {opt.value === "mobile" && <Smartphone className="size-3.5" />}
              {opt.value === "tablet" && <Tablet className="size-3.5" />}
              {opt.value === "desktop" && <Monitor className="size-3.5" />}
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            value={routeQuery}
            onChange={(e) => setRouteQuery(e.target.value)}
            placeholder="Filter route (e.g. /movies)"
            className="h-8 w-full text-xs sm:w-52"
          />
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background/50 px-2.5 py-1 text-[11px] text-muted-foreground">
            <ImageIcon className="size-3.5 text-primary" />
            <span>
              CF Image Resizing:{" "}
              <strong className={cfResizingActive ? "text-emerald-400" : "text-foreground"}>
                {cfResizingActive ? "WebP/AVIF Active" : "Rule Ready (Edge)"}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* 5 Core Web Vitals KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 sm:gap-4">
        {METRIC_ORDER.map((name) => {
          const m: MetricAggregate = data?.metrics[name] ?? {
            name,
            label: name,
            unit: name === "CLS" ? "score" : "ms",
            goodThreshold: 0,
            poorThreshold: 0,
            count: 0,
            p50: null,
            p75: null,
            p95: null,
            avg: null,
            goodCount: 0,
            needsImprovementCount: 0,
            poorCount: 0,
            goodPct: 0,
            needsImprovementPct: 0,
            poorPct: 0,
            status: "no-data",
          };
          return <MetricCard key={name} metric={m} />;
        })}
      </div>

      {/* Video Streaming Performance Telemetry */}
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-xl sm:text-2xl">
              <Play className="size-5 text-primary" /> Video Streaming Performance
            </h2>
            <p className="text-xs text-muted-foreground">
              Real-user playback startup timings: stream info resolution, player initialization,
              time to first frame, rebuffering, and stream errors.
            </p>
          </div>
          <span className="text-xs text-muted-foreground">
            {data?.streaming.totalStartups ?? 0} playback starts ·{" "}
            {data?.streaming.totalEvents ?? 0} events
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Stream Info Fetch
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {formatMsValue(data?.streaming.streamFetchP75Ms)}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              p75 · p50 {formatMsValue(data?.streaming.streamFetchP50Ms)}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Player Init
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {formatMsValue(data?.streaming.playerInitP75Ms)}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              p75 · p50 {formatMsValue(data?.streaming.playerInitP50Ms)}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Time to First Frame
              </p>
              <span
                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(ttffStatus(data?.streaming.ttffP75Ms))}`}
              >
                {statusLabel(ttffStatus(data?.streaming.ttffP75Ms))}
              </span>
            </div>
            <p className="mt-2 font-display text-3xl leading-none">
              {formatMsValue(data?.streaming.ttffP75Ms)}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              p50 {formatMsValue(data?.streaming.ttffP50Ms)} · p95{" "}
              {formatMsValue(data?.streaming.ttffP95Ms)}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Rebuffers &amp; Errors
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {data?.streaming.totalRebuffers ?? 0}
              <span className="ml-1.5 text-sm font-sans font-normal text-muted-foreground">
                stalls
              </span>
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {(data?.streaming.totalErrors ?? 0) + (data?.streaming.totalStreamFails ?? 0)} errors (
              {data?.streaming.errorRatePct ?? 0}%) ·{" "}
              {formatMsValue(data?.streaming.totalRebufferDurationMs ?? 0)} buffered
            </p>
          </div>
        </div>

        {(data?.streaming.byProvider.length ?? 0) > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Provider</th>
                  <th className="py-2 pr-3 font-medium">Startups</th>
                  <th className="py-2 pr-3 font-medium">Stream Fetch p75</th>
                  <th className="py-2 pr-3 font-medium">Player Init p75</th>
                  <th className="py-2 pr-3 font-medium">TTFF p75</th>
                  <th className="py-2 pr-3 font-medium">Rebuffers</th>
                  <th className="py-2 text-right font-medium">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data?.streaming.byProvider.map((row) => (
                  <tr key={row.provider}>
                    <td className="py-2 pr-3 font-medium capitalize">
                      <span className="inline-flex items-center gap-1.5">
                        <Film className="size-3.5 text-primary" />
                        {row.provider}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{row.startups}</td>
                    <td className="py-2 pr-3">{formatMsValue(row.streamFetchP75Ms)}</td>
                    <td className="py-2 pr-3">{formatMsValue(row.playerInitP75Ms)}</td>
                    <td className="py-2 pr-3 font-semibold">{formatMsValue(row.ttffP75Ms)}</td>
                    <td className="py-2 pr-3">
                      {row.rebuffers}
                      {row.rebufferDurationMs > 0 ? (
                        <span className="ml-1 text-[11px] text-muted-foreground">
                          ({formatMsValue(row.rebufferDurationMs)})
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 text-right">
                      {row.errors > 0 ? (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <AlertCircle className="size-3.5" />
                          {row.errors}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 rounded-xl border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
            No playback telemetry recorded in this window yet. Play any movie, episode, or live
            stream to populate startup latency and buffering metrics.
          </p>
        )}
      </div>

      {/* Backend Streaming Link Cache Performance */}
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-xl sm:text-2xl">
              <Database className="size-5 text-primary" /> Streaming Link Cache Performance
            </h2>
            <p className="text-xs text-muted-foreground">
              Backend MunoWatch streaming link resolution cache, expiration tracking, and startup
              timings. Signed streaming URLs and tokens are never exposed here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/50 px-2.5 py-1 text-[11px] text-muted-foreground">
              <ShieldCheck className="size-3.5 text-emerald-400" />
              Backend:{" "}
              <strong className="text-foreground">
                {data?.streamLinkCache.storageBackend === "upstash"
                  ? "Redis (Upstash) + L1"
                  : "In-Memory L1"}
              </strong>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => clearLinkCacheMutation.mutate()}
              disabled={clearLinkCacheMutation.isPending}
              className="gap-1.5 text-xs"
            >
              <Trash2 className="size-3.5" /> Purge Link Cache
            </Button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Cached Links
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {data?.streamLinkCache.totalCachedLinks ?? 0}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Active valid sources
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Cache Hit Rate
            </p>
            <p className="mt-2 font-display text-3xl leading-none text-emerald-400">
              {data?.streamLinkCache.hitRatePct ?? 0}%
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {data?.streamLinkCache.cacheHits ?? 0} hits · {data?.streamLinkCache.dedupedHits ?? 0} deduped
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Cache Misses
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {data?.streamLinkCache.cacheMisses ?? 0}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Fresh upstream fetches
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Expired Links
            </p>
            <p className="mt-2 font-display text-3xl leading-none text-amber-400">
              {data?.streamLinkCache.expiredEvents ?? 0}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Evicted / refreshed
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Failed Resolutions
            </p>
            <p
              className={`mt-2 font-display text-3xl leading-none ${
                (data?.streamLinkCache.failedResolutions ?? 0) > 0
                  ? "text-rose-400"
                  : "text-foreground"
              }`}
            >
              {data?.streamLinkCache.failedResolutions ?? 0}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Out of {data?.streamLinkCache.totalRequests ?? 0} requests
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Avg API Response
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {formatMsValue(data?.streamLinkCache.avgApiResponseMs)}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              p75 {formatMsValue(data?.streamLinkCache.p75ApiResponseMs)} · resolve{" "}
              {formatMsValue(data?.streamLinkCache.avgResolutionMs)}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Avg Video Startup
            </p>
            <p className="mt-2 font-display text-3xl leading-none">
              {formatMsValue(data?.streaming.ttffAvgMs ?? data?.streaming.ttffP50Ms)}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Init avg {formatMsValue(data?.streaming.playerInitAvgMs)}
            </p>
          </div>
        </div>

        {(data?.streamLinkCache.recentEntries.length ?? 0) > 0 ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Movie ID</th>
                  <th className="py-2 pr-3 font-medium">Format</th>
                  <th className="py-2 pr-3 font-medium">Quality</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Fetched</th>
                  <th className="py-2 text-right font-medium">Expires In</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data?.streamLinkCache.recentEntries.map((entry) => (
                  <tr key={entry.movieId}>
                    <td className="py-2 pr-3 font-mono text-xs">{entry.movieId}</td>
                    <td className="py-2 pr-3 uppercase text-xs font-medium">{entry.format}</td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">
                      {entry.quality ?? "Auto"}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          entry.status === "valid"
                            ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                            : "border-amber-500/30 bg-amber-500/15 text-amber-400"
                        }`}
                      >
                        {entry.status === "valid" ? "Valid" : "Expired"}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">
                      {new Date(entry.fetchedAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2 text-right text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3" />
                        {entry.expiresInSeconds > 0
                          ? `${Math.floor(entry.expiresInSeconds / 60)}m ${entry.expiresInSeconds % 60}s`
                          : "Expired"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 rounded-xl border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
            No cached streaming links recorded yet. Open a movie details page or start playback to
            populate backend streaming link cache metrics.
          </p>
        )}
      </div>

      {/* Charts Row (Lazy-loaded Recharts) */}
      <Suspense
        fallback={
          <div className="grid gap-4 lg:grid-cols-2 sm:gap-6">
            <div className="h-[348px] animate-pulse rounded-2xl border border-border bg-surface p-4 sm:p-5" />
            <div className="h-[348px] animate-pulse rounded-2xl border border-border bg-surface p-4 sm:p-5" />
          </div>
        }
      >
        <LazyPerformanceTrendAndMixCharts
          timeline={data?.timeline ?? []}
          distributionData={distributionData}
          totalSamples={data?.totalSamples ?? 0}
          uniqueRoutes={data?.uniqueRoutes ?? 0}
          storageBackend={data?.storageBackend}
        />
      </Suspense>

      {/* Layout Shift & Lag Culprits Attribution Table */}
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-xl sm:text-2xl">
              <AlertTriangle className="size-5 text-amber-400" /> Layout Shift &amp; Lag Culprits
            </h2>
            <p className="text-xs text-muted-foreground">
              Specific DOM selectors and elements attributed to CLS shifts, slow LCP renders, and
              INP click lag
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-background/50 p-0.5">
            {(["ALL", "CLS", "LCP", "INP"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCulpritTab(tab)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  culpritTab === tab
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab === "ALL" ? "All" : tab}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Loading telemetry…</p>
        ) : filteredCulprits.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-10 text-center">
            <CheckCircle2 className="size-8 text-emerald-400" />
            <p className="mt-2 text-sm font-medium">No layout shift or lag culprits recorded yet</p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Real-user Web Vitals beacons stream in automatically as visitors browse pages. Click{" "}
              <strong>Record Session</strong> above to log your current browser metrics immediately.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Metric</th>
                  <th className="py-2 pr-3 font-medium">Route</th>
                  <th className="py-2 pr-3 font-medium">Attributed Element / Target</th>
                  <th className="py-2 pr-3 font-medium">p75 Impact</th>
                  <th className="py-2 pr-3 font-medium">Hits</th>
                  <th className="py-2 font-medium">Recommended Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredCulprits.map((c, idx) => (
                  <tr key={`${c.metric}-${c.path}-${c.target}-${idx}`} className="align-top">
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(c.rating)}`}
                      >
                        {c.metric}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-foreground">{c.path}</td>
                    <td className="max-w-[260px] py-2.5 pr-3">
                      <code className="block truncate rounded bg-background/70 px-1.5 py-0.5 text-[11px] text-primary">
                        {c.target}
                      </code>
                      {c.detail && (
                        <p className="mt-1 truncate text-[11px] text-muted-foreground">
                          {c.detail}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {formatVitalValue(c.metric, c.p75Value)}
                      <span className="block text-[10px] font-normal text-muted-foreground">
                        max {formatVitalValue(c.metric, c.maxValue)}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{c.occurrences}</td>
                    <td className="max-w-[300px] py-2.5 text-xs text-muted-foreground">{c.hint}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Per-Route Breakdown & Route Latency Chart */}
      <div className="grid gap-4 lg:grid-cols-3 sm:gap-6">
        <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5 lg:col-span-2">
          <h2 className="mb-1 text-xl sm:text-2xl">Per-Route Performance Breakdown</h2>
          <p className="mb-4 text-xs text-muted-foreground">
            Routes ordered by worst Core Web Vitals p75 scores first
          </p>

          {(data?.routes ?? []).length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No route metrics collected in the selected window yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Route</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">LCP p75</th>
                    <th className="py-2 pr-3 font-medium">CLS p75</th>
                    <th className="py-2 pr-3 font-medium">INP p75</th>
                    <th className="py-2 pr-3 font-medium">TTFB p75</th>
                    <th className="py-2 text-right font-medium">Samples</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {(data?.routes ?? []).map((r) => (
                    <tr key={r.path}>
                      <td className="py-2.5 pr-3 font-mono text-xs">{r.path}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(r.status)}`}
                        >
                          {statusLabel(r.status)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">{formatVitalValue("LCP", r.lcpP75)}</td>
                      <td className="py-2.5 pr-3">{formatVitalValue("CLS", r.clsP75)}</td>
                      <td className="py-2.5 pr-3">{formatVitalValue("INP", r.inpP75)}</td>
                      <td className="py-2.5 pr-3">{formatVitalValue("TTFB", r.ttfbP75)}</td>
                      <td className="py-2.5 text-right text-muted-foreground">{r.samples}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Route Comparison Bar + Live Local Browser Snapshot */}
        <div className="space-y-4">
          <Suspense
            fallback={
              <div className="h-[244px] animate-pulse rounded-2xl border border-border bg-surface p-4 sm:p-5" />
            }
          >
            <LazySlowestRoutesBarChart routeChartData={routeChartData} />
          </Suspense>

          <CurrentSessionLiveCard />
        </div>
      </div>
    </div>
  );
}
