import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Clock,
  Cog,
  Eye,
  Film,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/ms/Logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { getPublicMaintenanceStatusFn } from "@/lib/maintenance.functions";
import type { PublicMaintenanceStatus } from "@/lib/maintenance.server";

const DEFAULT_STATUS: PublicMaintenanceStatus = {
  maintenance_enabled: true,
  maintenance_title: "We’ll Be Back Soon!",
  maintenance_message:
    "We’re currently performing scheduled maintenance to improve your streaming experience. We’ll be back shortly with an even better Movie Stream.",
  maintenance_announcement: "",
  maintenance_end_time: null,
  updated_at: "",
};

export const Route = createFileRoute("/maintenance")({
  validateSearch: (s: Record<string, unknown>): { preview?: string | undefined } => ({
    preview: s["preview"] === "1" || s["preview"] === "true" ? "1" : undefined,
  }),
  loader: async () => {
    try {
      return await getPublicMaintenanceStatusFn();
    } catch {
      return DEFAULT_STATUS;
    }
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.maintenance_title || "We’ll Be Back Soon!"} — MovieStream` },
      {
        name: "description",
        content:
          loaderData?.maintenance_message ||
          "Movie Stream is currently performing scheduled maintenance.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: MaintenancePage,
});

function formatRemainingTime(endIso: string, nowMs: number): string | null {
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(endMs)) return null;
  const diffSec = Math.floor((endMs - nowMs) / 1000);
  if (diffSec <= 0) return "Wrapping up shortly";
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m remaining`;
  if (hours > 0) return `${hours}h ${mins}m remaining`;
  if (mins > 0) return `${mins}m ${secs}s remaining`;
  return `${secs}s remaining`;
}

function formatReturnDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
}

function CinematicMaintenanceEmblem() {
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto flex size-24 items-center justify-center sm:size-28"
    >
      {/* Ambient cinema crimson glow */}
      <div className="absolute inset-0 rounded-full bg-primary/25 blur-2xl" />
      <div className="relative flex size-20 items-center justify-center rounded-2xl border border-primary/35 bg-card/90 shadow-glow sm:size-24">
        {/* Outer rotating gear */}
        <Cog
          className="size-12 text-primary/90 animate-maintenance-spin sm:size-14"
          strokeWidth={1.6}
        />
        {/* Inner counter-rotating accent gear */}
        <div className="absolute -bottom-2 -right-2 flex size-9 items-center justify-center rounded-xl border border-border bg-surface shadow-card sm:size-10">
          <Wrench className="size-4 text-gold sm:size-5" strokeWidth={2} />
        </div>
        {/* Subtle film emblem accent */}
        <div className="absolute -left-2 -top-2 flex size-8 items-center justify-center rounded-lg border border-primary/30 bg-background/95">
          <Film className="size-4 text-primary animate-maintenance-spin-reverse" strokeWidth={1.8} />
        </div>
      </div>
    </div>
  );
}

