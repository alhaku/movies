import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { imageProxyCache } from "@/lib/cache.server";

type PosterKind = "movie" | "series";

type ResolvedPoster =
  | { kind: "redirect"; location: string; etag: string }
  | { kind: "svg"; body: string; etag: string };

const POSTER_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const POSTER_STALE_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function computePosterEtag(seed: string): string {
  const digest = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 20);
  return `W/"poster-v2-${digest}"`;
}

function isSafeStoredDirectPosterUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed || trimmed.startsWith("/api/poster")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".") || host === "localhost" || host === "127.0.0.1") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Looks up an explicitly stored, verified poster URL strictly by canonical movie/series UUID.
 * NEVER performs fuzzy title-based search and NEVER writes back external posters to the DB.
 */
async function lookupVerifiedDbPosterById(
  id: string | null,
  kind: PosterKind,
): Promise<string | null> {
  if (!id || !UUID_RE.test(id)) return null;
  if (typeof process !== "undefined" && process.env["VITEST"]) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const table = kind === "series" ? "series" : "movies";
    const { data, error } = await supabaseAdmin
      .from(table)
      .select("id, poster_url")
      .eq("id", id)
      .maybeSingle();
    if (error || !data || data.id !== id) return null;
    return isSafeStoredDirectPosterUrl(data.poster_url);
  } catch {
    return null;
  }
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

export function renderBrandedPosterSvg(
  title: string,
  year: number | null,
  kind: PosterKind,
  vj?: string | null,
  movieId?: string | null,
): string {
  // Deterministic cinema palette keyed by canonical movie ID (or title when ID absent)
  const paletteSeed = movieId || title;
  let hash = 0;
  for (let i = 0; i < paletteSeed.length; i++) {
    hash = (hash * 31 + paletteSeed.charCodeAt(i)) >>> 0;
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
  const startY = 260 - (lines.length - 1) * 20;
  const titleNodes = lines
    .map(
      (line, idx) =>
        `<text x="200" y="${startY + idx * 42}" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="31" font-weight="800" letter-spacing="0.5">${escapeXml(line)}</text>`,
    )
    .join("");

  const badgeText = kind === "series" ? "SERIES" : "MOVIE";
  const cleanVj = (vj ?? "").trim().replace(/^vj\s+/i, "").trim();
  const metaParts: string[] = [];
  if (year) metaParts.push(String(year));
  if (cleanVj) metaParts.push(`VJ ${cleanVj}`);
  const metaLine = metaParts.join("  •  ");
  const metaNode = metaLine
    ? `<text x="200" y="${startY + lines.length * 42 + 20}" text-anchor="middle" fill="#d4d4d8" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="600" letter-spacing="1.4">${escapeXml(metaLine)}</text>`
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
    `<line x1="150" y1="182" x2="250" y2="182" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>`,
    titleNodes,
    metaNode,
    `<text x="200" y="542" text-anchor="middle" fill="#a1a1aa" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" letter-spacing="4">MOVIESTREAM</text>`,
    `</svg>`,
  ].join("");
}

function buildRedirectResponse(location: string, etag: string): Response {
  const headers = new Headers();
  headers.set("Location", location);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("ETag", etag);
  headers.set("Vary", "Accept");
  headers.set(
    "Cache-Control",
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=3600",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=86400, stale-while-revalidate=3600",
  );
  return new Response(null, { status: 302, headers });
}

function buildSvgResponse(svg: string, etag: string, headOnly: boolean): Response {
  const headers = new Headers();
  headers.set("Content-Type", "image/svg+xml; charset=utf-8");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("ETag", etag);
  headers.set("Vary", "Accept");
  headers.set(
    "Cache-Control",
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=3600",
  );
  headers.set(
    "CDN-Cache-Control",
    "public, max-age=86400, stale-while-revalidate=3600",
  );
  return new Response(headOnly ? null : svg, { status: 200, headers });
}

export async function handlePosterRequest(request: Request, headOnly: boolean): Promise<Response> {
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
  const year =
    Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100 ? parsedYear : null;
  const rawVj = (url.searchParams.get("vj") ?? "").trim().slice(0, 60);
  const rawId = url.searchParams.get("id")?.trim() ?? null;
  const safeId = rawId && UUID_RE.test(rawId) ? rawId.toLowerCase() : null;

  // Strictly bind cache key to canonical movie/series ID + exact title + VJ + year
  // so two distinct movies can NEVER share or contaminate each other's poster cache entry.
  const cacheKey = `poster-resolve:v2:${kind}:${safeId ?? "noid"}:${rawTitle.toLowerCase()}:${rawVj.toLowerCase()}:${year ?? ""}`;

  const resolved = await imageProxyCache.getOrLoad<ResolvedPoster>(
    cacheKey,
    async () => {
      // 1. Only redirect if the canonical movie ID itself has a verified direct HTTPS poster stored in DB
      const verifiedDbPoster = await lookupVerifiedDbPosterById(safeId, kind);
      if (verifiedDbPoster) {
        return {
          kind: "redirect",
          location: verifiedDbPoster,
          etag: computePosterEtag(`${cacheKey}:${verifiedDbPoster}`),
        };
      }

      // 2. Never perform fuzzy title-based external poster searches (which return unrelated posters).
      //    Always serve a clean, movie-specific branded fallback poster for this exact title & VJ.
      const svg = renderBrandedPosterSvg(rawTitle, year, kind, rawVj || null, safeId);
      return {
        kind: "svg",
        body: svg,
        etag: computePosterEtag(`${cacheKey}:svg`),
      };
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

  if (request.headers.get("if-none-match") === resolved.etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: resolved.etag,
        "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=3600",
      },
    });
  }

  if (resolved.kind === "redirect") {
    return buildRedirectResponse(resolved.location, resolved.etag);
  }
  return buildSvgResponse(resolved.body, resolved.etag, headOnly);
}

export const Route = createFileRoute("/api/poster")({
  server: {
    handlers: {
      GET: ({ request }) => handlePosterRequest(request, false),
      HEAD: ({ request }) => handlePosterRequest(request, true),
    },
  },
});
