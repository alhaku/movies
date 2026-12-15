// Strict VidSrc domain allowlist, source ID validation, embed URL builder,
// and iframe sandbox compatibility rules.

export type MediaType = "movie" | "tv";

export const DEFAULT_VIDSRC_DOMAIN = "vidsrc.sh" as const;

export const APPROVED_VIDSRC_DOMAINS = [
  "vidsrc.sh",
  "vidsrc.me",
  "vidsrc.net",
  "vidsrc.to",
  "vidsrc.cc",
  "vidsrc.in",
  "vidsrc.pm",
  "vidsrc.xyz",
  "vidsrc.vip",
  "vidsrc.pro",
  "vidsrc.icu",
  "vidsrcme.ru",
  "vidsrcme.su",
] as const;

export type ApprovedVidSrcDomain = (typeof APPROVED_VIDSRC_DOMAINS)[number];

/**
 * Active embeddable VidSrc mirrors (default: `vidsrc.sh`).
 * Excludes `vidsrc.cc` (sends `X-Frame-Options: SAMEORIGIN` / 403) and
 * `vidsrc.in` / `.xyz` / `.vip` / `.pro` / `.icu` (return 502 Bad Gateway).
 */
export const WORKING_VIDSRC_DOMAINS = [
  "vidsrc.sh",
  "vidsrc.me",
  "vidsrc.to",
  "vidsrc.net",
  "vidsrcme.ru",
  "vidsrcme.su",
] as const;

export type WorkingVidSrcDomain = (typeof WORKING_VIDSRC_DOMAINS)[number];

const UNAVAILABLE_VIDSRC_DOMAIN_SET: ReadonlySet<string> = new Set([
  "vidsrc.cc",
  "vidsrc.in",
  "vidsrc.xyz",
  "vidsrc.vip",
  "vidsrc.pro",
  "vidsrc.icu",
]);

const APPROVED_VIDSRC_DOMAIN_SET: ReadonlySet<string> = new Set(APPROVED_VIDSRC_DOMAINS);

export function sanitizeWorkingVidSrcDomain(input: unknown): WorkingVidSrcDomain {
  const parsed = parseApprovedVidSrcDomain(input);
  if (UNAVAILABLE_VIDSRC_DOMAIN_SET.has(parsed)) {
    return DEFAULT_VIDSRC_DOMAIN;
  }
  return parsed as WorkingVidSrcDomain;
}

const IMDB_ID_RE = /^tt\d{5,12}$/i;
const TMDB_ID_RE = /^\d{1,12}$/;
const DS_LANG_RE = /^[a-z]{2,3}(?:,[a-z]{2,3}){0,2}$/i;
const SUB_LANG_RE = /^[a-z]{2,3}$/i;
const EMBED_MOVIE_PATH_RE = /^\/embed\/movie\/(?:tt\d{5,12}|\d{1,12})$/i;
const EMBED_TV_PATH_RE = /^\/embed\/tv\/(?:tt\d{5,12}|\d{1,12})(?:\/\d{1,3}\/\d{1,4})?$/i;

export type VidSrcClientUrlFormat = "path" | "query";

export interface PlayerSettings {
  domain: ApprovedVidSrcDomain | string;
  urlFormat?: VidSrcClientUrlFormat | undefined;
  autoplay: boolean;
  autonext: boolean;
  useTvPicker?: boolean | undefined;
  dsLang?: string | undefined;
  subUrl?: string | undefined;
  subLabel?: string | undefined;
  subLang?: string | undefined;
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  domain: DEFAULT_VIDSRC_DOMAIN,
  urlFormat: "path",
  autoplay: false,
  autonext: true,
  useTvPicker: false,
  dsLang: "en",
  subUrl: "",
  subLabel: "",
  subLang: "en",
};

/**
 * Parses and validates a VidSrc domain strictly against the approved allowlist.
 * - Uses `new URL()`, allows only `http:`/`https:`.
 * - Rejects usernames, passwords, and non-default ports.
 * - Requires an exact hostname match (rejects lookalikes like `vidsrc.sh.evil.com`).
 * - Falls back to `vidsrc.sh` on invalid input.
 */
export function parseApprovedVidSrcDomain(input: unknown): ApprovedVidSrcDomain {
  if (typeof input !== "string") return DEFAULT_VIDSRC_DOMAIN;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return DEFAULT_VIDSRC_DOMAIN;

  try {
    const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withProtocol);

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return DEFAULT_VIDSRC_DOMAIN;
    }
    if (parsed.username || parsed.password) {
      return DEFAULT_VIDSRC_DOMAIN;
    }
    if (parsed.port !== "") {
      return DEFAULT_VIDSRC_DOMAIN;
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!APPROVED_VIDSRC_DOMAIN_SET.has(hostname)) {
      return DEFAULT_VIDSRC_DOMAIN;
    }

    return hostname as ApprovedVidSrcDomain;
  } catch {
    return DEFAULT_VIDSRC_DOMAIN;
  }
}