export function MaintenanceScreenView({
  status,
  isPreview = false,
  isAdmin = false,
  checking = false,
  onCheckStatus,
}: {
  status: PublicMaintenanceStatus;
  isPreview?: boolean;
  isAdmin?: boolean;
  checking?: boolean;
  onCheckStatus?: () => void;
}) {
  const [hydrated, setHydrated] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  useEffect(() => {
    setHydrated(true);
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    if (!hydrated || !status.maintenance_end_time) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hydrated, status.maintenance_end_time]);

  const title = status.maintenance_title?.trim() || DEFAULT_STATUS.maintenance_title;
  const message = status.maintenance_message?.trim() || DEFAULT_STATUS.maintenance_message;
  const announcement = status.maintenance_announcement?.trim() || "";
  const endTime = status.maintenance_end_time;
  const remainingLabel =
    hydrated && endTime && nowMs > 0 ? formatRemainingTime(endTime, nowMs) : null;

  return (
    <div
      data-ms-maintenance-page="true"
      className="relative flex min-h-[100dvh] w-full flex-col items-center justify-between overflow-hidden bg-background px-4 py-6 text-foreground sm:px-6 sm:py-10"
    >
      {/* Subtle cinematic radial spotlights and vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-36 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-primary/15 blur-[130px]" />
        <div className="absolute bottom-[-160px] right-[-120px] h-[380px] w-[520px] rounded-full bg-gold/10 blur-[130px]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,transparent_0%,var(--background)_75%)]" />
        {/* Subtle film-strip perforations along desktop edges */}
        <div className="hidden lg:flex fixed inset-y-0 left-5 w-4 flex-col justify-around py-10 opacity-15">
          {Array.from({ length: 12 }).map((_, i) => (
            <span key={`fl-${i}`} className="h-5 w-3 rounded-[3px] border border-foreground/40" />
          ))}
        </div>
        <div className="hidden lg:flex fixed inset-y-0 right-5 w-4 flex-col justify-around py-10 opacity-15">
          {Array.from({ length: 12 }).map((_, i) => (
            <span key={`fr-${i}`} className="h-5 w-3 rounded-[3px] border border-foreground/40" />
          ))}
        </div>
      </div>

      {/* Optional Admin Preview Banner */}
      {isPreview && isAdmin ? (
        <div className="relative z-10 mb-4 flex w-full max-w-2xl flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-warning backdrop-blur-md">
          <div className="flex items-center gap-2 font-medium">
            <Eye className="size-4 shrink-0" />
            <span>
              Admin Preview Mode — Viewing the live maintenance screen without affecting your admin
              session.
            </span>
          </div>
          <Link
            to="/admin/maintenance"
            className="inline-flex items-center gap-1.5 rounded-lg border border-warning/40 bg-background/70 px-3 py-1 font-semibold text-foreground transition-colors hover:bg-background"
          >
            <ArrowLeft className="size-3.5" /> Back to Settings
          </Link>
        </div>
      ) : (
        <div className="h-2" />
      )}

      {/* Main Cinematic Maintenance Card */}
      <div className="relative z-10 mx-auto my-auto w-full max-w-2xl animate-fade-up">
        {/* Movie Stream Brand Header */}
        <div className="mb-7 flex items-center justify-center gap-3">
          <LogoMark className="size-10 sm:size-11" />
          <span className="font-display text-3xl leading-none tracking-wider text-foreground sm:text-4xl">
            Movie<span className="text-primary">Stream</span>
          </span>
        </div>

        <section
          aria-labelledby="maintenance-heading"
          className="relative overflow-hidden rounded-3xl border border-border bg-surface/90 p-6 text-center shadow-card backdrop-blur-xl sm:p-10 md:p-12"
        >
          {/* Top crimson accent beam */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-primary opacity-85"
          />

          {/* Animated Construction / Cinema Gear Illustration */}
          <CinematicMaintenanceEmblem />

          {/* Status Indicator */}
          <div className="mt-7 flex justify-center">
            <Badge
              variant="outline"
              className="gap-2 border-primary/40 bg-primary/10 px-3.5 py-1.5 text-[11px] font-bold tracking-[0.18em] text-primary uppercase"
            >
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-primary" />
              </span>
              SYSTEM UNDER MAINTENANCE
            </Badge>
          </div>

          {/* Main Heading */}
          <h1
            id="maintenance-heading"
            className="mt-5 font-display text-4xl leading-none tracking-wide text-foreground sm:text-6xl"
          >
            {title}
          </h1>

          {/* Supporting Description */}
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {message}
          </p>

          {/* Optional Admin-Configured Announcement */}
          {announcement && (
            <div className="mx-auto mt-6 max-w-lg rounded-2xl border border-primary/25 bg-primary/8 px-4 py-3.5 text-left">
              <div className="flex items-start gap-3">
                <Megaphone className="mt-0.5 size-4 shrink-0 text-primary" />
                <div className="min-w-0 space-y-1">
                  <p className="text-[11px] font-bold tracking-wider text-primary uppercase">
                    Maintenance Announcement
                  </p>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                    {announcement}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Optional Admin-Configured Estimated Return Date & Time (NEVER fake) */}
          {endTime && (
            <div className="mx-auto mt-5 flex max-w-lg flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-2xl border border-border bg-background/70 px-4 py-3 text-xs sm:text-sm">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <Clock className="size-4 shrink-0 text-gold" />
                <span>Estimated Return:</span>
              </div>
              <span className="font-semibold text-foreground">
                {hydrated ? formatReturnDateTime(endTime) : endTime}
              </span>
              {remainingLabel && (
                <span className="rounded-md bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">
                  {remainingLabel}
                </span>
              )}
            </div>
          )}

          {/* Animated Cinematic Progress / Loading Indicator */}
          <div className="mx-auto mt-7 max-w-md space-y-2">
            <div
              role="progressbar"
              aria-label="Scheduled maintenance in progress"
              aria-busy="true"
              className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-gradient-primary shadow-glow animate-maintenance-progress" />
            </div>
          </div>

          {/* Friendly Patience Note */}
          <p className="mx-auto mt-6 max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
            Thank you for your patience. Your entertainment experience is worth the wait.
          </p>

          {/* Refresh / Retry Action */}
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              variant="hero"
              size="lg"
              disabled={checking}
              onClick={onCheckStatus}
              className="min-w-[180px]"
            >
              <RefreshCw className={`size-4 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Checking Status…" : "Refresh Status"}
            </Button>
            {isAdmin && (
              <Button asChild variant="secondary" size="lg">
                <Link to="/admin/maintenance">
                  <ShieldCheck className="size-4 text-primary" />
                  Admin Dashboard
                </Link>
              </Button>
            )}
          </div>
        </section>
      </div>

      {/* Minimal Footer with Discreet Admin Sign-In Access */}
      <footer className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-muted-foreground/80">
        <span>© {new Date().getUTCFullYear()} MovieStream</span>
        <span aria-hidden="true">·</span>
        <Link
          to="/auth"
          search={{ redirect: "/admin" }}
          className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
        >
          <ShieldCheck className="size-3.5" />
          Admin Sign In
        </Link>
      </footer>
    </div>
  );
}

function MaintenancePage() {
  const initialStatus = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  const qc = useQueryClient();
  const { isAdmin } = useAuth();

  const [status, setStatus] = useState<PublicMaintenanceStatus>(initialStatus);
  const [checking, setChecking] = useState(false);
  const restoredRef = useRef(false);
  const isPreview = search.preview === "1" && isAdmin;

  const handleServiceRestored = useCallback(async () => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    toast.success("Maintenance complete — Movie Stream is back online!");
    await qc.invalidateQueries();
    await router.navigate({ to: "/", replace: true });
  }, [qc, router]);

  const checkLiveStatus = useCallback(
    async (manual: boolean) => {
      if (manual) setChecking(true);
      try {
        const res = await fetch("/api/maintenance/status", {
          method: "GET",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const data = (await res.json()) as PublicMaintenanceStatus & { ok?: boolean };
        if (typeof data.maintenance_enabled === "boolean") {
          setStatus({
            maintenance_enabled: data.maintenance_enabled,
            maintenance_title: data.maintenance_title,
            maintenance_message: data.maintenance_message,
            maintenance_announcement: data.maintenance_announcement ?? "",
            maintenance_end_time: data.maintenance_end_time ?? null,
            updated_at: data.updated_at ?? "",
          });

          if (!data.maintenance_enabled && !isPreview) {
            await handleServiceRestored();
            return;
          }
          if (manual) {
            toast.info(
              "Maintenance is still in progress. We’ll restore access automatically as soon as we’re back.",
            );
          }
        }
      } catch {
        if (manual) {
          toast.error("Still checking service availability. Please try again in a moment.");
        }
      } finally {
        if (manual) setChecking(false);
      }
    },
    [handleServiceRestored, isPreview],
  );

  // If maintenance is already OFF on direct visit (non-preview), restore normal site immediately
  useEffect(() => {
    if (!isPreview && initialStatus && !initialStatus.maintenance_enabled) {
      void handleServiceRestored();
    }
  }, [initialStatus, isPreview, handleServiceRestored]);

  // Poll every 15s and on tab focus so users regain access immediately when maintenance ends
  useEffect(() => {
    if (isPreview) return;
    const interval = window.setInterval(() => {
      void checkLiveStatus(false);
    }, 15_000);
    const onFocus = () => {
      void checkLiveStatus(false);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [checkLiveStatus, isPreview]);

  return (
    <MaintenanceScreenView
      status={status}
      isPreview={isPreview}
      isAdmin={isAdmin}
      checking={checking}
      onCheckStatus={() => void checkLiveStatus(true)}
    />
  );
}
