import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Globe,
  Laptop,
  LogOut,
  Monitor,
  ShieldAlert,
  Smartphone,
  Trash2,
} from "lucide-react";
import { listMyDevicesFn, removeMyDeviceFn } from "@/lib/devices.functions";
import type { PublicDeviceItem } from "@/lib/devices.server";
import { getOrCreateWebDeviceId } from "@/lib/web-device-id";
import { formatDate, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ms/PageHeader";

export function DeviceTypeIcon({ type, className = "size-5" }: { type: string; className?: string }) {
  const lower = type.toLowerCase();
  if (lower === "android" || lower === "iphone") return <Smartphone className={className} />;
  if (lower === "mac") return <Laptop className={className} />;
  if (lower === "windows" || lower === "linux") return <Monitor className={className} />;
  return <Globe className={className} />;
}

export function MyDevicesPanel({ onCurrentDeviceRemoved }: { onCurrentDeviceRemoved?: () => void }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listMyDevicesFn);
  const removeFn = useServerFn(removeMyDeviceFn);
  const [currentDeviceId, setCurrentDeviceId] = useState<string>("");

  useEffect(() => {
    void getOrCreateWebDeviceId().then(setCurrentDeviceId);
  }, []);

  const query = useQuery({
    queryKey: ["my-devices", currentDeviceId],
    enabled: Boolean(currentDeviceId),
    queryFn: () => listFn({ data: { currentDeviceId } }),
  });

  const actionMutation = useMutation({
    mutationFn: async (vars: { device: PublicDeviceItem; action: "remove" | "revoke" }) => {
      return removeFn({
        data: {
          deviceRecordId: vars.device.id,
          action: vars.action,
        },
      });
    },
    onSuccess: (_res, vars) => {
      toast.success(
        vars.action === "remove"
          ? `Removed "${vars.device.deviceName}" from your account.`
          : `Logged out "${vars.device.deviceName}" remotely.`,
      );
      qc.invalidateQueries({ queryKey: ["my-devices"] });
      if (vars.device.isCurrentDevice && onCurrentDeviceRemoved) {
        onCurrentDeviceRemoved();
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || "Could not update device.");
    },
  });

  if (query.isLoading || !currentDeviceId) {
    return (
      <div className="py-16">
        <Spinner />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-center">
        <p className="font-semibold text-destructive">Could not load your registered devices.</p>
        <Button className="mt-4" variant="secondary" onClick={() => query.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const { devices, activeCount, maxDevices, remainingSlots, summary } = query.data;
  const pct = Math.min(100, Math.round((activeCount / Math.max(1, maxDevices)) * 100));

  return (
    <div className="space-y-6">
      {/* Connected Devices Slot Summary */}
      <div className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-3xl">My Devices</h2>
            <p className="mt-1 text-sm font-medium text-foreground">{summary}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Devices are counted across both the Movie Room website and Android app. Remove or remotely log out any device to free up a slot.
            </p>
          </div>
          <Badge
            className={
              remainingSlots === 0
                ? "bg-destructive/15 text-destructive"
                : "bg-success/15 text-success"
            }
          >
            {remainingSlots === 0
              ? "No device slots remaining"
              : `${remainingSlots} ${remainingSlots === 1 ? "slot" : "slots"} remaining`}
          </Badge>
        </div>

        <div className="mt-4 h-2 overflow-hidden rounded-full bg-background">
          <div
            className={`h-full rounded-full transition-all ${
              remainingSlots === 0 ? "bg-destructive" : "bg-primary"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Device List */}
      {devices.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No registered devices found yet.
        </p>
      ) : (
        <div className="space-y-3">
          {devices.map((dev) => (
            <div
              key={dev.id}
              className={`flex flex-col gap-4 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5 ${
                dev.isCurrentDevice
                  ? "border-primary/50 bg-primary/5"
                  : "border-border bg-surface"
              }`}
            >
              <div className="flex items-start gap-3.5">
                <div
                  className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${
                    dev.isCurrentDevice
                      ? "bg-primary/20 text-primary"
                      : "bg-background text-muted-foreground"
                  }`}
                >
                  <DeviceTypeIcon type={dev.deviceType} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-foreground">{dev.deviceName}</p>
                    {dev.isCurrentDevice && (
                      <Badge className="bg-primary/20 text-primary">This device</Badge>
                    )}
                    <Badge variant="outline" className="text-xs">
                      {dev.deviceType} · {dev.platform === "android" ? "Android App" : "Web"}
                    </Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Registered: {formatDate(dev.registeredAt)}</span>
                    <span>Last active: {formatDateTime(dev.lastActiveAt)}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={actionMutation.isPending}
                  onClick={() => actionMutation.mutate({ device: dev, action: "revoke" })}
                >
                  <LogOut className="size-3.5" /> Log out remotely
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={actionMutation.isPending}
                  onClick={() => actionMutation.mutate({ device: dev, action: "remove" })}
                >
                  <Trash2 className="size-3.5" /> Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Blocking device-limit screen/dialog displayed when a user attempts to log in on a 4th device.
 * Lets the user remove one existing device right away to free a slot and continue logging in.
 */
export function DeviceLimitBlockedCard({
  message,
  devices,
  maxDevices,
  busyDeviceId,
  onRemoveDevice,
  onCancel,
}: {
  message: string;
  devices: PublicDeviceItem[];
  maxDevices: number;
  busyDeviceId: string | null;
  onRemoveDevice: (deviceId: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-destructive" />
        <div>
          <h2 className="font-semibold text-foreground">Device Limit Reached ({devices.length}/{maxDevices})</h2>
          <p className="mt-1 text-sm text-destructive">{message}</p>
        </div>
      </div>

      <div className="space-y-2.5">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Select an existing device to remove
        </p>
        {devices.map((dev) => (
          <div
            key={dev.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background p-3.5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface text-muted-foreground">
                <DeviceTypeIcon type={dev.deviceType} className="size-4" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{dev.deviceName}</p>
                <p className="text-xs text-muted-foreground">
                  {dev.deviceType} · Active {formatDate(dev.lastActiveAt)}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busyDeviceId !== null}
              onClick={() => onRemoveDevice(dev.id)}
            >
              {busyDeviceId === dev.id ? "Removing…" : "Remove"}
            </Button>
          </div>
        ))}
      </div>

      <Button type="button" variant="ghost" className="w-full" onClick={onCancel}>
        Cancel &amp; return to login
      </Button>
    </div>
  );
}
