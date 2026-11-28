import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, Crown, Download, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth, useSubscription } from "@/hooks/use-auth";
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
  const resetTimerRef = useRef<number | null>(null);
  const { compact = false, className } = props;

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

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

  function triggerNativeDownload(url: string, filename: string) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function start(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (status === "preparing") return;

    setStatus("preparing");
    try {
      const payload = "movieId" in props ? { movieId: props.movieId } : { episodeId: props.episodeId };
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

      triggerNativeDownload(r.url, r.filename);
      const sizeLabel = formatFileSize(r.sizeBytes);
      toast.success(
        sizeLabel
          ? `Download started — ${r.filename} (${sizeLabel})`
          : `Download started — ${r.filename}`,
      );
      setStatus("started");
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null;
        setStatus("idle");
      }, 3000);
    } catch {
      toast.error("Couldn't start the download. Please try again.");
      setStatus("idle");
    }
  }

  if (compact) {
    return (
      <Button
        type="button"
        variant="glass"
        size="icon"
        disabled={status === "preparing"}
        onClick={start}
        aria-label={status === "preparing" ? "Preparing download" : "Download video"}
        title={status === "preparing" ? "Preparing download..." : "Download"}
        className={cn("size-10 shrink-0 rounded-full", className)}
      >
        {status === "preparing" ? (
          <Loader2 className="size-4 animate-spin" />
        ) : status === "started" ? (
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
      onClick={start}
      className={className}
    >
      {status === "preparing" ? (
        <>
          <Loader2 className="size-4 animate-spin" /> Preparing download...
        </>
      ) : status === "started" ? (
        <>
          <Check className="size-4 text-success" /> Download started
        </>
      ) : (
        <>
          <Download /> Download
        </>
      )}
    </Button>
  );
}
