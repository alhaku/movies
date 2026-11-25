import type { BrowseFilters } from "@/components/ms/MovieBrowser";

export function parseBrowseSearch(s: Record<string, unknown>): BrowseFilters {
  const str = (v: unknown) =>
    typeof v === "string" && v ? v : typeof v === "number" ? String(v) : undefined;
  const pageRaw = Number(s["page"]);
  const rawType = str(s["type"])?.toLowerCase();
  const type =
    rawType === "movie" || rawType === "series" || rawType === "all" ? rawType : undefined;
  return {
    q: str(s["q"]),
    type,
    genre: str(s["genre"]),
    category: str(s["category"]),
    year: str(s["year"]),
    vj: str(s["vj"]),
    sort: str(s["sort"]),
    page: Number.isFinite(pageRaw) && pageRaw > 1 ? String(Math.floor(pageRaw)) : undefined,
  };
}

export function clean(f: BrowseFilters): BrowseFilters {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v)) as BrowseFilters;
}
