// Pure merge utilities combining SoftWatch (Translated/Munowatch) and YoCinema Axis
// (Non-Translated & Nigerian/Nollywood) payloads into a unified Mobile/TV catalog response.

export interface MobileGenreItem {
  id: string;
  name: string;
  slug: string;
  count: number;
}

export interface MobileCategoryItem {
  id: string;
  name: string;
  slug: string;
  description?: string;
  count: number;
}

export interface MobileVjFacetItem {
  name: string;
  movieCount: number;
  seriesCount: number;
  totalCount: number;
}

export interface MobileYearFacetItem {
  year: number;
  movieCount: number;
  seriesCount: number;
  totalCount: number;
}

export interface MobileGenreSectionItem {
  id: string;
  name: string;
  slug: string;
  count: number;
  movies: Array<Record<string, unknown>>;
}

export interface MobileCatalogPayloadLike {
  movies: Array<Record<string, unknown>>;
  series: Array<Record<string, unknown>>;
  genres: MobileGenreItem[];
  categories: MobileCategoryItem[];
  vjs: MobileVjFacetItem[];
  years: MobileYearFacetItem[];
  genreSections: MobileGenreSectionItem[];
  plans: unknown[];
  totalMovies: number;
  totalSeries: number;
  page: number;
  limit: number;
  hasMoreMovies: boolean;
  hasMoreSeries: boolean;
}

function itemIdentityKey(item: Record<string, unknown>): string {
  const id = typeof item["id"] === "string" ? item["id"].trim() : "";
  if (id) return id;
  const slug = typeof item["slug"] === "string" ? item["slug"].trim() : "";
  if (slug) return slug;
  const title = typeof item["title"] === "string" ? item["title"].trim().toLowerCase() : "";
  const year = String(item["release_year"] ?? "");
  return `${title}:${year}`;
}

export function mergeUniqueCatalogItems(
  primary: Array<Record<string, unknown>>,
  secondary: Array<Record<string, unknown>>,
  mode: "interleave" | "append",
  maxItems?: number,
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];

  const pushIfNew = (item: Record<string, unknown> | undefined) => {
    if (!item) return;
    if (maxItems !== undefined && out.length >= maxItems) return;
    const key = itemIdentityKey(item);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  if (mode === "interleave") {
    const maxLen = Math.max(primary.length, secondary.length);
    for (let i = 0; i < maxLen; i += 1) {
      pushIfNew(primary[i]);
      pushIfNew(secondary[i]);
      if (maxItems !== undefined && out.length >= maxItems) break;
    }
  } else {
    for (const item of primary) pushIfNew(item);
    for (const item of secondary) pushIfNew(item);
  }

  return out;
}

function mergeGenres(a: MobileGenreItem[], b: MobileGenreItem[]): MobileGenreItem[] {
  const map = new Map<string, MobileGenreItem>();
  for (const g of [...a, ...b]) {
    const slug = g.slug.trim().toLowerCase();
    if (!slug) continue;
    const existing = map.get(slug);
    if (existing) {
      existing.count += g.count;
    } else {
      map.set(slug, { ...g, slug });
    }
  }
  return Array.from(map.values()).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
}

function mergeCategories(a: MobileCategoryItem[], b: MobileCategoryItem[]): MobileCategoryItem[] {
  const map = new Map<string, MobileCategoryItem>();
  for (const c of [...a, ...b]) {
    const slug = c.slug.trim().toLowerCase();
    if (!slug) continue;
    const existing = map.get(slug);
    if (existing) {
      existing.count += c.count;
      if (!existing.description && c.description) existing.description = c.description;
    } else {
      map.set(slug, { ...c, slug });
    }
  }
  return Array.from(map.values()).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
}

function mergeVjs(a: MobileVjFacetItem[], b: MobileVjFacetItem[]): MobileVjFacetItem[] {
  const map = new Map<string, MobileVjFacetItem>();
  for (const v of [...a, ...b]) {
    const key = v.name.trim().toLowerCase();
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      existing.movieCount += v.movieCount;
      existing.seriesCount += v.seriesCount;
      existing.totalCount = existing.movieCount + existing.seriesCount;
    } else {
      map.set(key, { ...v });
    }
  }
  return Array.from(map.values()).sort(
    (x, y) => y.totalCount - x.totalCount || x.name.localeCompare(y.name),
  );
}

function mergeYears(a: MobileYearFacetItem[], b: MobileYearFacetItem[]): MobileYearFacetItem[] {
  const map = new Map<number, MobileYearFacetItem>();
  for (const y of [...a, ...b]) {
    if (!Number.isFinite(y.year) || y.year < 1900 || y.year > 2100) continue;
    const existing = map.get(y.year);
    if (existing) {
      existing.movieCount += y.movieCount;
      existing.seriesCount += y.seriesCount;
      existing.totalCount = existing.movieCount + existing.seriesCount;
    } else {
      map.set(y.year, { ...y });
    }
  }
  return Array.from(map.values()).sort((x, y) => y.year - x.year);
}

function mergeGenreSections(
  a: MobileGenreSectionItem[],
  b: MobileGenreSectionItem[],
): MobileGenreSectionItem[] {
  const seen = new Set<string>();
  const out: MobileGenreSectionItem[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    for (const sec of [a[i], b[i]]) {
      if (!sec || !sec.movies.length) continue;
      const key = `${sec.id}:${sec.slug}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(sec);
      if (out.length >= 16) return out;
    }
  }
  return out;
}

export function mergeMobileCatalogPayloads(
  primary: MobileCatalogPayloadLike,
  secondary: MobileCatalogPayloadLike,
  options: {
    mode: "interleave" | "append";
    maxMovies?: number;
    maxSeries?: number;
  },
): MobileCatalogPayloadLike {
  const movies = mergeUniqueCatalogItems(
    primary.movies,
    secondary.movies,
    options.mode,
    options.maxMovies,
  );
  const series = mergeUniqueCatalogItems(
    primary.series,
    secondary.series,
    options.mode,
    options.maxSeries,
  );

  return {
    movies,
    series,
    genres: mergeGenres(primary.genres, secondary.genres),
    categories: mergeCategories(primary.categories, secondary.categories),
    vjs: mergeVjs(primary.vjs, secondary.vjs),
    years: mergeYears(primary.years, secondary.years),
    genreSections: mergeGenreSections(primary.genreSections, secondary.genreSections),
    plans: primary.plans.length > 0 ? primary.plans : secondary.plans,
    totalMovies: Math.max(movies.length, primary.totalMovies + secondary.totalMovies),
    totalSeries: Math.max(series.length, primary.totalSeries + secondary.totalSeries),
    page: primary.page,
    limit: primary.limit,
    hasMoreMovies: Boolean(primary.hasMoreMovies || secondary.hasMoreMovies),
    hasMoreSeries: Boolean(primary.hasMoreSeries || secondary.hasMoreSeries),
  };
}
