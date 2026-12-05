import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Check, Crown, Download, Loader2, Lock, Pause, Play, RotateCcw, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth, useSubscription } from "@/hooks/use-auth";
import {
  buildDownloadId,
  downloadManager,
  type DownloadRecord,
  type DownloadTargetRef,
  type RefreshDownloadUrlResult,
} from "@/lib/download-manager";
import { isSubscriptionActive } from "@/lib/subscription-rules";
import { getDownload, getViewingAccessStatus } from "@/lib/stream.functions";
import { cn } from "@/lib/utils";

function formatFileSize(bytes: number | null | undefined): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/** True when the signed-in user currently has premium (cancelled subs count until expiry). */
export function usePremium() {
  const { user, isAdmin } = useAuth();
  const { data: sub } = useSubscription();
  const fetchAccess = useServerFn(getViewingAccessStatus);
  const { data: serverAccess } = useQuery({
    queryKey: ["viewing-access", user?.id],
    enabled: !!user,
    staleTime: 30_000,
    retry: false,
    queryFn: () => fetchAccess(),
  });

  if (!user) return false;
  if (serverAccess) return serverAccess.hasUnlimitedAccess;
  return isAdmin || isSubscriptionActive(sub?.expires_at);
}

export function PremiumCrown({ className }: { className?: string }) {
  return (
    <span title="Premium member" aria-label="Premium member" className={cn("inline-flex items-center text-warning", className)}>
      <Crown className="size-[1em] fill-current" />
    </span>
  );
}

type DownloadButtonTarget = { movieId: string } | { episodeId: string };

type DownloadButtonProps = DownloadButtonTarget & {
  compact?: boolean;
  className?: string;
};

