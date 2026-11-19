import type { ReactNode } from "react";
export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-6 pt-28 md:px-8">
      <h1 className="text-5xl md:text-6xl">{title}</h1>
      {subtitle && <p className="mt-2 max-w-2xl text-muted-foreground">{subtitle}</p>}
      {children}
    </div>
  );
}
export function Spinner() {
  return (
    <div className="flex justify-center py-20" role="status" aria-label="Loading">
      <div className="size-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
    </div>
  );
}
