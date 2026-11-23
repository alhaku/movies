import type { ReactNode } from "react";
import { applyCdnImageFallback, toCdnAssetUrl } from "@/lib/cdn";
import { Logo } from "./Logo";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden px-3 py-20 sm:px-4 sm:py-24">
      <img
        src={toCdnAssetUrl("/images/backdrop-nightfall.jpg")}
        alt=""
        onError={(e) => {
          if (!applyCdnImageFallback(e.currentTarget)) {
            e.currentTarget.style.display = "none";
          }
        }}
        className="absolute inset-0 size-full object-cover opacity-30"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-background via-background/70 to-background/40" />
      <div className="relative w-full max-w-md animate-fade-up rounded-2xl border border-border bg-surface/90 p-5 shadow-card backdrop-blur-xl sm:p-6 md:p-8">
        <Logo className="mb-5 justify-center sm:mb-6" />
        {children}
      </div>
    </div>
  );
}
