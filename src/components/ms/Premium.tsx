import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Crown, Download, Lock, Pause, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth, useSubscription } from "@/hooks/use-auth";
import { isSubscriptionActive } from "@/lib/subscription-rules";
import { getDownload } from "@/lib/stream.functions";
import { cn } from "@/lib/utils";

/** True when the signed-in user currently has premium (cancelled subs count until expiry). */
export function usePremium() {
  const { isAdmin } = useAuth();
  const { data: sub } = useSubscription();
  return isAdmin || isSubscriptionActive(sub?.expires_at);
}

export function PremiumCrown({ className }: { className?: string }) {
  return (
    <span title="Premium member" aria-label="Premium member" className={cn("inline-flex items-center text-warning", className)}>
      <Crown className="size-[1em] fill-current" />
    </span>
  );
}

type DownloadState =
  | { status: "idle" }
  | { status: "downloading"; pct: number | null; bytes: number }
  | { status: "paused"; pct: number | null; bytes: number; reason: string };

export function DownloadButton(props: { movieId: string } | { episodeId: string }) {
  const { user, session } = useAuth();
  const premium = usePremium();
  const fetchDl = useServerFn(getDownload);
  const [dl, setDl] = useState<DownloadState>({ status: "idle" });
  const chunksRef = useRef<Uint8Array[]>([]);
  const bytesRef = useRef(0);
  const totalRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const targetRef = useRef<{ url: string; filename: string } | null>(null);

  if (!user || !premium)
    return (
      <Button asChild variant="glass" size="xl" title="Downloads are for premium members">
        <Link to="/plans">
          <Lock /> Download · Premium
        </Link>
      </Button>
    );

  async function runResumableDownload(url: string, filename: string) {
    targetRef.current = { url, filename };
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let attempt = 0;

    while (true) {
      try {
        const headers: Record<string, string> = {};
        if (session?.access_token) headers["Authorization"] = `Bearer ${session.access_token}`;
        if (bytesRef.current > 0) headers["Range"] = `bytes=${bytesRef.current}-`;

        const res = await fetch(url, { headers, signal: ctrl.signal });
        if (!res.ok && res.status !== 206) {
          throw new Error(`Download failed (${res.status})`);
        }

        // If server ignored Range and returned 200 from byte 0, reset buffer cleanly
        if (res.status === 200 && bytesRef.current > 0) {
          chunksRef.current = [];
          bytesRef.current = 0;
        }

        const contentLen = Number(res.headers.get("content-length") ?? "0");
        if (contentLen > 0) {
          totalRef.current = res.status === 206 ? bytesRef.current + contentLen : contentLen;
        }

        const reader = res.body?.getReader();
        if (!reader) {
          const blob = await res.blob();
          triggerBrowserSave(blob, filename);
          resetState();
          return;
        }

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunksRef.current.push(value);
            bytesRef.current += value.byteLength;
            const total = totalRef.current;
            const pct = total ? Math.min(99, Math.round((bytesRef.current / total) * 100)) : null;
            setDl({ status: "downloading", pct, bytes: bytesRef.current });
          }
        }

        const blob = new Blob(chunksRef.current as BlobPart[], { type: "video/mp4" });
        triggerBrowserSave(blob, filename);
        toast.success("Download complete");
        resetState();
        return;
      } catch (err) {
        if (ctrl.signal.aborted) {
          const total = totalRef.current;
          setDl({
            status: "paused",
            pct: total ? Math.round((bytesRef.current / total) * 100) : null,
            bytes: bytesRef.current,
            reason: "Paused",
          });
          return;
        }
        attempt++;
        if (attempt <= 3) {
          await new Promise((r) => setTimeout(r, 1000 * attempt));
          continue;
        }
        const total = totalRef.current;
        setDl({
          status: "paused",
          pct: total ? Math.round((bytesRef.current / total) * 100) : null,
          bytes: bytesRef.current,
          reason: err instanceof Error ? err.message : "Connection interrupted",
        });
        toast.error("Download interrupted — tap Retry to resume where you left off.");
        return;
      }
    }
  }

  function resetState() {
    chunksRef.current = [];
    bytesRef.current = 0;
    totalRef.current = null;
    abortRef.current = null;
    setDl({ status: "idle" });
  }

  function triggerBrowserSave(blob: Blob, filename: string) {
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
  }

  async function start() {
    setDl({ status: "downloading", pct: 0, bytes: bytesRef.current });
    try {
      const r = await fetchDl({ data: "movieId" in props ? { movieId: props.movieId } : { episodeId: props.episodeId } });
      if (!r.ok) {
        toast.error(r.reason === "premium-required" ? "Downloads need an active premium plan." : "This title can't be downloaded yet.");
        setDl({ status: "idle" });
        return;
      }
      if (r.resumable) {
        await runResumableDownload(r.url, r.filename ?? "moviestream-video.mp4");
      } else {
        window.location.href = r.url;
        setDl({ status: "idle" });
      }
    } catch {
      toast.error("Couldn't start the download.");
      setDl({ status: "idle" });
    }
  }

  if (dl.status === "downloading") {
    return (
      <Button
        variant="glass"
        size="xl"
        onClick={() => abortRef.current?.abort()}
        title="Click to pause download"
      >
        <Pause className="size-4" />
        {dl.pct !== null ? `Downloading ${dl.pct}%` : `Downloading ${(dl.bytes / 1048576).toFixed(1)} MB`}
      </Button>
    );
  }

  if (dl.status === "paused") {
    return (
      <Button
        variant="glass"
        size="xl"
        onClick={() => {
          const t = targetRef.current;
          if (t) runResumableDownload(t.url, t.filename);
          else start();
        }}
      >
        <RotateCw className="size-4" /> Resume {dl.pct !== null ? `(${dl.pct}%)` : ""}
      </Button>
    );
  }

  return (
    <Button variant="glass" size="xl" onClick={start}>
      <Download /> Download
    </Button>
  );
}
