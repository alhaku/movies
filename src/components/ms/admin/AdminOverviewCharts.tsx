import { memo } from "react";
import { Clapperboard } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type OverviewDayPoint = {
  day: string;
  revenue: number;
  signups: number;
};

export type TopMoviePoint = {
  id: string;
  title: string;
  view_count: number | null;
};

const TOOLTIP_PROPS = {
  contentStyle: {
    background: "var(--popover)",
    border: "1px solid var(--border)",
    borderRadius: 8,
  },
};

export const AdminOverviewCharts = memo(function AdminOverviewCharts({
  days,
  topMovies,
}: {
  days: OverviewDayPoint[];
  topMovies: TopMoviePoint[];
}) {
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="mb-4 text-xl sm:text-2xl">Revenue · last 14 days</h2>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={days}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={11} />
              <YAxis width={48} stroke="var(--muted-foreground)" fontSize={11} />
              <Tooltip {...TOOLTIP_PROPS} />
              <Line
                type="monotone"
                dataKey="revenue"
                stroke="var(--primary)"
                strokeWidth={3}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="mb-4 text-xl sm:text-2xl">New sign-ups</h2>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={days}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={11} />
              <YAxis
                width={32}
                allowDecimals={false}
                stroke="var(--muted-foreground)"
                fontSize={11}
              />
              <Tooltip {...TOOLTIP_PROPS} />
              <Bar dataKey="signups" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="mb-4 flex items-center gap-2 text-xl sm:text-2xl">
          <Clapperboard className="size-5 text-primary" /> Most watched
        </h2>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={topMovies} layout="vertical">
            <XAxis type="number" stroke="var(--muted-foreground)" fontSize={11} />
            <YAxis
              type="category"
              dataKey="title"
              width={96}
              stroke="var(--muted-foreground)"
              fontSize={11}
            />
            <Tooltip {...TOOLTIP_PROPS} />
            <Bar dataKey="view_count" fill="var(--primary)" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
});

export default AdminOverviewCharts;
