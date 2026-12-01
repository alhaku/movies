import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  Megaphone,
  RotateCcw,
  Save,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react";
import {
  getAdminMaintenanceSettingsFn,
  updateAdminMaintenanceSettingsFn,
} from "@/lib/maintenance.functions";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ms/PageHeader";

const DEFAULT_HEADING = "We’ll Be Back Soon!";
const DEFAULT_DESCRIPTION =
  "We’re currently performing scheduled maintenance to improve your streaming experience. We’ll be back shortly with an even better Movie Stream.";

export const Route = createFileRoute("/_authenticated/admin/maintenance")({
  head: () => ({
    meta: [
      { title: "Maintenance Mode — MovieStream Admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminMaintenancePage,
});

function toDateTimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDateTimeLocalValue(localStr: string): string | null {
  const trimmed = localStr.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function AdminMaintenancePage() {
  const qc = useQueryClient();
  const fetchSettings = useServerFn(getAdminMaintenanceSettingsFn);
  const saveSettings = useServerFn(updateAdminMaintenanceSettingsFn);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["admin-maintenance-settings"],
    queryFn: () => fetchSettings(),
    staleTime: 10_000,
  });

  const [enabled, setEnabled] = useState(false);
  const [title, setTitle] = useState(DEFAULT_HEADING);
  const [message, setMessage] = useState(DEFAULT_DESCRIPTION);
  const [announcement, setAnnouncement] = useState("");
  const [endTimeLocal, setEndTimeLocal] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!data || dirty) return;
    setEnabled(data.maintenance_enabled);
    setTitle(data.maintenance_title || DEFAULT_HEADING);
    setMessage(data.maintenance_message || DEFAULT_DESCRIPTION);
    setAnnouncement(data.maintenance_announcement || "");
    setEndTimeLocal(toDateTimeLocalValue(data.maintenance_end_time));
  }, [data, dirty]);

  const saveMut = useMutation({
    mutationFn: (payload: {
      maintenance_enabled: boolean;
      maintenance_title: string;
      maintenance_message: string;
      maintenance_announcement: string;
      maintenance_end_time: string | null;
    }) => saveSettings({ data: payload }),
    onSuccess: (updated) => {
      setDirty(false);
      setEnabled(updated.maintenance_enabled);
      setTitle(updated.maintenance_title);
      setMessage(updated.maintenance_message);
      setAnnouncement(updated.maintenance_announcement);
      setEndTimeLocal(toDateTimeLocalValue(updated.maintenance_end_time));
      qc.setQueryData(["admin-maintenance-settings"], updated);
      qc.invalidateQueries({ queryKey: ["maintenance-public-status"] });

      if (updated.maintenance_enabled) {
        toast.success(
          "Maintenance Mode ENABLED. Regular visitors are now seeing the maintenance screen while admin access remains active.",
        );
      } else {
        toast.success(
          "Maintenance Mode DISABLED. Normal website and streaming access has been restored immediately.",
        );
      }
    },
    onError: (e: Error) => {
      toast.error(e.message || "Failed to save maintenance mode settings.");
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanMessage = message.trim();
    if (!cleanTitle) {
      toast.error("Please enter a maintenance heading.");
      return;
    }
    if (!cleanMessage) {
      toast.error("Please enter a maintenance description.");
      return;
    }
    const endIso = fromDateTimeLocalValue(endTimeLocal);
    if (endTimeLocal.trim() && !endIso) {
      toast.error("Estimated return date and time is invalid.");
      return;
    }

    saveMut.mutate({
      maintenance_enabled: enabled,
      maintenance_title: cleanTitle,
      maintenance_message: cleanMessage,
      maintenance_announcement: announcement.trim(),
      maintenance_end_time: endIso,
    });
  }

  function handleResetCopy() {
    setTitle(DEFAULT_HEADING);
    setMessage(DEFAULT_DESCRIPTION);
    setAnnouncement("");
    setEndTimeLocal("");
    setDirty(true);
  }

  if (isLoading && !data) return <Spinner />;

  if (isError) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl sm:text-5xl">Maintenance Mode</h1>
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-5 text-sm">
          <p className="font-semibold text-foreground">Could not load maintenance settings</p>
          <p className="mt-1 text-muted-foreground">
            {error instanceof Error ? error.message : "Please try again."}
          </p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const liveEnabled = data?.maintenance_enabled ?? false;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl sm:text-5xl">Maintenance Mode</h1>
          <p className="text-sm text-muted-foreground">
            Control site-wide maintenance access across desktop, mobile, and streaming APIs while
            keeping the Admin Dashboard fully accessible.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <Link to="/maintenance" search={{ preview: "1" }}>
              <Eye className="size-4" /> Preview Maintenance Page
            </Link>
          </Button>
        </div>
      </div>

      {/* Live Status Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 transition-colors ${
          liveEnabled
            ? "border-destructive/45 bg-destructive/10"
            : "border-success/35 bg-success/10"
        }`}
      >
        <div className="flex items-start gap-3">
          {liveEnabled ? (
            <AlertTriangle className="mt-0.5 size-6 shrink-0 text-destructive" />
          ) : (
            <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" />
          )}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-foreground">
                {liveEnabled
                  ? "Maintenance Mode is Currently ACTIVE"
                  : "Movie Stream is Live & Operational"}
              </p>
              <Badge
                className={
                  liveEnabled
                    ? "bg-destructive/20 text-destructive"
                    : "bg-success/20 text-success"
                }
              >
                {liveEnabled ? "HTTP 503 ENFORCED" : "NORMAL ACCESS"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {liveEnabled
                ? "Regular users and new visitors are redirected to the Maintenance page and blocked from streaming APIs. Administrators retain full dashboard access."
                : "All visitors and subscribers can browse the catalog, sign in, and stream movies normally."}
            </p>
            {data?.updated_at && (
              <p className="text-[11px] text-muted-foreground/80">
                Last saved {formatDateTime(data.updated_at)}
                {data.updated_by_email ? ` by ${data.updated_by_email}` : ""}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Main Configuration Form */}
      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-5 rounded-2xl border border-border bg-surface p-5 sm:p-6 lg:col-span-2">
          {/* Master ON/OFF Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-background p-4">
            <div className="space-y-1">
              <Label
                htmlFor="maintenance-enabled-switch"
                className="flex items-center gap-2 text-base font-semibold text-foreground"
              >
                <Wrench className="size-4 text-primary" />
                Enable Maintenance Mode
              </Label>
              <p className="text-xs text-muted-foreground">
                Turn ON to activate maintenance mode immediately across the entire application after
                saving.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span
                className={`text-xs font-bold tracking-wider uppercase ${
                  enabled ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {enabled ? "ON" : "OFF"}
              </span>
              <Switch
                id="maintenance-enabled-switch"
                checked={enabled}
                onCheckedChange={(checked) => {
                  setEnabled(checked);
                  setDirty(true);
                }}
              />
            </div>
          </div>

          {/* Custom Heading */}
          <div className="space-y-2">
            <Label htmlFor="maintenance-title">Custom Maintenance Heading</Label>
            <Input
              id="maintenance-title"
              value={title}
              maxLength={120}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
              placeholder={DEFAULT_HEADING}
              className="bg-background"
            />
            <p className="text-xs text-muted-foreground">
              Displayed prominently as the main cinema headline ({title.length}/120).
            </p>
          </div>

          {/* Custom Description */}
          <div className="space-y-2">
            <Label htmlFor="maintenance-message">Custom Maintenance Description</Label>
            <Textarea
              id="maintenance-message"
              rows={4}
              value={message}
              maxLength={600}
              onChange={(e) => {
                setMessage(e.target.value);
                setDirty(true);
              }}
              placeholder={DEFAULT_DESCRIPTION}
              className="bg-background"
            />
            <p className="text-xs text-muted-foreground">
              Supporting message explaining the scheduled maintenance ({message.length}/600).
            </p>
          </div>

          {/* Optional Announcement */}
          <div className="space-y-2">
            <Label htmlFor="maintenance-announcement" className="flex items-center gap-1.5">
              <Megaphone className="size-3.5 text-primary" />
              Maintenance Announcement (Optional)
            </Label>
            <Textarea
              id="maintenance-announcement"
              rows={3}
              value={announcement}
              maxLength={400}
              onChange={(e) => {
                setAnnouncement(e.target.value);
                setDirty(true);
              }}
              placeholder="Optional notice (e.g. Upgrading streaming servers for faster 4K playback. Follow WhatsApp updates for alerts.)"
              className="bg-background"
            />
            <p className="text-xs text-muted-foreground">
              Leave blank to hide the announcement box ({announcement.length}/400).
            </p>
          </div>

          {/* Optional Estimated Return Date & Time */}
          <div className="space-y-2">
            <Label htmlFor="maintenance-end-time" className="flex items-center gap-1.5">
              <CalendarClock className="size-3.5 text-gold" />
              Estimated Return Date &amp; Time (Optional)
            </Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="maintenance-end-time"
                type="datetime-local"
                value={endTimeLocal}
                onChange={(e) => {
                  setEndTimeLocal(e.target.value);
                  setDirty(true);
                }}
                className="max-w-xs bg-background"
              />
              {endTimeLocal && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setEndTimeLocal("");
                    setDirty(true);
                  }}
                >
                  <X className="size-4" /> Clear Time
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Only displayed on the Maintenance Page when explicitly configured here. No fake
              countdown is ever shown when left empty.
            </p>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saveMut.isPending}
              onClick={handleResetCopy}
            >
              <RotateCcw className="size-4" /> Reset Default Copy
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button asChild type="button" variant="secondary">
                <Link to="/maintenance" search={{ preview: "1" }}>
                  <Eye className="size-4" /> Preview Maintenance Page
                </Link>
              </Button>
              <Button type="submit" variant="hero" disabled={saveMut.isPending}>
                <Save className="size-4" />
                {saveMut.isPending ? "Saving…" : "Save Changes"}
              </Button>
            </div>
          </div>
        </div>

        {/* Side Security & Behavior Summary */}
        <aside className="space-y-4">
          <div className="rounded-2xl border border-border bg-surface p-5">
            <h2 className="mb-3 flex items-center gap-2 text-xl">
              <ShieldCheck className="size-5 text-primary" /> Backend Protection
            </h2>
            <ul className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
              <li className="rounded-lg border border-border bg-background p-3">
                <strong className="block text-foreground">Server-Side HTTP 503 Enforcement</strong>
                Direct URL visits (movies, series, watch pages, downloads, and streaming APIs) are
                blocked on the server with HTTP 503 and cannot be bypassed from the browser.
              </li>
              <li className="rounded-lg border border-border bg-background p-3">
                <strong className="block text-foreground">Admin Access Always Preserved</strong>
                Administrators can still sign in at <code className="text-foreground">/auth</code>,
                manage <code className="text-foreground">/admin</code>, edit messages, and disable
                maintenance mode at any time.
              </li>
              <li className="rounded-lg border border-border bg-background p-3">
                <strong className="block text-foreground">Instant Restoration (No Cache Clear)</strong>
                Maintenance responses use strict <code className="text-foreground">no-store</code>{" "}
                headers and automatic live recovery polling so users regain access immediately when
                you turn Maintenance Mode OFF.
              </li>
              <li className="rounded-lg border border-border bg-background p-3">
                <strong className="block text-foreground">Database-Persisted State</strong>
                Settings are stored in <code className="text-foreground">public.app_settings</code>{" "}
                and survive server restarts and redeployments without altering user accounts,
                movies, or payments.
              </li>
            </ul>
          </div>
        </aside>
      </form>
    </div>
  );
}
