// Client-safe VidSrc embed URL helpers & iframe sandbox compatibility rules.
// Used exclusively by MovieStream's dedicated in-app VidSrc player.

export type MediaType = "movie" | "tv";

export interface PlayerSettings {
  domain: string;
  autoplay: boolean;
  autonext: boolean;
  dsLang?: string | undefined;
}

const DEFAULT_VIDSRC_ORIGIN = "https://vidsrc.sh";
const IMDB_ID_RE = /^tt\d{5,10}$/i;
const TMDB_ID_RE = /^\d{1,10}$/;

export function normalizeVidSrcOrigin(rawDomain?: string | null): string {
  if (!rawDomain || !rawDomain.trim()) return DEFAULT_VIDSRC_ORIGIN;
  const trimmed = rawDomain.trim();
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== "https:") return DEFAULT_VIDSRC_ORIGIN;
    return parsed.origin;
  } catch {
    return DEFAULT_VIDSRC_ORIGIN;
  }
}

export function isApprovedEmbedUrl(
  candidate: string | null | undefined,
  allowedDomain?: string | null,
): boolean {
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return false;

    if (allowedDomain) {
      const allowedOrigin = normalizeVidSrcOrigin(allowedDomain);
      if (parsed.origin !== allowedOrigin) return false;
    }

    const moviePath = /^\/embed\/movie\/(tt\d{5,10}|\d{1,10})$/i.test(parsed.pathname);
    const tvPath =
      /^\/embed\/tv\/(tt\d{5,10}|\d{1,10})(?:\/\d{1,3}(?:[/-]\d{1,4})?)?$/i.test(parsed.pathname);
    if (moviePath || tvPath) return true;

    if (parsed.pathname === "/embed/movie" || parsed.pathname === "/embed/tv") {
      const imdb = parsed.searchParams.get("imdb");
      const tmdb = parsed.searchParams.get("tmdb");
      return Boolean((imdb && IMDB_ID_RE.test(imdb)) || (tmdb && TMDB_ID_RE.test(tmdb)));
    }

    return false;
  } catch {
    return false;
  }
}

export function buildVidSrcEmbedUrl(params: {
  domain?: string | null;
  mediaType: MediaType;
  id: string;
  season?: number | undefined;
  episode?: number | undefined;
  startAt?: number | undefined;
  settings?: Partial<PlayerSettings> | undefined;
}): string {
  const cleanId = params.id.trim();
  if (!IMDB_ID_RE.test(cleanId) && !TMDB_ID_RE.test(cleanId)) {
    return "";
  }

  const origin = normalizeVidSrcOrigin(params.domain ?? params.settings?.domain);
  const normalizedId = IMDB_ID_RE.test(cleanId) ? cleanId.toLowerCase() : cleanId;

  let pathname: string;
  if (params.mediaType === "tv") {
    const validSeason =
      typeof params.season === "number" && Number.isInteger(params.season) && params.season >= 1
        ? params.season
        : undefined;
    const validEpisode =
      typeof params.episode === "number" && Number.isInteger(params.episode) && params.episode >= 1
        ? params.episode
        : undefined;
    pathname =
      validSeason && validEpisode
        ? `/embed/tv/${normalizedId}/${validSeason}/${validEpisode}`
        : validSeason
          ? `/embed/tv/${normalizedId}/${validSeason}`
          : `/embed/tv/${normalizedId}`;
  } else {
    pathname = `/embed/movie/${normalizedId}`;
  }

  const url = new URL(`${origin}${pathname}`);

  if (params.settings?.autoplay) {
    url.searchParams.set("autoplay", "1");
  }
  if (params.mediaType === "tv" && params.settings?.autonext) {
    url.searchParams.set("autonext", "1");
  }
  if (typeof params.startAt === "number" && Number.isFinite(params.startAt) && params.startAt > 5) {
    url.searchParams.set("startAt", String(Math.floor(params.startAt)));
  }
  if (params.settings?.dsLang && /^[a-z]{2,3}(?:,[a-z]{2,3}){0,2}$/i.test(params.settings.dsLang)) {
    url.searchParams.set("ds_lang", params.settings.dsLang.toLowerCase());
  }

  return url.toString();
}

/**
 * Returns a compatible iframe `sandbox` attribute for the given VidSrc domain.
 *
 * VidSrc's outer player (`vidsrc.sh`, `vidsrc.to`, and CNAME mirrors) runs a sandbox
 * detector (`sbx.js`) that tests `document.domain = document.domain`, which Chromium
 * rejects inside any sandboxed iframe and redirects to `/sandbox.php`.
 * Returning `undefined` for VidSrc origins ensures reliable in-app playback while
 * `installParentNavigationGuard` + the external MovieStream transport bar protect the
 * parent window against popups and external redirects.
 */
export function getCompatibleIframeSandbox(domain?: string | null): string | undefined {
  const origin = normalizeVidSrcOrigin(domain);
  try {
    const host = new URL(origin).hostname.toLowerCase();
    // VidSrc official domains and custom VidSrc CNAME domains run VidSrc's embed shell
    if (host.length > 0) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return "allow-scripts allow-same-origin allow-forms allow-presentation";
}
