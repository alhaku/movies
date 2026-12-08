import { createFileRoute } from "@tanstack/react-router";
import { imageProxyCache, invalidateCatalogCache } from "@/lib/cache.server";

type PosterKind = "movie" | "series";

type ResolvedPoster =
  | { kind: "redirect"; location: string }
  | { kind: "svg"; body: string };

const POSTER_CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
const POSTER_STALE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const LOOKUP_TIMEOUT_MS = 4500;
const MAX_CONCURRENT_LOOKUPS = 6;

const ALLOWED_POSTER_HOSTS = new Set([
  "m.media-amazon.com",
  "static.tvmaze.com",
  "image.tmdb.org",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let activeLookups = 0;
const lookupQueue: Array<() => void> = [];
const healedRowIds = new Set<string>();

async function withLookupSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeLookups >= MAX_CONCURRENT_LOOKUPS) {
    await new Promise<void>((resolve) => lookupQueue.push(resolve));
  }
  activeLookups++;
  try {
    return await fn();
  } finally {
    activeLookups--;
    const next = lookupQueue.shift();
    if (next) next();
  }
}

function cleanLookupTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\((?:part\s*\d+|season\s*\d+|s\d+e\d+|hd|cam|luganda|translated|vj[^)]*|\d{4})\)/gi, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(?:part\s*\d+|vj\s+[a-z0-9]+|luganda\s+translated)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function titleMatchScore(queryTitle: string, candidateTitle: string): number {
  const cleanA = queryTitle.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const cleanB = candidateTitle.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 100;
  if (cleanB.startsWith(cleanA) || cleanA.startsWith(cleanB)) return 82;

  const tokensA = new Set(normalizeTokens(queryTitle));
  const tokensB = new Set(normalizeTokens(candidateTitle));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const precision = overlap / tokensB.size;
  const recall = overlap / tokensA.size;
  if (overlap === 0) return 0;
  return Math.round(((2 * precision * recall) / (precision + recall)) * 75);
}

function isAllowedPublicPosterUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (!ALLOWED_POSTER_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function optimizeAmazonPosterUrl(rawUrl: string): string {
  // Resize Amazon/IMDb full-res posters down to 500px wide for fast card loads
  if (rawUrl.includes("m.media-amazon.com/images/") && rawUrl.endsWith("._V1_.jpg")) {
    return rawUrl.replace(/\._V1_\.jpg$/, "._V1_UX500_.jpg");
  }
  return rawUrl;
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "MovieStreamPosterResolver/1.0",
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupTvMazePoster(title: string, year: number | null): Promise<string | null> {
  const data = await fetchJsonWithTimeout<
    Array<{
      show?: {
        name?: string;
        premiered?: string | null;
        image?: { medium?: string | null; original?: string | null } | null;
      };
    }>
  >(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(title)}`);
  if (!Array.isArray(data) || data.length === 0) return null;

  let bestUrl: string | null = null;
  let bestScore = 0;

  for (const entry of data.slice(0, 6)) {
    const show = entry.show;
    const img = show?.image?.original || show?.image?.medium;
    const safeUrl = isAllowedPublicPosterUrl(img);
    if (!safeUrl || !show?.name) continue;

    let score = titleMatchScore(title, show.name);
    const premieredYear = show.premiered ? Number.parseInt(show.premiered.slice(0, 4), 10) : null;
    if (year && premieredYear && Math.abs(year - premieredYear) <= 1) {
      score += 18;
    }
    if (score > bestScore) {
      bestScore = score;
      bestUrl = safeUrl;
    }
  }

  return bestScore >= 55 ? bestUrl : null;
}

async function lookupImdbSuggestionPoster(
  title: string,
  year: number | null,
  kind: PosterKind,
): Promise<string | null> {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  if (!slug) return null;

  const firstChar = slug[0] ?? "a";
  const url = `https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(firstChar)}/${encodeURIComponent(slug)}.json`;
  const data = await fetchJsonWithTimeout<{
    d?: Array<{
      l?: string;
      y?: number;
      qid?: string;
      i?: { imageUrl?: string };
    }>;
  }>(url);

  const items = data?.d;
  if (!Array.isArray(items) || items.length === 0) return null;

  let bestUrl: string | null = null;
  let bestScore = 0;

  for (const item of items.slice(0, 8)) {
    const rawImg = item.i?.imageUrl;
    if (!rawImg || !item.l) continue;
    const safeUrl = isAllowedPublicPosterUrl(optimizeAmazonPosterUrl(rawImg));
    if (!safeUrl) continue;

    let score = titleMatchScore(title, item.l);
    if (score < 45) continue;

    const qid = (item.qid ?? "").toLowerCase();
    const isSeriesQid = qid === "tvseries" || qid === "tvminiseries";
    const isMovieQid = qid === "movie" || qid === "tvmovie" || qid === "video";

    if (kind === "movie" && isMovieQid) score += 15;
    if (kind === "series" && isSeriesQid) score += 15;
    if (year && typeof item.y === "number") {
      const diff = Math.abs(year - item.y);
      if (diff === 0) score += 20;
      else if (diff === 1) score += 10;
      else if (diff >= 10) score -= 12;
    }

    if (score > bestScore) {
      bestScore = score;
      bestUrl = safeUrl;
    }
  }

  return bestScore >= 55 ? bestUrl : null;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapPosterTitle(title: string): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= 16 || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= 3) break;
    }
  }
  if (current && lines.length < 4) lines.push(current);
  return lines.slice(0, 4).map((l) => (l.length > 20 ? `${l.slice(0, 19)}…` : l));
}

function renderBrandedPosterSvg(title: string, year: number | null, kind: PosterKind): string {
  // Deterministic cinema palette per title
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  const palettes: Array<[string, string, string]> = [
    ["#1a0b12", "#4a1223", "#e11d48"],
    ["#0c1222", "#1e293b", "#f59e0b"],
    ["#120e24", "#2e1a47", "#ec4899"],
    ["#0a1a1f", "#134e4a", "#14b8a6"],
    ["#1c110a", "#451a03", "#f97316"],
  ];
  const [bg1, bg2, accent] = palettes[hash % palettes.length]!;
  const lines = wrapPosterTitle(title);
  const startY = 265 - ((lines.length - 1) * 20);
  const titleNodes = lines
    .map(
      (line, idx) =>
        `<text x="200" y="${startY + idx * 42}" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="32" font-weight="800" letter-spacing="0.5">${escapeXml(line)}</text>`,
    )
    .join("");

  const badgeText = kind === "series" ? "SERIES" : "MOVIE";
  const yearNode = year
    ? `<text x="200" y="${startY + lines.length * 42 + 18}" text-anchor="middle" fill="#d4d4d8" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="600" letter-spacing="2">${year}</text>`
    : "";

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600" role="img" aria-label="${escapeXml(title)}">`,
    `<defs>`,
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">`,
    `<stop offset="0%" stop-color="${bg1}"/>`,
    `<stop offset="55%" stop-color="${bg2}"/>`,
    `<stop offset="100%" stop-color="#09090b"/>`,
    `</linearGradient>`,
    `<radialGradient id="glow" cx="50%" cy="32%" r="55%">`,
    `<stop offset="0%" stop-color="${accent}" stop-opacity="0.34"/>`,
    `<stop offset="100%" stop-color="${accent}" stop-opacity="0"/>`,
    `</radialGradient>`,
    `</defs>`,
    `<rect width="400" height="600" fill="url(#bg)"/>`,
    `<rect width="400" height="600" fill="url(#glow)"/>`,
    `<rect x="18" y="18" width="364" height="564" rx="18" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1.5"/>`,
    `<rect x="148" y="88" width="104" height="28" rx="14" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-opacity="0.6"/>`,
    `<text x="200" y="107" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" letter-spacing="2.4">${badgeText}</text>`,
    `<line x1="150" y1="185" x2="250" y2="185" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>`,
    titleNodes,
    yearNode,
    `<text x="200" y="542" text-anchor="middle" fill="#a1a1aa" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" letter-spacing="4">MOVIESTREAM</text>`,
    `</svg>`,
  ].join("");
}

