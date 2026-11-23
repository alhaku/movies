import { Link } from "@tanstack/react-router";
import { Crown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { applyCdnImageFallback, toCdnAssetUrl } from "@/lib/cdn";
import { LogoMark } from "./Logo";

export function SubscriptionRequiredModal({
  title,
  backTo = "/",
  onMaybeLater,
}: {
  title?: string;
  backTo?: string;
  onMaybeLater?: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="subscription-modal-title"
      className="relative w-full max-w-md animate-fade-up overflow-hidden rounded-2xl border border-primary/30 bg-surface/95 p-5 text-center shadow-card backdrop-blur-md sm:p-8"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-primary/20 blur-3xl"
      />
      <div className="relative">
        <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/15 text-primary shadow-sm sm:mb-4 sm:size-14">
          <Crown className="size-6 sm:size-7" />
        </div>
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-background/60 px-3 py-1 text-xs font-medium text-muted-foreground">
          <Sparkles className="size-3.5 text-primary" />
          <span>MovieStream Premium</span>
        </div>
        <h2
          id="subscription-modal-title"
          className="mt-2 font-display text-2xl leading-tight tracking-wide text-foreground sm:text-4xl"
        >
          Your Movie Experience Deserves More!
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:mt-3 sm:text-base">
          Your free viewing time has ended. Subscribe now to enjoy unlimited movies and series.
        </p>
        {title && (
          <p className="mt-2 truncate text-xs text-muted-foreground/80">
            Continue watching <span className="font-medium text-foreground">{title}</span> without limits
          </p>
        )}
        <div className="mt-6 flex flex-col gap-2.5">
          <Button asChild variant="hero" size="xl" className="w-full">
            <Link to="/plans">View Subscription Plans</Link>
          </Button>
          {onMaybeLater ? (
            <Button
              type="button"
              variant="ghost"
              size="lg"
              onClick={onMaybeLater}
              className="w-full text-muted-foreground hover:text-foreground"
            >
              Maybe Later
            </Button>
          ) : (
            <Button
              asChild
              variant="ghost"
              size="lg"
              className="w-full text-muted-foreground hover:text-foreground"
            >
              <Link to={backTo}>Maybe Later</Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Paywall({
  backdrop,
  title,
  backTo = "/",
}: {
  backdrop?: string;
  title: string;
  backTo?: string;
}) {
  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-center overflow-hidden bg-background p-4 sm:p-6">
      {backdrop && (
        <img
          src={toCdnAssetUrl(backdrop)}
          alt=""
          referrerPolicy="no-referrer"
          onError={(e) => {
            if (!applyCdnImageFallback(e.currentTarget)) {
              e.currentTarget.style.display = "none";
            }
          }}
          className="absolute inset-0 size-full object-cover opacity-25 blur-sm"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-background via-background/70 to-background/60" />
      <div className="relative z-10 flex w-full max-w-md flex-col items-center">
        <LogoMark className="mb-5 size-11" />
        <SubscriptionRequiredModal title={title} backTo={backTo} />
      </div>
    </div>
  );
}

export function PlayerLoading({
  backdrop,
  title,
}: {
  backdrop?: string | undefined;
  title?: string | undefined;
} = {}) {
  return (
    <div className="relative flex h-[100dvh] flex-col items-center justify-center overflow-hidden bg-black p-6 text-center">
      {backdrop && (
        <img
          src={toCdnAssetUrl(backdrop)}
          alt=""
          referrerPolicy="no-referrer"
          onError={(e) => {
            if (!applyCdnImageFallback(e.currentTarget)) {
              e.currentTarget.style.display = "none";
            }
          }}
          className="absolute inset-0 size-full scale-105 object-cover opacity-30 blur-sm"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/70" />
      <div className="relative z-10 flex flex-col items-center gap-4">
        <div className="size-14 animate-spin rounded-full border-4 border-white/20 border-t-primary" />
        {title && (
          <p className="max-w-md truncate font-display text-2xl tracking-wide text-white sm:text-3xl">
            {title}
          </p>
        )}
        <span className="rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white/85">
          Starting playback…
        </span>
      </div>
    </div>
  );
}
