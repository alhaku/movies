import { createFileRoute } from "@tanstack/react-router";
import { memo, useEffect, useState, type FormEvent } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Ban,
  CheckCircle2,
  ClipboardCopy,
  Database,
  History,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Users,
} from "lucide-react";
import {
  adminManageDeviceFn,
  getAdminDevicesDataFn,
  updateMaxDevicesSettingFn,
} from "@/lib/devices.functions";
import type { AdminDevicesDashboardData } from "@/lib/devices.server";
import { DeviceTypeIcon } from "@/components/ms/MyDevicesPanel";
import { formatDate, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ms/PageHeader";
import { AdminPagination } from "@/components/ms/admin/AdminPagination";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

export const Route = createFileRoute("/_authenticated/admin/devices")({
  head: () => ({ meta: [{ title: "Device Management — Admin — MovieStream" }] }),
  component: AdminDevicesPage,
});

function AdminDevicesPage() {
  const qc = useQueryClient();
  const loadData = useServerFn(getAdminDevicesDataFn);
  const manageFn = useServerFn(adminManageDeviceFn);
  const updateLimitFn = useServerFn(updateMaxDevicesSettingFn);

  const [maxDevicesInput, setMaxDevicesInput] = useState("3");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "revoked" | "blocked">("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const query = useQuery<AdminDevicesDashboardData>({
    queryKey: ["admin-devices", page, pageSize, statusFilter, debouncedSearch],
    queryFn: () =>
      loadData({
        data: {
          page,
          pageSize,
          status: statusFilter,
          search: debouncedSearch || undefined,
        },
      }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (query.data?.settings) {
      setMaxDevicesInput(String(query.data.settings.max_devices_per_user));
    }
  }, [query.data?.settings]);

  const limitMutation = useMutation({
    mutationFn: () =>
      updateLimitFn({
        data: {
          maxDevicesPerUser: Math.max(1, Math.min(20, Math.floor(Number(maxDevicesInput) || 3))),
        },
      }),
    onSuccess: (res) => {
      toast.success(`Maximum devices per user updated to ${res.max_devices_per_user}.`);
      qc.invalidateQueries({ queryKey: ["admin-devices"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deviceAction = useMutation({
    mutationFn: (vars: {
      deviceRecordId: string;
      action: "remove" | "revoke" | "block" | "unblock";
      blockHours?: number;
      reason?: string;
    }) => manageFn({ data: vars }),
    onSuccess: (_res, vars) => {
      const labels: Record<string, string> = {
        remove: "Device removed.",
        revoke: "Device session revoked.",
        block: "Device temporarily blocked.",
        unblock: "Device unblocked.",
      };
      toast.success(labels[vars.action] ?? "Device updated.");
      qc.invalidateQueries({ queryKey: ["admin-devices"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const filteredDevices = query.data?.devices ?? [];

  function onSaveLimit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    limitMutation.mutate();
  }

  if (query.isLoading) {
    return (
      <div className="py-20">
        <Spinner />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6">
        <p className="font-semibold text-destructive">Failed to load Device Management data.</p>
        <Button className="mt-3" variant="secondary" onClick={() => query.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const data = query.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl">Device Management</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Monitor connected Web &amp; Android devices per account, revoke sessions, block suspicious devices, and configure the account device limit.
          </p>
        </div>
        <Button variant="secondary" onClick={() => query.refetch()}>
          <RefreshCw className="size-4" /> Refresh
        </Button>
      </div>

      {!data.tablesReady && (
        <div className="space-y-3 rounded-2xl border border-warning/40 bg-warning/10 p-5">
          <div className="flex items-start gap-2.5 text-warning">
            <Database className="mt-0.5 size-5 shrink-0" />
            <div>
              <p className="font-semibold">One-time Supabase SQL setup required</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Run the Device Management setup SQL once in your Supabase SQL Editor to activate persistent cross-device tracking.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              navigator.clipboard.writeText(data.setupSql).then(() => toast.success("Device setup SQL copied!"));
            }}
          >
            <ClipboardCopy className="size-4" /> Copy Device Setup SQL
          </Button>
        </div>
      )}

      {/* KPIs + Super Admin Max Device Limit */}
      <div className="grid gap-4 lg:grid-cols-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-4">
          <StatTile icon={MonitorSmartphone} label="Active Devices" value={String(data.stats.totalActiveDevices)} />
          <StatTile icon={Users} label="Users at Limit" value={String(data.stats.usersAtLimit)} accent="text-warning" />
          <StatTile icon={Ban} label="Blocked Devices" value={String(data.stats.blockedDevices)} accent="text-destructive" />
          <StatTile icon={LogOut} label="Revoked Sessions" value={String(data.stats.revokedDevices)} />
        </div>

        <form
          onSubmit={onSaveLimit}
          className="flex flex-col justify-between gap-3 rounded-2xl border border-primary/30 bg-surface p-4 lg:col-span-2"
        >
          <div>
            <Label htmlFor="max-dev-limit" className="text-xs uppercase tracking-wider text-muted-foreground">
              Super Admin · Max Devices Per User
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Applies immediately across Website &amp; Android (default: 3).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="max-dev-limit"
              type="number"
              min={1}
              max={20}
              value={maxDevicesInput}
              onChange={(e) => setMaxDevicesInput(e.target.value)}
              className="w-24 bg-background font-mono text-lg font-bold"
            />
            <Button type="submit" variant="hero" size="sm" disabled={limitMutation.isPending}>
              {limitMutation.isPending ? "Saving…" : "Update Limit"}
            </Button>
          </div>
        </form>
      </div>

      <Tabs defaultValue="devices">
        <TabsList className="mb-4">
          <TabsTrigger value="devices">
            <MonitorSmartphone className="mr-1.5 size-4" />Registered Devices ({data.total.toLocaleString()})
          </TabsTrigger>
          <TabsTrigger value="history">
            <History className="mr-1.5 size-4" />Registration History ({data.events.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="devices" className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-surface p-4">
            <div className="min-w-[220px] flex-1 space-y-1">
              <Label htmlFor="dev-search">Search user or device</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
                <Input
                  id="dev-search"
                  placeholder="User email, name, device name, or OS…"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="bg-background pl-9"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="dev-status">Status</Label>
              <select
                id="dev-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as "all" | "active" | "revoked" | "blocked");
                  setPage(1);
                }}
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="revoked">Revoked</option>
                <option value="blocked">Blocked</option>
              </select>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-background/70 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3">User</th>
                  <th className="p-3">Device</th>
                  <th className="p-3">Platform</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Registered / Last Active</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDevices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-muted-foreground">
                      No matching registered devices found.
                    </td>
                  </tr>
                ) : (
                  filteredDevices.map((d) => (
                    <tr key={d.id} className="border-t border-border">
                      <td className="p-3">
                        <p className="font-semibold">{d.userName}</p>
                        <p className="text-xs text-muted-foreground">{d.userEmail}</p>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2.5">
                          <DeviceTypeIcon type={d.deviceType} className="size-4 shrink-0 text-primary" />
                          <div>
                            <p className="font-medium">{d.deviceName}</p>
                            <p className="text-xs text-muted-foreground">
                              {d.deviceType}
                              {d.ipHint ? ` · ${d.ipHint}` : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap p-3 capitalize">
                        {d.platform === "android" ? "Android App" : "Website"}
                      </td>
                      <td className="whitespace-nowrap p-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                            d.status === "active"
                              ? "bg-success/15 text-success"
                              : d.status === "blocked"
                                ? "bg-destructive/15 text-destructive"
                                : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {d.status}
                        </span>
                        {d.blockedUntil && d.status === "blocked" && (
                          <p className="mt-1 text-xs text-destructive">
                            Until {formatDate(d.blockedUntil)}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">
                        <p>Reg: {formatDate(d.registeredAt)}</p>
                        <p>Active: {formatDateTime(d.lastActiveAt)}</p>
                      </td>
                      <td className="whitespace-nowrap p-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          {d.status === "active" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={deviceAction.isPending}
                              onClick={() =>
                                deviceAction.mutate({ deviceRecordId: d.id, action: "revoke" })
                              }
                            >
                              <LogOut className="size-3.5" /> Revoke
                            </Button>
                          )}
                          {d.status === "blocked" ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={deviceAction.isPending}
                              onClick={() =>
                                deviceAction.mutate({ deviceRecordId: d.id, action: "unblock" })
                              }
                            >
                              <CheckCircle2 className="size-3.5" /> Unblock
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={deviceAction.isPending}
                              onClick={() =>
                                deviceAction.mutate({
                                  deviceRecordId: d.id,
                                  action: "block",
                                  blockHours: 24,
                                  reason: "Temporarily blocked by administrator (24h)",
                                })
                              }
                            >
                              <ShieldAlert className="size-3.5" /> Block 24h
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={deviceAction.isPending}
                            onClick={() =>
                              deviceAction.mutate({ deviceRecordId: d.id, action: "remove" })
                            }
                          >
                            <Trash2 className="size-3.5" /> Remove
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
            <AdminPagination
              page={data.page}
              pageSize={pageSize}
              total={data.total}
              totalPages={data.totalPages}
              isFetching={query.isFetching}
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
              itemLabel="devices"
            />
          </div>
        </TabsContent>

        <TabsContent value="history">
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="bg-background/70 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3">Time</th>
                  <th className="p-3">User</th>
                  <th className="p-3">Device</th>
                  <th className="p-3">Event</th>
                  <th className="p-3">Actor / Details</th>
                </tr>
              </thead>
              <tbody>
                {data.events.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-muted-foreground">
                      No device registration history recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.events.map((ev) => (
                    <tr key={ev.id} className="border-t border-border">
                      <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">
                        {formatDateTime(ev.created_at)}
                      </td>
                      <td className="p-3 text-xs">{ev.userEmail}</td>
                      <td className="p-3">
                        <span className="font-medium">{ev.device_name || "Device"}</span>{" "}
                        <span className="text-xs text-muted-foreground">({ev.device_type})</span>
                      </td>
                      <td className="p-3 font-mono text-xs font-semibold">{ev.event_type}</td>
                      <td className="p-3 font-mono text-xs text-muted-foreground">
                        {ev.actorEmail ? `by ${ev.actorEmail} · ` : ""}
                        {JSON.stringify(ev.details)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

const StatTile = memo(function StatTile({
  icon: Icon,
  label,
  value,
  accent = "text-foreground",
}: {
  icon: typeof Users;
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 text-primary" />
        <span className="truncate">{label}</span>
      </div>
      <p className={`mt-2 font-display text-2xl sm:text-3xl ${accent}`}>{value}</p>
    </div>
  );
});