export function DownloadButton(props: DownloadButtonProps) {
  const { user } = useAuth();
  const premium = usePremium();
  const fetchDl = useServerFn(getDownload);
  const [status, setStatus] = useState<"idle" | "preparing" | "started">("idle");
  const [record, setRecord] = useState<DownloadRecord | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const { compact = false, className } = props;

  const movieId = "movieId" in props ? props.movieId : null;
  const episodeId = "episodeId" in props ? props.episodeId : null;

  const target: DownloadTargetRef = useMemo(
    () =>
      movieId !== null
        ? { kind: "movie", movieId }
        : { kind: "episode", episodeId: episodeId ?? "" },
    [movieId, episodeId],
  );
  const downloadId = useMemo(() => buildDownloadId(target), [target]);

  useEffect(() => {
    const unsubscribe = downloadManager.subscribe((records) => {
      const found = records.find((r) => r.id === downloadId) ?? null;
      setRecord(found);
    });
    return () => {
      unsubscribe();
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, [downloadId]);

  if (!user || !premium) {
    if (compact) {
      return (
        <Button
          asChild
          variant="glass"
          size="icon"
          title="Subscribe to download"
          aria-label="Download requires premium"
          className={cn("size-10 shrink-0 rounded-full", className)}
          onClick={(e: MouseEvent) => e.stopPropagation()}
        >
          <Link to="/plans">
            <Lock className="size-4" />
          </Link>
        </Button>
      );
    }
    return (
      <Button asChild variant="glass" size="xl" title="Downloads are for premium members" className={className}>
        <Link to="/plans">
          <Lock /> Download · Premium
        </Link>
      </Button>
    );
  }

  async function refreshDownloadUrl(t: DownloadTargetRef): Promise<RefreshDownloadUrlResult> {
    try {
      const payload =
        t.kind === "movie" ? { movieId: t.movieId } : { episodeId: t.episodeId };
      const res = await fetchDl({ data: payload });
      if (res.ok) {
        return {
          ok: true,
          url: res.url,
          filename: res.filename,
          sizeBytes: res.sizeBytes,
        };
      }
      return {
        ok: false,
        reason: res.reason,
        ...("message" in res && res.message ? { message: res.message } : {}),
      };
    } catch {
      return { ok: false, reason: "network" };
    }
  }

  async function handleClick(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (status === "preparing") return;

    // Pause if actively downloading
    if (record && (record.status === "downloading" || record.status === "queued")) {
      downloadManager.pause(downloadId);
      toast.info("Download paused — progress saved.");
      return;
    }

    // Resume from saved byte offset if paused, waiting for network, or interrupted
    if (
      record &&
      (record.status === "paused" ||
        record.status === "waiting-network" ||
        record.status === "failed")
    ) {
      await downloadManager.resume(downloadId);
      toast.info("Resuming download from saved progress...");
      return;
    }

    setStatus("preparing");
    try {
      const payload = movieId !== null ? { movieId } : { episodeId: episodeId ?? "" };
      const r = await fetchDl({ data: payload });

      if (!r.ok) {
        if (r.reason === "premium-required") {
          toast.error("Downloads require an active premium subscription.");
        } else if (r.reason === "source-unavailable") {
          toast.error(r.message || "This title's video file is currently unavailable for download.");
        } else {
          toast.error("This title isn't available to download yet.");
        }
        setStatus("idle");
        return;
      }

      const started = await downloadManager.startOrResume({
        target,
        url: r.url,
        filename: r.filename,
        sizeBytes: r.sizeBytes,
        refreshUrl: refreshDownloadUrl,
      });

      const sizeLabel = formatFileSize(r.sizeBytes);
      toast.success(
        sizeLabel
          ? `Download started — ${r.filename} (${sizeLabel})`
          : `Download started — ${r.filename}`,
      );

      if (started.mode === "native") {
        setStatus("started");
        if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = window.setTimeout(() => {
          resetTimerRef.current = null;
          setStatus("idle");
        }, 3000);
      } else {
        setStatus("idle");
      }
    } catch {
      toast.error("Couldn't start the download. Check your connection and try again.");
      setStatus("idle");
    }
  }

  const pct =
    record && record.totalBytes && record.totalBytes > 0
      ? Math.min(100, Math.max(0, Math.round((record.downloadedBytes / record.totalBytes) * 100)))
      : null;

  const isDownloading = record?.status === "downloading" || record?.status === "queued";
  const isWaitingNetwork = record?.status === "waiting-network";
  const isPaused = record?.status === "paused";
  const isFailed = record?.status === "failed";
  const isCompleted = record?.status === "completed" || status === "started";

  if (compact) {
    const label =
      status === "preparing"
        ? "Preparing download"
        : isDownloading
          ? `Pause download (${pct !== null ? `${pct}%` : "in progress"})`
          : isWaitingNetwork
            ? `Waiting for network (${pct !== null ? `${pct}%` : "paused"}) — tap to retry`
            : isPaused
              ? `Resume download (${pct !== null ? `${pct}%` : "saved"})`
              : isFailed
                ? "Retry download from saved progress"
                : isCompleted
                  ? "Downloaded"
                  : "Download video";

    return (
      <Button
        type="button"
        variant="glass"
        size="icon"
        disabled={status === "preparing"}
        onClick={handleClick}
        aria-label={label}
        title={label}
        className={cn("size-10 shrink-0 rounded-full", className)}
      >
        {status === "preparing" ? (
          <Loader2 className="size-4 animate-spin" />
        ) : isDownloading ? (
          <Pause className="size-4 text-primary" />
        ) : isWaitingNetwork ? (
          <WifiOff className="size-4 text-warning" />
        ) : isPaused ? (
          <Play className="size-4 fill-current text-warning" />
        ) : isFailed ? (
          <RotateCcw className="size-4 text-destructive" />
        ) : isCompleted ? (
          <Check className="size-4 text-success" />
        ) : (
          <Download className="size-4" />
        )}
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant="glass"
      size="xl"
      disabled={status === "preparing"}
      onClick={handleClick}
      className={className}
    >
      {status === "preparing" ? (
        <>
          <Loader2 className="size-4 animate-spin" /> Preparing download...
        </>
      ) : isDownloading ? (
        <>
          <Pause className="size-4 text-primary" />{" "}
          {pct !== null ? `Downloading ${pct}% · Pause` : "Downloading · Pause"}
        </>
      ) : isWaitingNetwork ? (
        <>
          <WifiOff className="size-4 text-warning" />{" "}
          {pct !== null ? `Waiting for network (${pct}%)` : "Waiting for network"}
        </>
      ) : isPaused ? (
        <>
          <Play className="size-4 fill-current text-warning" />{" "}
          {pct !== null ? `Resume download (${pct}%)` : "Resume download"}
        </>
      ) : isFailed ? (
        <>
          <RotateCcw className="size-4 text-destructive" />{" "}
          {pct !== null ? `Retry download (${pct}%)` : "Retry download"}
        </>
      ) : isCompleted ? (
        <>
          <Check className="size-4 text-success" /> Downloaded
        </>
      ) : (
        <>
          <Download /> Download
        </>
      )}
    </Button>
  );
}

