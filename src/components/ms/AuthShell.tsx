import type { ReactNode } from "react";
import { Logo } from "./Logo";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-24">
      <img src="/images/backdrop-nightfall.jpg" alt="" className="absolute inset-0 size-full object-cover opacity-30" />
      <div className="absolute inset-0 bg-gradient-to-t from-background via-background/70 to-background/40" />
      <div className="relative w-full max-w-md animate-fade-up rounded-2xl border border-border bg-surface/90 p-6 shadow-card backdrop-blur-xl md:p-8">
        <Logo className="mb-6 justify-center" />
        {children}
      </div>
    </div>
  );
}
