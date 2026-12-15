import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronDown, Download, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePremium } from "@/components/ms/Premium";
import { useAuth } from "@/hooks/use-auth";
import { triggerBrowserSave } from "@/lib/download-manager";
import {
  resolveVidSrcDownloadFn,
  type VidSrcDownloadQualityOption,
} from "@/lib/vidsrc.functions";
import { cn } from "@/lib/utils";

export interface VidSrcDownloadButtonProps {
  imdbId?: string | null | undefined;
  tmdbId?: number | string | null | undefined;
  id?: string | number | null | undefined;
  title: string;
  year?: number | null | undefined;
  className?: string;
}

function parseNumericTmdbId(raw: number | string | null | undefined): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === "string" && /^\d{1,10}$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isInteger(n) && n > 0) return n;
  }
  return undefined;
}

function parseSafeImdbId(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return /^tt\d{5,10}$/.test(trimmed) ? trimmed : undefined;
}

function formatSizeMb(sizeMb: number | null | undefined): string | null {
  if (!sizeMb || !Number.isFinite(sizeMb) || sizeMb <= 0) return null;
  if (sizeMb >= 1024) {
    return `${(sizeMb / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(sizeMb)} MB`;
}

function formatSizeBytes(bytes: number | null | undefined): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

export function VidSrcDownloadButton({
  imdbId,
  tmdbId,
  id,
  title,
  year,
  className,
}: VidSrcDownloadButtonProps) {
  const { user } = useAuth();
  const isPremium = usePremium();
  const resolveDownload = useServerFn(resolveVidSrcDownloadFn);

  const [status, setStatus] = useState<"idle" | "preparing" | "started">("idle");
  const [qualities, setQualities] = useState<VidSrcDownloadQualityOption[] | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const resetTimerRef = useRef<number | null>(null);

  // Reset cached download options when switching to a different movie
  useEffect(() => {
    setQualities(null);
    setMenuOpen(false);
    setStatus("idle");
    setExpiresAt(0);
  }, [id, imdbId, tmdbId, title]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  function startOptionDownload(option: {
    downloadUrl: string;
    filename: string;
    label?: string | null;
    sizeText?: string | null;
  }) {
    triggerBrowserSave(option.downloadUrl, option.filename);
    setMenuOpen(false);
    setStatus("started");
    const details = [option.label, option.sizeText].filter(Boolean).join(" · ");
    toast.success(
      details
        ? `Download started (${details}) — saving to your device files.`
        : "Download started — saving to your device files.",
    );
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => setStatus("idle"), 3_000);
  }

  async function handleDownloadClick() {
    if (status === "preparing") return;

    // Reuse freshly resolved multi-quality options if not expired
    if (qualities && qualities.length > 1 && expiresAt > Date.now() + 30_000) {
      setMenuOpen(true);
      return;
    }

    setStatus("preparing");
    try {
      const safeTmdbId = parseNumericTmdbId(tmdbId);
      const safeImdbId = parseSafeImdbId(imdbId);
      const safeId =
        safeImdbId ??
        (safeTmdbId ? String(safeTmdbId) : undefined) ??
        (typeof id === "string" || typeof id === "number"
          ? String(id).trim() || undefined
          : undefined);
      const cleanTitle = title.trim().slice(0, 140);
      const safeYear =
        typeof year === "number" && Number.isInteger(year) && year >= 1888 && year <= 2100
          ? year
          : undefined;

      const res = await resolveDownload({
        data: {
          ...(safeId && /^(?:tt\d{5,10}|\d{1,10})$/i.test(safeId) ? { id: safeId } : {}),
          ...(safeTmdbId ? { tmdbId: safeTmdbId } : {}),
          ...(safeImdbId ? { imdbId: safeImdbId } : {}),
          ...(cleanTitle ? { title: cleanTitle } : {}),
          ...(safeYear ? { year: safeYear } : {}),
        },
      });

      if (!res.ok) {
        if (res.code === "PREMIUM_REQUIRED") {
          toast.error("Downloads require an active premium subscription.");
        } else if (res.code === "DOWNLOADS_DISABLED" || res.code === "PROVIDER_DISABLED") {
          toast.error(res.error);
        } else if (res.code === "RATE_LIMITED") {
          toast.error(res.error);
        } else {
          toast.info(res.error || "Direct MP4 download is not available for this movie yet.");
        }
        setStatus("idle");
        return;
      }

      setExpiresAt(res.expiresAt);
      if (res.qualities.length > 1) {
        setQualities(res.qualities);
        setStatus("idle");
        setMenuOpen(true);
        return;
      }

      const first = res.qualities[0];
      startOptionDownload({
        downloadUrl: first?.downloadUrl ?? res.downloadUrl,
        filename: first?.filename ?? res.filename,
        label: first?.label ?? res.quality,
        sizeText: formatSizeMb(first?.sizeMb) ?? formatSizeBytes(res.sizeBytes),
      });
    } catch {
      toast.error("Could not prepare download right now. Please try again.");
      setStatus("idle");
    }
  }

  if (!user) {
    return (
      <Link
        to="/login"
        data-testid="vidsrc-download-login-btn"
        title="Sign in to download movies"
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/85 transition hover:bg-white/15 sm:h-9 sm:px-3",
          className,
        )}
      >
        <Download className="size-3.5" />
        <span className="hidden sm:inline">Download</span>
      </Link>
    );
  }

  if (!isPremium) {
    return (
      <Link
        to="/plans"
        data-testid="vidsrc-download-locked-btn"
        title="Active premium subscription required to download"
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 sm:h-9 sm:px-3",
          className,
        )}
      >
        <Lock className="size-3.5" />
        <span className="hidden sm:inline">Download</span>
      </Link>
    );
  }

  if (qualities && qualities.length > 1) {
    return (
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="vidsrc-download-btn"
            aria-label="Download movie"
            onClick={() => {
              if (expiresAt <= Date.now() + 30_000) {
                void handleDownloadClick();
              }
            }}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/45 bg-primary/20 px-2.5 text-xs font-semibold text-white transition hover:bg-primary/30 sm:h-9 sm:px-3",
              className,
            )}
          >
            {status === "preparing" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : status === "started" ? (
              <Check className="size-3.5 text-emerald-400" />
            ) : (
              <Download className="size-3.5" />
            )}
            <span className="hidden sm:inline">
              {status === "started" ? "Saving…" : "Download"}
            </span>
            <ChevronDown className="size-3 opacity-80" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 border-white/15 bg-zinc-950 text-white">
          <DropdownMenuLabel className="text-xs text-white/70">
            Choose MP4 Quality
          </DropdownMenuLabel>
          <DropdownMenuSeparator className="bg-white/10" />
          {qualities.map((q) => {
            const sizeText = formatSizeMb(q.sizeMb);
            return (
              <DropdownMenuItem
                key={`${q.resolution}-${q.label}`}
                onClick={() =>
                  startOptionDownload({
                    downloadUrl: q.downloadUrl,
                    filename: q.filename,
                    label: q.label,
                    sizeText,
                  })
                }
                className="flex cursor-pointer items-center justify-between gap-2 text-xs text-white focus:bg-white/10 focus:text-white"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Download className="size-3.5 text-primary" />
                  {q.label}
                </span>
                {sizeText && <span className="font-mono text-[11px] text-white/60">{sizeText}</span>}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <button
      type="button"
      data-testid="vidsrc-download-btn"
      disabled={status === "preparing"}
      onClick={() => void handleDownloadClick()}
      title="Download MP4 to your device"
      aria-label="Download movie"
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/45 bg-primary/20 px-2.5 text-xs font-semibold text-white transition hover:bg-primary/30 disabled:cursor-wait disabled:opacity-70 sm:h-9 sm:px-3",
        className,
      )}
    >
      {status === "preparing" ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : status === "started" ? (
        <Check className="size-3.5 text-emerald-400" />
      ) : (
        <Download className="size-3.5" />
      )}
      <span className="hidden sm:inline">
        {status === "preparing"
          ? "Preparing…"
          : status === "started"
            ? "Saving…"
            : "Download"}
      </span>
    </button>
  );
}
