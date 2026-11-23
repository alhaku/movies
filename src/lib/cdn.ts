// Isomorphic Bunny.net Pull Zone CDN URL resolver and fallback utilities.
// Safe to import in both browser components and server/edge runtimes.
// Only rewrites public, cacheable static assets (/assets/*, /images/*, /favicon.*, /api/yocinema/image).
// Never rewrites auth, account, payment, download, or third-party YoCinema streaming URLs.

export type PublicCdnRuntimeConfig = {
  origin: string | null;
  failed?: boolean;
};

declare global {
  interface Window {
    __MOVIESTREAM_CDN__?: PublicCdnRuntimeConfig;
  }
}

const CDN_STATIC_EXT_RE = /\.(?:css|js|mjs|svg|ico|png|jpe?g|webp|avif|gif|woff2?|ttf|eot)$/i;
const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|::1|\[::1\]|0\.0\.0\.0|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

function stripOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Validates and normalizes `BUNNY_CDN_URL` into a strict public HTTPS origin (no trailing slash).
 * Accepts either a bare hostname (`movieroom.b-cdn.net`) or full HTTPS URL (`https://movieroom.b-cdn.net/`).
 * Rejects non-HTTPS schemes, credentials, and loopback/private/link-local hosts.
 */
export function normalizeBunnyCdnOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = stripOuterQuotes(raw).replace(/\/+$/, "");
  if (!cleaned) return null;

  // Reject explicit non-https schemes (http:, javascript:, data:, etc.)
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned) && !/^https:\/\//i.test(cleaned)) {
    return null;
  }

  const candidate = /^https:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".")) return null;
    if (PRIVATE_OR_LOCAL_HOST_RE.test(host) || host.endsWith(".local")) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the active Bunny CDN origin consistently across SSR and client hydration.
 * - Server: reads `BUNNY_CDN_URL` from `envOverride` or `process.env`.
 * - Browser: reads `window.__MOVIESTREAM_CDN__?.origin` injected during SSR.
 */
export function getBunnyCdnOrigin(
  envOverride?: Record<string, string | undefined>,
): string | null {
  if (typeof window === "undefined") {
    const source = envOverride ?? (typeof process !== "undefined" ? process.env : undefined);
    return normalizeBunnyCdnOrigin(source?.["BUNNY_CDN_URL"]);
  }
  return normalizeBunnyCdnOrigin(window.__MOVIESTREAM_CDN__?.origin);
}

/** Marks the CDN as degraded in the current browser session after a core asset load failure. */
export function markBunnyCdnFailed(): void {
  if (typeof window === "undefined") return;
  window.__MOVIESTREAM_CDN__ = {
    origin: window.__MOVIESTREAM_CDN__?.origin ?? null,
    failed: true,
  };
}

/**
 * Returns true ONLY for public, cacheable static/image paths on our own Vercel origin.
 * Never matches private/auth/payment/download/streaming routes or Vite dev-only modules.
 */
export function isCdnEligiblePath(pathOrUrl: string | null | undefined): boolean {
  if (!pathOrUrl) return false;
  const trimmed = pathOrUrl.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;

  const pathname = trimmed.split(/[?#]/, 1)[0] ?? "";
  if (!pathname || pathname.includes("..")) return false;

  // Never route Vite dev-only internal modules or server functions through the CDN
  if (
    pathname.startsWith("/_serverFn") ||
    pathname.startsWith("/@") ||
    pathname.startsWith("/src/") ||
    pathname.startsWith("/node_modules/")
  ) {
    return false;
  }

  // Under /api/, ONLY the public poster/thumbnail image proxy is CDN-cacheable
  if (pathname.startsWith("/api/")) {
    return pathname === "/api/yocinema/image";
  }

  if (pathname.startsWith("/assets/") || pathname.startsWith("/images/")) {
    return true;
  }
  if (pathname === "/favicon.svg" || pathname === "/favicon.ico") {
    return true;
  }
  return CDN_STATIC_EXT_RE.test(pathname);
}

/**
 * Rewrites a public, cacheable same-origin static/image path through `BUNNY_CDN_URL` when configured.
 * Leaves external URLs (e.g. YoCinema streams, TMDB, Supabase Storage) and private/API URLs untouched.
 */
export function toCdnAssetUrl(
  rawUrl: string | null | undefined,
  cdnOrigin?: string | null,
): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  const origin =
    cdnOrigin !== undefined ? normalizeBunnyCdnOrigin(cdnOrigin) : getBunnyCdnOrigin();
  if (!origin) return trimmed;

  if (isCdnEligiblePath(trimmed)) {
    return `${origin}${trimmed}`;
  }

  return trimmed;
}

/**
 * Strips the Bunny CDN origin prefix to recover the direct Vercel origin path for automatic fallback.
 */
export function stripCdnOrigin(
  rawUrl: string | null | undefined,
  cdnOrigin?: string | null,
): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  const origin =
    cdnOrigin !== undefined ? normalizeBunnyCdnOrigin(cdnOrigin) : getBunnyCdnOrigin();
  if (!origin) return trimmed;

  if (trimmed.startsWith(`${origin}/`)) {
    return trimmed.slice(origin.length);
  }
  return trimmed;
}

/**
 * Builds an ordered, deduplicated list of image candidate URLs.
 * When `BUNNY_CDN_URL` is configured, each CDN-eligible path tries Bunny CDN first
 * and immediately includes the direct Vercel origin path next for automatic fallback.
 */
export function buildImageCandidateUrls(
  rawUrls: Array<string | null | undefined>,
  cdnOrigin?: string | null,
): string[] {
  const origin =
    cdnOrigin !== undefined ? normalizeBunnyCdnOrigin(cdnOrigin) : getBunnyCdnOrigin();
  const list: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !list.includes(u)) list.push(u);
  };

  for (const raw of rawUrls) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;

    if (origin && isCdnEligiblePath(trimmed)) {
      pushUnique(`${origin}${trimmed}`);
      pushUnique(trimmed);
    } else if (origin && trimmed.startsWith(`${origin}/`)) {
      const originPath = trimmed.slice(origin.length);
      pushUnique(trimmed);
      if (isCdnEligiblePath(originPath)) {
        pushUnique(originPath);
      }
    } else {
      pushUnique(trimmed);
    }
  }

  return list;
}

/**
 * Handles `onError` on an `<img>` element with multi-step fallback:
 * 1) If the failed URL was served from Bunny CDN, retry the direct Vercel origin path.
 * 2) Otherwise advance through optional secondary fallback URLs (each also supporting origin fallback).
 * Returns true if a fallback URL was applied, false if all options are exhausted.
 */
export function applyCdnImageFallback(
  img: HTMLImageElement,
  secondaryUrls: Array<string | null | undefined> = [],
): boolean {
  const origin = getBunnyCdnOrigin();
  const currentAttr = img.getAttribute("src") || img.src || "";
  const tried = new Set((img.dataset["cdnTried"] || "").split("|").filter(Boolean));
  if (currentAttr) tried.add(currentAttr);

  const nextCandidates: string[] = [];
  if (origin && currentAttr.startsWith(`${origin}/`)) {
    nextCandidates.push(currentAttr.slice(origin.length));
  }
  for (const cand of buildImageCandidateUrls(secondaryUrls, origin)) {
    nextCandidates.push(cand);
  }

  for (const next of nextCandidates) {
    if (!next || tried.has(next)) continue;
    tried.add(next);
    img.dataset["cdnTried"] = Array.from(tried).join("|");
    img.src = next;
    return true;
  }

  return false;
}
