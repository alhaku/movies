import { Link } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "./Logo";

export function Paywall({ backdrop, title }: { backdrop?: string; title: string }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
      {backdrop && <img src={backdrop} alt="" className="absolute inset-0 size-full object-cover opacity-25 blur-sm" />}
      <div className="relative max-w-md animate-fade-up rounded-2xl border border-border bg-surface/90 p-8 text-center shadow-card backdrop-blur">
        <LogoMark className="mx-auto mb-4 size-12" />
        <Lock className="mx-auto mb-2 size-6 text-primary" />
        <h1 className="text-4xl">Your free preview has ended</h1>
        <p className="mt-2 text-muted-foreground">
          <span className="text-foreground">{title}</span> is available in full to MovieStream subscribers. Subscribe to keep watching.
        </p>
        <div className="mt-6 flex flex-col gap-2">
          <Button asChild variant="hero" size="xl"><Link to="/plans">Subscribe now</Link></Button>
          <Button asChild variant="secondary"><Link to="/plans">View plans</Link></Button>
          <Button asChild variant="ghost"><Link to="/">Back to browsing</Link></Button>
        </div>
      </div>
    </div>
  );
}

export function PlayerLoading() {
  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="size-14 animate-spin rounded-full border-4 border-muted border-t-primary" />
    </div>
  );
}
