import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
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
import { Clapperboard, DollarSign, Radio, RefreshCw, UserCheck, UserX, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getMunowatchAdminDashboard } from "@/lib/munowatch.functions";
import { getYocinemaDashboard } from "@/lib/yocinema.functions";
import { formatDateTime, formatUGX } from "@/lib/format";
import { Spinner } from "@/components/ms/PageHeader";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/admin/")({ component: Overview });

function Stat({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  icon: typeof Users;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span className="truncate">{label}</span>
        <Icon className="size-4 shrink-0 text-primary" />
      </div>
      <p className="mt-2 truncate font-display text-3xl sm:text-4xl">{value}</p>
    </div>
  );
}

function Overview() {
  const fetchYo = useServerFn(getYocinemaDashboard);
  const fetchMuno = useServerFn(getMunowatchAdminDashboard);
  const yo = useQuery({ queryKey: ["admin-yocinema"], queryFn: () => fetchYo() });
  const muno = useQuery({ queryKey: ["admin-munowatch"], queryFn: () => fetchMuno() });
  const { data, isLoading } = useQuery({
    queryKey: ["admin-stats"],
    queryFn: async () => {
      const now = new Date().toISOString();
      const [users, subs, pays, movies] = await Promise.all([
        supabase.from("profiles").select("id, created_at", { count: "exact" }),
        supabase.from("subscriptions").select("user_id, expires_at"),
        supabase.from("payments").select("amount_ugx, status, created_at"),
        supabase
          .from("movies")
          .select("id, title, view_count")
          .order("view_count", { ascending: false })
          .limit(8),
      ]);
      const latestByUser = new Map<string, string>();
      for (const s of subs.data ?? [])
        if (!latestByUser.has(s.user_id) || latestByUser.get(s.user_id)! < s.expires_at)
          latestByUser.set(s.user_id, s.expires_at);
      const active = [...latestByUser.values()].filter((e) => e > now).length;
      const expired = latestByUser.size - active;
      const ok = (pays.data ?? []).filter((p) => p.status === "successful");
      const revenue = ok.reduce((a, p) => a + p.amount_ugx, 0);
      const days = Array.from({ length: 14 }).map((_, i) => {
        const d = new Date(Date.now() - (13 - i) * 864e5).toISOString().slice(0, 10);
        return {
          day: d.slice(5),
          revenue: ok
            .filter((p) => p.created_at?.slice(0, 10) === d)
            .reduce((a, p) => a + p.amount_ugx, 0),
          signups: (users.data ?? []).filter((u) => u.created_at?.slice(0, 10) === d).length,
        };
      });
      return {
        users: users.count ?? 0,
        active,
        expired,
        revenue,
        days,
        top: movies.data ?? [],
        movieCount: movies.data?.length ?? 0,
      };
    },
  });
  if (isLoading || !data) return <Spinner />;
  const tip = {
    contentStyle: {
      background: "var(--popover)",
      border: "1px solid var(--border)",
      borderRadius: 8,
    },
  };
  const lastLog = yo.data?.logs?.[0] as
    { finished_at?: string | null; status?: string } | undefined;
  const munoAnalytics = muno.data?.analytics;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <h1 className="text-3xl sm:text-5xl">Overview</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          {munoAnalytics && (
            <div className="flex w-full flex-wrap items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs sm:w-auto sm:gap-3 sm:px-4 sm:text-sm">
              <span
                className={`size-2.5 shrink-0 rounded-full ${muno.data?.diagnostics?.reachable ? "bg-success" : "bg-warning"}`}
              />
              <span className="min-w-0 flex-1 break-words">
                Munowatch: {munoAnalytics.totals.munowatchMovies}m,{" "}
                {munoAnalytics.totals.munowatchSeries}s, {munoAnalytics.totals.liveChannelsCount}{" "}
                live · {munoAnalytics.today.totalAddedToday} today
              </span>
              <Button asChild size="sm" variant="secondary" className="shrink-0">
                <Link to="/admin/munowatch">
                  <Radio className="size-3.5" /> Auto-Sync
                </Link>
              </Button>
            </div>
          )}
          {yo.data?.connection && yo.data?.counts && (
            <div className="flex w-full flex-wrap items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs sm:w-auto sm:gap-3 sm:px-4 sm:text-sm">
              <span
                className={`size-2.5 shrink-0 rounded-full ${yo.data.connection.authenticated ? "bg-success" : "bg-warning"}`}
              />
              <span className="min-w-0 flex-1 break-words">
                YOCINEMA: {yo.data.connection.authenticated ? "Connected" : "Key needed"} ·{" "}
                {yo.data.counts.importedMovies} movies, {yo.data.counts.importedSeries} series
                {lastLog?.finished_at ? ` · Last sync ${formatDateTime(lastLog.finished_at)}` : ""}
              </span>
              <Button asChild size="sm" variant="secondary" className="shrink-0">
                <Link to="/admin/yocinema">
                  <RefreshCw className="size-3.5" /> Manage
                </Link>
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        <Stat label="Registered users" value={data.users} icon={Users} />
        <Stat label="Active subscribers" value={data.active} icon={UserCheck} />
        <Stat label="Expired subscriptions" value={data.expired} icon={UserX} />
        <Stat label="Total revenue" value={formatUGX(data.revenue)} icon={DollarSign} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="mb-4 text-xl sm:text-2xl">Revenue · last 14 days</h2>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={data.days}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={11} />
              <YAxis width={48} stroke="var(--muted-foreground)" fontSize={11} />
              <Tooltip {...tip} />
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
            <BarChart data={data.days}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={11} />
              <YAxis
                width={32}
                allowDecimals={false}
                stroke="var(--muted-foreground)"
                fontSize={11}
              />
              <Tooltip {...tip} />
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
          <BarChart data={data.top} layout="vertical">
            <XAxis type="number" stroke="var(--muted-foreground)" fontSize={11} />
            <YAxis
              type="category"
              dataKey="title"
              width={96}
              stroke="var(--muted-foreground)"
              fontSize={11}
            />
            <Tooltip {...tip} />
            <Bar dataKey="view_count" fill="var(--primary)" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
