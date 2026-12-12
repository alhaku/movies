import { useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { ArrowRight, Check, CheckCircle2, Globe2, Languages, Loader2, Lock, Settings } from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/ms/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import {
  CATALOGUE_PROVIDERS,
  getProviderMismatchCopy,
  type ContentPreference,
} from "@/lib/content-preference";
import { cn } from "@/lib/utils";

const PREFERENCE_ORDER: ContentPreference[] = ["translated", "non_translated"];

interface CataloguePreferenceCardsProps {
  selected: ContentPreference | null;
  busyPreference?: ContentPreference | null;
  onSelect: (preference: ContentPreference) => void;
  compact?: boolean;
}

export function CataloguePreferenceCards({
  selected,
  busyPreference = null,
  onSelect,
  compact = false,
}: CataloguePreferenceCardsProps) {
  return (
    <div className={cn("grid gap-4 sm:grid-cols-2", compact ? "gap-3.5" : "gap-5")}>
      {PREFERENCE_ORDER.map((pref) => {
        const meta = CATALOGUE_PROVIDERS[pref];
        const isActive = selected === pref;
        const isBusy = busyPreference === pref;
        const isDisabled = busyPreference !== null;
        const Icon = pref === "translated" ? Languages : Globe2;

        return (
          <button
            key={pref}
            type="button"
            disabled={isDisabled}
            onClick={() => onSelect(pref)}
            aria-pressed={isActive}
            data-testid={`catalogue-card-${pref}`}
            className={cn(
              "group relative flex h-full flex-col justify-between rounded-2xl border text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-75",
              compact ? "p-4 sm:p-5" : "p-6 sm:p-7",
              isActive
                ? "border-primary bg-primary/[0.08] shadow-lg shadow-primary/10 ring-1 ring-primary/40"
                : "border-border bg-card/80 hover:border-primary/50 hover:bg-card",
            )}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div
                  className={cn(
                    "flex size-11 items-center justify-center rounded-xl border transition-colors",
                    isActive
                      ? "border-primary/40 bg-primary text-primary-foreground"
                      : "border-border bg-secondary/70 text-primary group-hover:border-primary/40",
                  )}
                >
                  <Icon className="size-5" />
                </div>

                {isActive ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary">
                    <CheckCircle2 className="size-3.5" />
                    Active
                  </span>
                ) : (
                  <span className="rounded-md border border-border/80 bg-secondary/60 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    {meta.providerName}
                  </span>
                )}
              </div>

              <div className={cn(compact ? "mt-4" : "mt-5")}>
                <h2
                  className={cn(
                    "font-display tracking-wide text-foreground",
                    compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl",
                  )}
                >
                  {meta.title}
                </h2>
                <p className="mt-1 text-sm font-semibold text-primary">{meta.providerLine}</p>
                <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                  {meta.description}
                </p>
              </div>

              <ul className={cn("space-y-2 border-t border-border/60 pt-4", compact ? "mt-4" : "mt-5")}>
                {meta.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-xs text-foreground/90 sm:text-sm">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className={cn("flex items-center justify-between pt-5 text-sm font-semibold", compact && "pt-4")}>
              <span className={cn(isActive ? "text-primary" : "text-foreground group-hover:text-primary")}>
                {isBusy
                  ? "Saving preference…"
                  : isActive
                    ? "Currently selected"
                    : `Choose ${meta.shortLabel}`}
              </span>
              {isBusy ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <ArrowRight className="size-4 text-primary transition-transform group-hover:translate-x-0.5" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

interface CatalogueSelectionScreenProps {
  onSelected: (preference: ContentPreference) => Promise<void> | void;
  currentPreference?: ContentPreference | null;
}

export function CatalogueSelectionScreen({
  onSelected,
  currentPreference = null,
}: CatalogueSelectionScreenProps) {
  const [busyPreference, setBusyPreference] = useState<ContentPreference | null>(null);

  async function handleSelect(preference: ContentPreference) {
    if (busyPreference) return;
    setBusyPreference(preference);
    try {
      await onSelected(preference);
    } finally {
      setBusyPreference(null);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background px-4 py-12 sm:px-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,hsl(var(--primary)/0.14),transparent_60%)]"
      />
      <div className="relative z-10 w-full max-w-4xl">
        <div className="mb-8 text-center sm:mb-10">
          <div className="mb-5 flex items-center justify-center gap-2.5">
            <LogoMark className="size-10" />
            <span className="font-display text-3xl leading-none tracking-wider text-foreground">
              Movie<span className="text-primary">Stream</span>
            </span>
          </div>
          <h1 className="font-display text-3xl tracking-wide text-foreground sm:text-5xl">
            Choose Your MovieStream Experience
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            Pick your preferred catalogue to personalize your home screen, search, recommendations, and playback. You can switch anytime in Settings.
          </p>
        </div>

        <CataloguePreferenceCards
          selected={currentPreference}
          busyPreference={busyPreference}
          onSelect={handleSelect}
        />

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Your choice is saved to your MovieStream account and synced across all your devices.
        </p>
      </div>
    </div>
  );
}

interface ProviderRestrictedNoticeProps {
  required: ContentPreference;
}

export function ProviderRestrictedNotice({ required }: ProviderRestrictedNoticeProps) {
  const { setContentPreference } = useAuth();
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const copy = getProviderMismatchCopy(required);

  async function handleSwitchNow() {
    if (switching) return;
    setSwitching(true);
    try {
      const ok = await setContentPreference(required);
      if (ok) {
        toast.success(
          `Switched to ${CATALOGUE_PROVIDERS[required].title} (${CATALOGUE_PROVIDERS[required].providerName}).`,
        );
        await router.invalidate();
      }
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[65vh] max-w-xl items-center justify-center px-4 py-16">
      <div className="w-full rounded-2xl border border-border bg-card/85 p-6 text-center shadow-xl sm:p-8">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
          <Lock className="size-5" />
        </div>
        <h1 className="font-display text-2xl tracking-wide text-foreground sm:text-3xl">
          {copy.title}
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{copy.description}</p>
        <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
          <Button variant="hero" onClick={handleSwitchNow} disabled={switching}>
            {switching ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Switching…
              </>
            ) : (
              copy.switchLabel
            )}
          </Button>
          <Button variant="outline" asChild>
            <Link to="/">Back to Home</Link>
          </Button>
          <Button variant="ghost" asChild>
            <Link to="/account" search={{ tab: "settings" }}>
              <Settings className="mr-1.5 size-4" />
              Settings
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