async function isExistingPosterBroken(existingUrl: string): Promise<boolean> {
  const trimmed = existingUrl.trim();
  if (!trimmed) return true;
  // Never overwrite relative proxy URLs via background heal unless empty
  if (trimmed.startsWith("/")) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return true;
  } catch {
    return true;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(trimmed, { method: "HEAD", signal: controller.signal });
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    // Only consider 404/410 or non-image HTML error pages definitively broken (avoid transient 5xx/429 false positives)
    if (res.status === 404 || res.status === 410) return true;
    if (res.ok && ct && !ct.startsWith("image/") && !ct.includes("octet-stream")) return true;
    return false;
  } catch {
    // Transient network error — do not overwrite an existing URL
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Opportunistically self-heals a movie or series row whose DB `poster_url` is empty
 * or verified 404/broken, replacing it with the resolved official poster URL.
 */
function persistHealedPosterIfBroken(
  id: string | null,
  kind: PosterKind,
  resolvedUrl: string,
): void {
  if (!id || !UUID_RE.test(id)) return;
  if (typeof process !== "undefined" && process.env["VITEST"]) return;
  const key = `${kind}:${id}`;
  if (healedRowIds.has(key)) return;
  healedRowIds.add(key);
  if (healedRowIds.size > 4000) healedRowIds.clear();

  void (async () => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const table = kind === "series" ? "series" : "movies";
      const { data } = await supabaseAdmin
        .from(table)
        .select("poster_url, backdrop_url")
        .eq("id", id)
        .maybeSingle();

      if (!data) return;
      const existingPoster = (data.poster_url ?? "").trim();
      const broken = await isExistingPosterBroken(existingPoster);
      if (!broken) return;

      const existingBackdrop = (data.backdrop_url ?? "").trim();
      const shouldUpdateBackdrop = !existingBackdrop || existingBackdrop === existingPoster;

      await supabaseAdmin
        .from(table)
        .update({
          poster_url: resolvedUrl,
          ...(shouldUpdateBackdrop ? { backdrop_url: resolvedUrl } : {}),
        })
        .eq("id", id);

      invalidateCatalogCache();
    } catch {
      // Non-critical background self-healing
    }
  })();
}

function buildRedirectResponse(location: string): Response {
  const headers = new Headers();
  headers.set("Location", location);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Cache-Control",
    "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=604800, stale-while-revalidate=86400, stale-if-error=604800",
  );
  return new Response(null, { status: 302, headers });
}

function buildSvgResponse(svg: string, headOnly: boolean): Response {
  const headers = new Headers();
  headers.set("Content-Type", "image/svg+xml; charset=utf-8");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Cache-Control",
    "public, max-age=21600, s-maxage=86400, stale-while-revalidate=86400",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=86400, stale-while-revalidate=86400",
  );
  return new Response(headOnly ? null : svg, { status: 200, headers });
}

async function handlePosterRequest(request: Request, headOnly: boolean): Promise<Response> {
  const url = new URL(request.url);
  const rawTitle = (url.searchParams.get("title") ?? "").trim().slice(0, 140);
  if (!rawTitle) {
    return new Response("Missing title", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const kind: PosterKind = url.searchParams.get("kind") === "series" ? "series" : "movie";
  const rawYear = url.searchParams.get("year");
  const parsedYear = rawYear ? Number.parseInt(rawYear, 10) : NaN;
  const year = Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100 ? parsedYear : null;
  const rawId = url.searchParams.get("id")?.trim() ?? null;
  const safeId = rawId && UUID_RE.test(rawId) ? rawId : null;

  const cleanedTitle = cleanLookupTitle(rawTitle) || rawTitle;
  const cacheKey = `poster-resolve:v1:${kind}:${cleanedTitle.toLowerCase()}:${year ?? ""}`;

  const resolved = await imageProxyCache.getOrLoad<ResolvedPoster>(
    cacheKey,
    async () => {
      const foundUrl = await withLookupSlot(async () => {
        if (kind === "series") {
          return (
            (await lookupTvMazePoster(cleanedTitle, year)) ??
            (await lookupImdbSuggestionPoster(cleanedTitle, year, "series"))
          );
        }
        return (
          (await lookupImdbSuggestionPoster(cleanedTitle, year, "movie")) ??
          (await lookupTvMazePoster(cleanedTitle, year))
        );
      });

      if (foundUrl) {
        return { kind: "redirect", location: foundUrl };
      }
      return { kind: "svg", body: renderBrandedPosterSvg(rawTitle, year, kind) };
    },
    {
      ttlMs: POSTER_CACHE_TTL_MS,
      staleTtlMs: POSTER_STALE_TTL_MS,
      estimateBytes: (val) => {
        const v = val as ResolvedPoster;
        return v.kind === "redirect" ? v.location.length * 2 + 128 : v.body.length * 2 + 128;
      },
    },
  );

  if (resolved.kind === "redirect") {
    persistHealedPosterIfBroken(safeId, kind, resolved.location);
    return buildRedirectResponse(resolved.location);
  }
  return buildSvgResponse(resolved.body, headOnly);
}

export const Route = createFileRoute("/api/poster")({
  server: {
    handlers: {
      GET: ({ request }) => handlePosterRequest(request, false),
      HEAD: ({ request }) => handlePosterRequest(request, true),
    },
  },
});