export function isApprovedVidSrcHostname(hostname: string): boolean {
  return APPROVED_VIDSRC_DOMAIN_SET.has(hostname.trim().toLowerCase());
}

/**
 * Resolves and validates a VidSrc source ID.
 * Prefers `imdbId` (`/^tt\d{5,12}$/i`) when valid, otherwise `tmdbId` (`/^\d{1,12}$/`).
 * Returns `null` if neither passes validation.
 */
export function resolveVidSrcSourceId(input: {
  imdbId?: string | null | undefined;
  tmdbId?: string | number | null | undefined;
  id?: string | number | null | undefined;
}): string | null {
  if (typeof input.imdbId === "string") {
    const cleanImdb = input.imdbId.trim();
    if (IMDB_ID_RE.test(cleanImdb)) {
      return cleanImdb.toLowerCase();
    }
  }

  if (input.tmdbId !== undefined && input.tmdbId !== null) {
    const cleanTmdb = String(input.tmdbId).trim();
    if (TMDB_ID_RE.test(cleanTmdb) && Number(cleanTmdb) > 0) {
      return cleanTmdb;
    }
  }

  if (input.id !== undefined && input.id !== null) {
    const cleanId = String(input.id).trim();
    if (IMDB_ID_RE.test(cleanId)) {
      return cleanId.toLowerCase();
    }
    if (TMDB_ID_RE.test(cleanId) && Number(cleanId) > 0) {
      return cleanId;
    }
  }

  return null;
}

export function parseValidHttpsSubtitleUrl(rawUrl?: string | null): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strictly validates that an embed URL uses `https:`, targets an exact approved VidSrc domain,
 * carries no credentials or non-default port, and matches `/embed/movie/...` or `/embed/tv/...`.
 */
export function isApprovedEmbedUrl(candidate: string | null | undefined): boolean {
  if (typeof candidate !== "string" || !candidate.trim()) return false;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port !== "") return false;
    if (!APPROVED_VIDSRC_DOMAIN_SET.has(parsed.hostname.toLowerCase())) return false;

    if (EMBED_MOVIE_PATH_RE.test(parsed.pathname) || EMBED_TV_PATH_RE.test(parsed.pathname)) {
      return true;
    }

    if (parsed.pathname === "/embed/movie" || parsed.pathname === "/embed/tv") {
      const imdb = parsed.searchParams.get("imdb")?.trim() ?? "";
      const tmdb = parsed.searchParams.get("tmdb")?.trim() ?? "";
      return IMDB_ID_RE.test(imdb) || (TMDB_ID_RE.test(tmdb) && Number(tmdb) > 0);
    }

    return false;
  } catch {
    return false;
  }
}

