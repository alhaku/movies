import { memo } from "react";
import { Zap } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const TOOLTIP_STYLE = {
  background: "hsl(220 16% 10%)",
  border: "1px solid hsl(220 14% 22%)",
  borderRadius: 10,
  fontSize: 12,
} as const;

const LEGEND_STYLE = { fontSize: 12 } as const;
const DOT_STYLE = { r: 3 } as const;

export type TimelinePoint = {
  label: string;
  lcpP75: number | null;
  inpP75: number | null;
};

export type DistributionRow = {
  name: string;
  Good: number;
  "Needs Work": number;
  Poor: number;
};

export type RouteChartRow = {
  path: string;
  LCP: number;
  INP: number;
  FCP: number;
};

export const PerformanceTrendAndMixCharts = memo(function PerformanceTrendAndMixCharts({
  timeline,
  distributionData,
  totalSamples,
  uniqueRoutes,
  storageBackend,
}: {
  timeline: TimelinePoint[];
  distributionData: DistributionRow[];
  totalSamples: number;
  uniqueRoutes: number;
  storageBackend?: string | undefined;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2 sm:gap-6">
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl sm:text-2xl">LCP &amp; INP Trend (p75 ms)</h2>
            <p className="text-xs text-muted-foreground">
              Real-user loading and click responsiveness across time buckets
            </p>
          </div>
          <span className="text-xs text-muted-foreground">
            {totalSamples} samples · {uniqueRoutes} routes
          </span>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={timeline}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(220 14% 20%)" />
              <XAxis dataKey="label" stroke="hsl(215 16% 65%)" fontSize={11} />
              <YAxis stroke="hsl(215 16% 65%)" fontSize={11} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Legend wrapperStyle={LEGEND_STYLE} />
              <Line
                type="monotone"
                dataKey="lcpP75"
                name="LCP p75 (ms)"
                stroke="hsl(357 92% 52%)"
                strokeWidth={2}
                connectNulls
                dot={DOT_STYLE}
              />
              <Line
                type="monotone"
                dataKey="inpP75"
                name="INP p75 (ms)"
                stroke="hsl(43 96% 56%)"
                strokeWidth={2}
                connectNulls
                dot={DOT_STYLE}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl sm:text-2xl">Core Web Vitals Health Mix (%)</h2>
            <p className="text-xs text-muted-foreground">
              Share of real-user page loads rated Good vs Needs Work vs Poor
            </p>
          </div>
          <span className="text-xs text-muted-foreground">
            Store: {storageBackend === "upstash" ? "Upstash Redis" : "Edge Memory"}
          </span>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={distributionData} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(220 14% 20%)" />
              <XAxis type="number" domain={[0, 100]} stroke="hsl(215 16% 65%)" fontSize={11} />
              <YAxis type="category" dataKey="name" stroke="hsl(215 16% 65%)" fontSize={11} width={44} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Legend wrapperStyle={LEGEND_STYLE} />
              <Bar dataKey="Good" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
              <Bar dataKey="Needs Work" stackId="a" fill="#f59e0b" />
              <Bar dataKey="Poor" stackId="a" fill="#f43f5e" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
});

export const SlowestRoutesBarChart = memo(function SlowestRoutesBarChart({
  routeChartData,
}: {
  routeChartData: RouteChartRow[];
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-3 flex items-center gap-2 text-lg sm:text-xl">
        <Zap className="size-4 text-primary" /> Slowest Routes (LCP ms)
      </h2>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={routeChartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(220 14% 20%)" />
            <XAxis dataKey="path" stroke="hsl(215 16% 65%)" fontSize={10} />
            <YAxis stroke="hsl(215 16% 65%)" fontSize={10} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Bar dataKey="LCP" fill="hsl(357 92% 52%)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});