export function getSafeIframeOrigin(embedUrl: string | null | undefined): string | null {
  if (!embedUrl) return null;
  try {
    const parsed = new URL(embedUrl);
    if (parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function normalizeVidSrcOrigin(rawDomain?: string | null): string {
  const domain = parseApprovedVidSrcDomain(rawDomain);
  return `https://${domain}`;
}

export function buildVidSrcEmbedUrl(params: {
  domain?: string | null;
  mediaType: MediaType;
  id?: string | number | null;
  imdbId?: string | null;
  tmdbId?: string | number | null;
  season?: number | undefined;
  episode?: number | undefined;
  useTvPicker?: boolean | undefined;
  urlFormat?: VidSrcClientUrlFormat | undefined;
  startAt?: number | undefined;
  settings?: Partial<PlayerSettings> | undefined;
}): string {
  const sourceId = resolveVidSrcSourceId({
    imdbId: params.imdbId,
    tmdbId: params.tmdbId,
    id: params.id,
  });
  if (!sourceId) return "";

  const domain = parseApprovedVidSrcDomain(params.domain ?? params.settings?.domain);
  const useTvPicker = Boolean(params.useTvPicker ?? params.settings?.useTvPicker);
  const urlFormat: VidSrcClientUrlFormat =
    params.urlFormat ?? params.settings?.urlFormat ?? "path";

  const safeSeason =
    typeof params.season === "number" &&
    Number.isInteger(params.season) &&
    params.season >= 1 &&
    params.season <= 200
      ? params.season
      : 1;
  const safeEpisode =
    typeof params.episode === "number" &&
    Number.isInteger(params.episode) &&
    params.episode >= 1 &&
    params.episode <= 5_000
      ? params.episode
      : 1;

  let url: URL;
  if (urlFormat === "query") {
    const idParamKey = IMDB_ID_RE.test(sourceId) ? "imdb" : "tmdb";
    url = new URL(`https://${domain}/embed/${params.mediaType}`);
    url.searchParams.set(idParamKey, sourceId);
    if (params.mediaType === "tv" && !useTvPicker) {
      url.searchParams.set("season", String(safeSeason));
      url.searchParams.set("episode", String(safeEpisode));
    }
  } else {
    let pathname: string;
    if (params.mediaType === "tv") {
      pathname = useTvPicker
        ? `/embed/tv/${sourceId}`
        : `/embed/tv/${sourceId}/${safeSeason}/${safeEpisode}`;
    } else {
      pathname = `/embed/movie/${sourceId}`;
    }
    url = new URL(`https://${domain}${pathname}`);
  }

  if (params.settings?.autoplay) {
    url.searchParams.set("autoplay", "1");
  }
  if (params.mediaType === "tv" && params.settings?.autonext) {
    url.searchParams.set("autonext", "1");
  }
  if (
    !useTvPicker &&
    typeof params.startAt === "number" &&
    Number.isFinite(params.startAt) &&
    params.startAt > 5
  ) {
    url.searchParams.set("startAt", String(Math.floor(params.startAt)));
  }

  const dsLang = params.settings?.dsLang?.trim();
  if (dsLang && DS_LANG_RE.test(dsLang)) {
    url.searchParams.set("ds_lang", dsLang.toLowerCase());
  }

  const validSubUrl = parseValidHttpsSubtitleUrl(params.settings?.subUrl);
  if (validSubUrl) {
    url.searchParams.set("sub_url", validSubUrl);
    const subLabel = params.settings?.subLabel?.trim().slice(0, 60);
    if (subLabel) {
      url.searchParams.set("sub_label", subLabel);
    }
    const subLang = params.settings?.subLang?.trim();
    if (subLang && SUB_LANG_RE.test(subLang)) {
      url.searchParams.set("sub_lang", subLang.toLowerCase());
    }
  }

  const candidate = url.toString();
  return isApprovedEmbedUrl(candidate) ? candidate : "";
}

/**
 * Critical VidSrc iframe sandbox compatibility helper.
 *
 * All `vidsrc.*` and `vidsrcme.*` hosts execute `/assets/sbx.js`, which assigns
 * `document.domain = document.domain` and redirects to `/sandbox.php` ("This content can't
 * be embedded in a sandboxed frame") whenever ANY `sandbox` attribute exists on the `<iframe>`
 * — even with `allow-scripts allow-same-origin`.
 *
 * Therefore, we return `undefined` (omit `sandbox` completely) for all `vidsrc.*` / `vidsrcme.*`
 * hosts so video playback never breaks, and apply a restrictive sandbox (omitting `allow-popups*`
 * and `allow-top-navigation*`) for non-`sbx.js` hosts.
 */
export function getCompatibleIframeSandbox(domain?: string | null): string | undefined {
  if (!domain || !domain.trim()) return undefined;
  const trimmed = domain.trim().toLowerCase();
  let host = trimmed;
  try {
    const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    host = new URL(withProtocol).hostname.toLowerCase();
  } catch {
    host = trimmed;
  }

  if (/^(?:[a-z0-9-]+\.)*vidsrc(?:me)?\.[a-z]{2,}$/i.test(host)) {
    return undefined;
  }

  return "allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock";
}

/**
 * Detects whether the MovieStream app itself is currently hosted inside a sandboxed
 * ancestor `<iframe>` (such as an IDE / preview pane). Because HTML5 sandbox flags
 * inherit down to all descendant iframes even when the child `<iframe>` omits `sandbox`,
 * VidSrc's `/assets/sbx.js` will redirect to `/sandbox.php` until the app is opened
 * in a normal top-level browser tab.
 */
export function isRunningInsideSandboxedAncestor(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  try {
    if (window.self === window.top) {
      return false;
    }
  } catch {
    // Cross-origin parent frame — proceed to sandbox probe
  }

  try {
    if (window.frameElement && window.frameElement.hasAttribute("sandbox")) {
      return true;
    }
  } catch {
    // Cross-origin frameElement access throws SecurityError; fall through to document.domain probe
  }

  try {
    const currentDomain = document.domain;
    if (currentDomain) {
      document.domain = currentDomain;
    }
    return false;
  } catch (err) {
    return String(err).toLowerCase().includes("sandbox");
  }
}

