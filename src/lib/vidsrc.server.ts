// Server-only VidSrc (vidsrc.sh + Custom Domain) Playback, Content Info & Catalog Provider Module.
//
// Responsibilities:
// 1. Strict, parameter-validated VidSrc embed URL builder supporting:
//    - Path format:
//      * Movie:      https://{host}/embed/movie/{id}
//      * TV show:    https://{host}/embed/tv/{id}
//      * TV season:  https://{host}/embed/tv/{id}/{season}
//      * TV episode: https://{host}/embed/tv/{id}/{season}/{episode}
//    - Query string format:
//      * Movie:      https://{host}/embed/movie?imdb={id} | ?tmdb={id}
//      * TV:         https://{host}/embed/tv?tmdb={id}&season={s}&episode={e}
//    - Playback & subtitle query params:
//      * autoplay (0|1), autonext (0|1, TV only), startAt (seconds >= 0)
//      * ds_lang (up to 3 comma-separated ISO 639-1 / 3-letter language codes, e.g. en,fr,de)
//      * sub_url (public HTTPS .vtt/.srt URL with CORS), sub_label, sub_lang
//      * Legacy vidsrc.to compatibility: sub.file, sub.label, sub.info
// 2. Content Info lookup:
//    - GET /info/movie/{id}.json
//    - GET /info/tv/{id}.json
//    - GET /info/tv/{id}/{season}/{episode}.json
// 3. Latest Content Lists (50 results/page):
//    - GET /movies/latest/page-{N}.json
//    - GET /tvshows/latest/page-{N}.json
//    - GET /episodes/latest/page-{N}.json
//    (plus legacy vidsrc.to /vapi/{kind}/{new|add}/{page} when baseUrl is vidsrc.to)
// 4. Content ID Lists (daily updated plain-text IDs):
//    - GET /ids/{movie_imdb|movie_tmdb|tv_imdb|tv_tmdb|eps_tmdb|eps_imdb}.txt
// 5. Persistent Supabase `playback_provider_settings` configuration (`provider_name = 'vidsrc'`)
//    including optional admin-configured Custom Domain (strictly public HTTPS, SSRF-hardened),
//    plus MovieStream auth/subscription/preview enforcement.
//
// SECURITY & COMPLIANCE:
// - Never extracts or proxies direct MP4/M3U8 streams from VidSrc's embed player.
// - Never accepts arbitrary user-supplied embed origins on playback endpoints.
// - Admin custom domain is strictly validated as public HTTPS (blocks loopback/private/link-local IPs).
// - Never uploads or stores titles in Bunny Stream (`bunnyUploadsTriggered: 0`).

import { getRemainingPreviewSeconds, verifyActiveSubscription } from "./access.server";
import { getServerEnv } from "./env.server";
import { ensureRiveStreamSchema, parsePositiveInt } from "./rivestream.server";

export const VIDSRC_PROVIDER_NAME = "vidsrc" as const;
export const VIDSRC_DEFAULT_BASE_URL = "https://vidsrc.sh" as const;
export const VIDSRC_BUILTIN_HOSTS = new Set([
  "vidsrc.sh",
  "www.vidsrc.sh",
  "vidsrc.to",
  "www.vidsrc.to",
]);

export const VIDSRC_ID_LIST_FILES = [
  "movie_imdb.txt",
  "movie_tmdb.txt",
  "tv_imdb.txt",
  "tv_tmdb.txt",
  "eps_tmdb.txt",
  "eps_imdb.txt",
] as const;

export type VidSrcIdListFile = (typeof VIDSRC_ID_LIST_FILES)[number];
export type VidSrcContentType = "movie" | "tv";
export type VidSrcFeedKind = "movie" | "tv" | "episode";
export type VidSrcFeedType = "new" | "add";
export type VidSrcUrlFormat = "path" | "query";
export type VidSrcIdKind = "tmdb" | "imdb";

export type VidSrcParsedMediaId = {
  id: string;
  idKind: VidSrcIdKind;
  tmdbId: number | null;
  imdbId: string | null;
};

export type VidSrcSubtitleTrack = {
  file: string;
  label: string;
  kind: "captions";
};

export type VidSrcProviderConfig = {
  providerName: "vidsrc";
  enabled: boolean;
  supportedContentTypes: VidSrcContentType[];
  movieEnabled: boolean;
  tvEnabled: boolean;
  downloadsEnabled: boolean;
  urlFormat: VidSrcUrlFormat;
  baseUrl: string;
  isCustomDomain: boolean;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
};

export type VidSrcPublicConfig = {
  provider: "vidsrc";
  enabled: boolean;
  supportedContentTypes: VidSrcContentType[];
  movieEnabled: boolean;
  tvEnabled: boolean;
  downloadsEnabled: boolean;
  urlFormat: VidSrcUrlFormat;
  allowedOrigin: string;
  isCustomDomain: boolean;
  supportsImdbId: boolean;
  supportsTmdbId: boolean;
  supportsCustomSubtitles: boolean;
  supportsPlayerEvents: boolean;
};

export type VidSrcUrlSuccess = {
  success: true;
  provider: "vidsrc";
  type: VidSrcContentType;
  id: string;
  idKind: VidSrcIdKind;
  tmdbId: number | null;
  imdbId: string | null;
  embedUrl: string;
  season?: number;
  episode?: number;
  startAt?: number;
  autoplay?: boolean;
  autonext?: boolean;
  dsLang?: string;
  subtitleMode?: "single" | "multi";
};

export type VidSrcUrlError = {
  success: false;
  provider: "vidsrc";
  code:
    | "VALIDATION_ERROR"
    | "INVALID_MEDIA_ID"
    | "INVALID_SEASON_OR_EPISODE"
    | "INVALID_TYPE"
    | "INVALID_SUBTITLE_URL"
    | "INVALID_LANGUAGE"
    | "INVALID_DOMAIN"
    | "PROVIDER_DISABLED"
    | "CONTENT_TYPE_DISABLED"
    | "UNAUTHORIZED"
    | "PREMIUM_REQUIRED"
    | "PREVIEW_USED"
    | "PROMO_EXPIRED"
    | "NOT_FOUND";
  error: string;
  status: number;
  previewRemaining?: number;
};

export type VidSrcAuthorizedPlaybackResult =
  | (VidSrcUrlSuccess & {
      previewRemaining: number | null;
      isPremium: boolean;
      cached: boolean;
    })
  | VidSrcUrlError;

export type VidSrcSeasonInfo = {
  season: number;
  episodes: number;
  firstEpisode: number | null;
  lastEpisode: number | null;
  quality: string | null;
};

export type VidSrcContentInfoResult =
  | {
      success: true;
      available: true;
      provider: "vidsrc";
      type: "movie" | "tv" | "episode";
      imdbId: string | null;
      tmdbId: number | null;
      title: string;
      year: number | null;
      quality: string | null;
      poster: string | null;
      imdbRating: number | null;
      embedUrl: string | null;
      embedUrlTmdb: string | null;
      timeAdded: string | null;
      season?: number;
      episode?: number;
      seasons?: VidSrcSeasonInfo[];
      totalEpisodes?: number;
      endpointUrl: string;
    }
  | {
      success: true;
      available: false;
      provider: "vidsrc";
      statusCode: 404;
      message: string;
      endpointUrl: string;
    }
  | {
      success: false;
      provider: "vidsrc";
      code: "VALIDATION_ERROR" | "UPSTREAM_ERROR";
      error: string;
      status: number;
      endpointUrl?: string;
    };

export type VidSrcLatestItem = {
  id: string;
  title: string;
  type: "movie" | "tv" | "episode";
  imdbId: string | null;
  tmdbId: number | null;
  season: number | null;
  episode: number | null;
  releaseDate: string | null;
  releaseYear: number | null;
  quality: string | null;
  timeAdded: string | null;
  embedUrl: string | null;
  embedUrlTmdb: string | null;
};

export type VidSrcLatestFeedResult = {
  success: true;
  provider: "vidsrc";
  kind: VidSrcFeedKind;
  feedType: VidSrcFeedType | "latest";
  page: number;
  totalPages: number | null;
  endpointUrl: string;
  items: VidSrcLatestItem[];
};

export type VidSrcLatestFeedError = {
  success: false;
  provider: "vidsrc";
  code: "VALIDATION_ERROR" | "UPSTREAM_ERROR";
  error: string;
  status: number;
  endpointUrl?: string;
};

export type VidSrcIdListResult =
  | {
      success: true;
      provider: "vidsrc";
      file: VidSrcIdListFile;
      endpointUrl: string;
      totalCount: number;
      offset: number;
      limit: number;
      items: string[];
    }
  | {
      success: false;
      provider: "vidsrc";
      code: "VALIDATION_ERROR" | "UPSTREAM_ERROR";
      error: string;
      status: number;
      endpointUrl?: string;
    };

export type VidSrcCatalogImportSummary = {
  kind: "movie" | "tv";
  feedType: VidSrcFeedType | "latest";
  page: number;
  fetched: number;
  moviesImported: number;
  moviesUpdated: number;
  seriesImported: number;
  seriesUpdated: number;
  skipped: number;
  bunnyUploadsTriggered: 0;
  errors: string[];
};

const CONFIG_CACHE_TTL_MS = 15_000;
let cachedConfig: { value: VidSrcProviderConfig; expiresAt: number } | null = null;
let fallbackInMemoryConfig: VidSrcProviderConfig | null = null;

const EMBED_URL_CACHE_MAX = 500;
const embedUrlCache = new Map<string, VidSrcUrlSuccess>();

const IMDB_ID_RE = /^tt\d{5,10}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANG_CODE_RE = /^[a-z]{2,3}$/i;

function isDisallowedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || !h.includes(".")) return true;
  // Block raw IPv4/IPv6 literals to prevent direct IP SSRF or non-domain custom hosts
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || h.includes(":")) return true;
  if (
    h === "localhost" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".localhost") ||
    h.endsWith(".home.arpa")
  ) {
    return true;
  }
  return false;
}

/**
 * Strictly validates an admin-configured VidSrc custom domain or official mirror URL.
 * Accepts `https://<public-domain>` (or bare domain like `player.yoursite.com` -> `https://player.yoursite.com`).
 * Rejects non-HTTPS, credentials, paths/queries, IP addresses, and loopback/private/local hostnames.
 */
export function validateVidSrcDomainOrigin(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed.length > 255) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return null;
  }
  const candidate = /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
    if (parsed.search || parsed.hash) return null;
    if (parsed.port) return null;
    if (isDisallowedHostname(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isCustomVidSrcDomain(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return !VIDSRC_BUILTIN_HOSTS.has(host);
  } catch {
    return false;
  }
}

function isLegacyVidSrcToOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === "vidsrc.to" || host === "www.vidsrc.to";
  } catch {
    return false;
  }
}

/**
 * Resolves the active VidSrc origin:
 * 1. Explicit validated override (from Supabase admin config — allows official mirrors OR validated custom domains)
 * 2. `VIDSRC_BASE_URL` server env var
 * 3. Default `https://vidsrc.sh`
 */
export function resolveSafeVidSrcBaseUrl(
  rawOverride?: string | null,
  env: Record<string, string | undefined> = process.env,
  options?: { allowCustomDomain?: boolean },
): string {
  const allowCustom = options?.allowCustomDomain !== false;
  const candidate = rawOverride?.trim() || getServerEnv("VIDSRC_BASE_URL", env)?.trim() || "";
  if (!candidate) return VIDSRC_DEFAULT_BASE_URL;

  const validOrigin = validateVidSrcDomainOrigin(candidate);
  if (!validOrigin) return VIDSRC_DEFAULT_BASE_URL;

  if (!allowCustom && isCustomVidSrcDomain(validOrigin)) {
    return VIDSRC_DEFAULT_BASE_URL;
  }
  return validOrigin;
}

export function normalizeVidSrcType(raw: unknown): VidSrcContentType | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "movie") return "movie";
  if (v === "tv" || v === "series" || v === "show") return "tv";
  return null;
}

export function normalizeVidSrcFeedKind(raw: unknown): VidSrcFeedKind | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "movie" || v === "movies") return "movie";
  if (v === "tv" || v === "tvshows" || v === "series" || v === "show") return "tv";
  if (v === "episode" || v === "episodes") return "episode";
  return null;
}

export function normalizeVidSrcFeedType(raw: unknown): VidSrcFeedType | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "new") return "new";
  if (v === "add") return "add";
  return null;
}

export function normalizeVidSrcIdListFile(raw: unknown): VidSrcIdListFile | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  const normalized = v.endsWith(".txt") ? v : `${v}.txt`;
  return (VIDSRC_ID_LIST_FILES as readonly string[]).includes(normalized)
    ? (normalized as VidSrcIdListFile)
    : null;
}

/**
 * Parses and strictly validates a VidSrc media ID:
 * - Positive numeric TMDB ID (`1..999999999`), OR
 * - IMDb ID with `tt` prefix (`tt` followed by 5–10 digits, normalized to lowercase).
 */
export function parseVidSrcMediaId(raw: unknown): VidSrcParsedMediaId | null {
  const asTmdb = parsePositiveInt(raw, { min: 1, max: 999_999_999 });
  if (asTmdb !== null) {
    return {
      id: String(asTmdb),
      idKind: "tmdb",
      tmdbId: asTmdb,
      imdbId: null,
    };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (IMDB_ID_RE.test(trimmed)) {
      const normalized = trimmed.toLowerCase();
      return {
        id: normalized,
        idKind: "imdb",
        tmdbId: null,
        imdbId: normalized,
      };
    }
  }
  return null;
}

function parseOptionalBoolFlag(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "boolean") return raw;
  if (raw === 1 || raw === "1" || raw === "true") return true;
  if (raw === 0 || raw === "0" || raw === "false") return false;
  return undefined;
}

function parseStartAtSeconds(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 86_400) return undefined;
  return Math.round(n * 10) / 10;
}

/**
 * Validates `ds_lang`: comma-separated priority list of up to 3 ISO 639-1 (e.g. `en`)
 * or 3-letter codes (e.g. `eng`), like `en,fr,de`.
 */
export function normalizeVidSrcDsLang(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return null;
  if (!parts.every((p) => LANG_CODE_RE.test(p))) return null;
  return parts.join(",");
}

export function normalizeVidSrcSingleLang(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (!LANG_CODE_RE.test(v)) return null;
  return v;
}

/**
 * Validates a public HTTPS custom subtitle URL (`sub_url` for `.vtt`/`.srt`, `sub.file` for `.vtt`,
 * or `sub.info` for subtitle JSON).
 * Rejects non-HTTPS, credentials-in-URL, IP literals, loopback/private/local hosts, and overly long URLs.
 */
export function validateVidSrcSubtitleUrl(
  rawUrl: unknown,
  opts: { allowedExtensions?: readonly string[]; requireVttExtension?: boolean } = {},
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2_048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (isDisallowedHostname(parsed.hostname)) return null;
    const lowerPath = parsed.pathname.toLowerCase();
    if (opts.requireVttExtension && !lowerPath.endsWith(".vtt")) {
      return null;
    }
    if (
      opts.allowedExtensions &&
      opts.allowedExtensions.length > 0 &&
      !opts.allowedExtensions.some((ext) => lowerPath.endsWith(ext.toLowerCase()))
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeVidSrcSubtitleLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\r\n\t<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return cleaned || null;
}

/**
 * Formats an array of validated subtitle tracks into VidSrc's multi-track JSON schema:
 * `[{ file: "https://...", label: "English", kind: "captions" }]`.
 */
export function buildVidSrcSubtitlesJson(
  tracks: Array<{ file: string; label: string }>,
): VidSrcSubtitleTrack[] {
  const valid: VidSrcSubtitleTrack[] = [];
  for (const track of tracks) {
    const file = validateVidSrcSubtitleUrl(track.file, { allowedExtensions: [".vtt", ".srt"] });
    const label = sanitizeVidSrcSubtitleLabel(track.label);
    if (file && label) {
      valid.push({ file, label, kind: "captions" });
    }
  }
  return valid;
}

/**
 * Pure, strictly validated VidSrc embed URL builder supporting both `vidsrc.sh` / custom domains
 * and legacy `vidsrc.to`.
 *
 * Path format (default):
 * - Movie:      https://vidsrc.sh/embed/movie/{id}
 * - TV show:    https://vidsrc.sh/embed/tv/{id}
 * - TV season:  https://vidsrc.sh/embed/tv/{id}/{season}
 * - TV episode: https://vidsrc.sh/embed/tv/{id}/{season}/{episode}
 *
 * Query string format (`format: "query"`):
 * - Movie:      https://vidsrc.sh/embed/movie?imdb={id} or ?tmdb={id}
 * - TV:         https://vidsrc.sh/embed/tv?tmdb={id}&season={s}&episode={e}
 *
 * Query parameters:
 * - `autoplay=0|1`, `autonext=0|1` (TV only), `startAt=<seconds>`
 * - `ds_lang=en,fr,de` (up to 3 ISO codes)
 * - `sub_url=https://...(.vtt|.srt)`, `sub_label=...`, `sub_lang=en`
 * - Legacy `sub.file` / `sub.label` / `sub.info`
 */
export function buildVidSrcEmbedUrl(
  rawInput: {
    type?: unknown;
    id?: unknown;
    tmdbId?: unknown;
    imdbId?: unknown;
    season?: unknown;
    episode?: unknown;
    format?: VidSrcUrlFormat | undefined;
    autoplay?: unknown;
    autonext?: unknown;
    startAt?: unknown;
    dsLang?: unknown;
    subUrl?: unknown;
    subFile?: unknown;
    subLabel?: unknown;
    subLang?: unknown;
    subInfo?: unknown;
  },
  options?: {
    baseUrl?: string | null;
  },
): VidSrcUrlSuccess | VidSrcUrlError {
  const type = normalizeVidSrcType(rawInput.type);
  if (!type) {
    return {
      success: false,
      provider: "vidsrc",
      code: "INVALID_TYPE",
      error: "Invalid content type. Expected 'movie' or 'tv'.",
      status: 400,
    };
  }

  const rawMediaId =
    rawInput.id !== undefined && rawInput.id !== null && rawInput.id !== ""
      ? rawInput.id
      : rawInput.imdbId !== undefined && rawInput.imdbId !== null && rawInput.imdbId !== ""
        ? rawInput.imdbId
        : rawInput.tmdbId;

  const parsedId = parseVidSrcMediaId(rawMediaId);
  if (!parsedId) {
    return {
      success: false,
      provider: "vidsrc",
      code: "INVALID_MEDIA_ID",
      error:
        "A valid positive numeric TMDB ID or IMDb ID with 'tt' prefix (e.g. 68721 or tt1300854) is required.",
      status: 400,
    };
  }

  let season: number | undefined;
  let episode: number | undefined;
  if (type === "tv") {
    const hasSeason =
      rawInput.season !== undefined && rawInput.season !== null && rawInput.season !== "";
    const hasEpisode =
      rawInput.episode !== undefined && rawInput.episode !== null && rawInput.episode !== "";

    if (hasEpisode && !hasSeason) {
      return {
        success: false,
        provider: "vidsrc",
        code: "INVALID_SEASON_OR_EPISODE",
        error: "TV episode embed requires a valid positive integer season number alongside episode.",
        status: 400,
      };
    }

    if (hasSeason) {
      const parsedSeason = parsePositiveInt(rawInput.season, { min: 1, max: 200 });
      if (!parsedSeason) {
        return {
          success: false,
          provider: "vidsrc",
          code: "INVALID_SEASON_OR_EPISODE",
          error: "Season must be a positive integer between 1 and 200.",
          status: 400,
        };
      }
      season = parsedSeason;
    }

    if (hasEpisode) {
      const parsedEpisode = parsePositiveInt(rawInput.episode, { min: 1, max: 5_000 });
      if (!parsedEpisode) {
        return {
          success: false,
          provider: "vidsrc",
          code: "INVALID_SEASON_OR_EPISODE",
          error: "Episode must be a positive integer between 1 and 5000.",
          status: 400,
        };
      }
      episode = parsedEpisode;
    }
  }

  const safeOrigin = resolveSafeVidSrcBaseUrl(options?.baseUrl);
  const legacyOrigin = isLegacyVidSrcToOrigin(safeOrigin);
  const format: VidSrcUrlFormat = rawInput.format === "query" && !legacyOrigin ? "query" : "path";

  const autoplay = parseOptionalBoolFlag(rawInput.autoplay);
  const autonext = type === "tv" ? parseOptionalBoolFlag(rawInput.autonext) : undefined;
  const startAt = parseStartAtSeconds(rawInput.startAt);

  let dsLang: string | undefined;
  if (rawInput.dsLang !== undefined && rawInput.dsLang !== null && rawInput.dsLang !== "") {
    const parsedLang = normalizeVidSrcDsLang(rawInput.dsLang);
    if (!parsedLang) {
      return {
        success: false,
        provider: "vidsrc",
        code: "INVALID_LANGUAGE",
        error:
          "ds_lang must be up to 3 comma-separated ISO 639-1 or 3-letter codes (e.g. en or en,fr,de).",
        status: 400,
      };
    }
    dsLang = parsedLang;
  }

  // Validate optional custom subtitles (`sub_url` supports .vtt/.srt on vidsrc.sh; legacy `sub.file` / `sub.info` on vidsrc.to)
  const hasSubInfo =
    rawInput.subInfo !== undefined && rawInput.subInfo !== null && rawInput.subInfo !== "";
  const rawSubSingle =
    rawInput.subUrl !== undefined && rawInput.subUrl !== null && rawInput.subUrl !== ""
      ? rawInput.subUrl
      : rawInput.subFile;
  const hasSubSingle =
    rawSubSingle !== undefined && rawSubSingle !== null && rawSubSingle !== "";

  let safeSubInfo: string | null = null;
  let safeSubUrl: string | null = null;
  let safeSubLabel: string | null = null;
  let safeSubLang: string | null = null;
  let subtitleMode: "single" | "multi" | undefined;

  if (hasSubInfo) {
    safeSubInfo = validateVidSrcSubtitleUrl(rawInput.subInfo);
    if (!safeSubInfo) {
      return {
        success: false,
        provider: "vidsrc",
        code: "INVALID_SUBTITLE_URL",
        error: "sub.info must be a valid public HTTPS URL serving a CORS-enabled subtitle JSON file.",
        status: 400,
      };
    }
    subtitleMode = "multi";
  } else if (hasSubSingle) {
    safeSubUrl = validateVidSrcSubtitleUrl(rawSubSingle, {
      allowedExtensions: legacyOrigin ? [".vtt"] : [".vtt", ".srt"],
    });
    if (!safeSubUrl) {
      return {
        success: false,
        provider: "vidsrc",
        code: "INVALID_SUBTITLE_URL",
        error: legacyOrigin
          ? "sub.file must be a valid public HTTPS URL ending in .vtt with CORS enabled."
          : "sub_url must be a valid public HTTPS URL ending in .vtt or .srt with CORS enabled.",
        status: 400,
      };
    }
    safeSubLabel = sanitizeVidSrcSubtitleLabel(rawInput.subLabel);
    if (rawInput.subLang !== undefined && rawInput.subLang !== null && rawInput.subLang !== "") {
      safeSubLang = normalizeVidSrcSingleLang(rawInput.subLang);
      if (!safeSubLang) {
        return {
          success: false,
          provider: "vidsrc",
          code: "INVALID_LANGUAGE",
          error: "sub_lang must be a valid 2- or 3-letter ISO language code (e.g. en).",
          status: 400,
        };
      }
    }
    subtitleMode = "single";
  }

  const cacheKey = [
    safeOrigin,
    format,
    type,
    parsedId.id,
    season ?? "",
    episode ?? "",
    autoplay === undefined ? "" : autoplay ? "1" : "0",
    autonext === undefined ? "" : autonext ? "1" : "0",
    startAt ?? "",
    dsLang ?? "",
    safeSubInfo ?? "",
    safeSubUrl ?? "",
    safeSubLabel ?? "",
    safeSubLang ?? "",
  ].join("|");

  const cached = embedUrlCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const params = new URLSearchParams();
  let path: string;

  if (format === "query") {
    path = `/embed/${type}`;
    params.set(parsedId.idKind === "imdb" ? "imdb" : "tmdb", parsedId.id);
    if (type === "tv" && season !== undefined) {
      params.set("season", String(season));
      if (episode !== undefined) {
        params.set("episode", String(episode));
      }
    }
  } else {
    path = `/embed/${type}/${encodeURIComponent(parsedId.id)}`;
    if (type === "tv" && season !== undefined) {
      path += `/${season}`;
      if (episode !== undefined) {
        path += `/${episode}`;
      }
    }
  }

  if (autoplay !== undefined) {
    params.set("autoplay", autoplay ? "1" : "0");
  }
  if (autonext !== undefined && type === "tv") {
    params.set("autonext", autonext ? "1" : "0");
  }
  if (startAt !== undefined && startAt > 0) {
    params.set("startAt", String(startAt));
  }
  if (dsLang) {
    params.set("ds_lang", dsLang);
  }

  if (safeSubInfo) {
    params.set("sub.info", safeSubInfo);
  } else if (safeSubUrl) {
    if (legacyOrigin) {
      params.set("sub.file", safeSubUrl);
      if (safeSubLabel) params.set("sub.label", safeSubLabel);
    } else {
      params.set("sub_url", safeSubUrl);
      if (safeSubLabel) params.set("sub_label", safeSubLabel);
      if (safeSubLang) params.set("sub_lang", safeSubLang);
    }
  }

  const query = params.toString();
  const embedUrl = query ? `${safeOrigin}${path}?${query}` : `${safeOrigin}${path}`;

  const result: VidSrcUrlSuccess = {
    success: true,
    provider: "vidsrc",
    type,
    id: parsedId.id,
    idKind: parsedId.idKind,
    tmdbId: parsedId.tmdbId,
    imdbId: parsedId.imdbId,
    embedUrl,
    ...(type === "tv" && season !== undefined ? { season } : {}),
    ...(type === "tv" && season !== undefined && episode !== undefined ? { episode } : {}),
    ...(startAt !== undefined && startAt > 0 ? { startAt } : {}),
    ...(autoplay !== undefined ? { autoplay } : {}),
    ...(autonext !== undefined ? { autonext } : {}),
    ...(dsLang ? { dsLang } : {}),
    ...(subtitleMode ? { subtitleMode } : {}),
  };

  if (embedUrlCache.size >= EMBED_URL_CACHE_MAX) {
    const oldestKey = embedUrlCache.keys().next().value;
    if (oldestKey !== undefined) embedUrlCache.delete(oldestKey);
  }
  embedUrlCache.set(cacheKey, result);
  return result;
}

/**
 * Validates that an embed URL strictly targets the configured VidSrc HTTPS domain
 * and matches path or query-string movie/TV embed patterns.
 */
export function isAllowedVidSrcEmbedUrl(
  rawUrl: string,
  allowedBaseUrl?: string | null,
): boolean {
  try {
    const safeOrigin = resolveSafeVidSrcBaseUrl(allowedBaseUrl);
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.origin !== safeOrigin) return false;
    const moviePath = /^\/embed\/movie\/(tt\d{5,10}|\d{1,10})$/i.test(parsed.pathname);
    const tvPath =
      /^\/embed\/tv\/(tt\d{5,10}|\d{1,10})(?:\/\d{1,3}(?:[/-]\d{1,4})?)?$/i.test(parsed.pathname);
    if (moviePath || tvPath) return true;

    if (parsed.pathname === "/embed/movie" || parsed.pathname === "/embed/tv") {
      const imdb = parsed.searchParams.get("imdb");
      const tmdb = parsed.searchParams.get("tmdb");
      const validImdb = Boolean(imdb && IMDB_ID_RE.test(imdb));
      const validTmdb = Boolean(tmdb && /^\d{1,10}$/.test(tmdb));
      return validImdb || validTmdb;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Builds strictly validated VidSrc Content Info JSON URL:
 * - Movie:   https://{origin}/info/movie/{id}.json
 * - TV show: https://{origin}/info/tv/{id}.json
 * - Episode: https://{origin}/info/tv/{id}/{season}/{episode}.json
 */
export function buildVidSrcInfoApiUrl(
  input: {
    type?: unknown;
    id?: unknown;
    season?: unknown;
    episode?: unknown;
  },
  options?: { baseUrl?: string | null },
): { ok: true; type: VidSrcContentType; id: string; season?: number; episode?: number; url: string } | { ok: false; error: string } {
  const type = normalizeVidSrcType(input.type);
  if (!type) return { ok: false, error: "Invalid content type. Expected 'movie' or 'tv'." };

  const parsedId = parseVidSrcMediaId(input.id);
  if (!parsedId) {
    return {
      ok: false,
      error: "A valid positive numeric TMDB ID or IMDb ID with 'tt' prefix is required.",
    };
  }

  let season: number | undefined;
  let episode: number | undefined;
  if (type === "tv") {
    const hasSeason = input.season !== undefined && input.season !== null && input.season !== "";
    const hasEpisode = input.episode !== undefined && input.episode !== null && input.episode !== "";
    if (hasSeason !== hasEpisode) {
      return {
        ok: false,
        error: "Provide both season and episode to query an episode, or omit both for the whole show.",
      };
    }
    if (hasSeason && hasEpisode) {
      const s = parsePositiveInt(input.season, { min: 1, max: 200 });
      const e = parsePositiveInt(input.episode, { min: 1, max: 5_000 });
      if (!s || !e) {
        return { ok: false, error: "Season and episode must be positive integers." };
      }
      season = s;
      episode = e;
    }
  }

  const safeOrigin = resolveSafeVidSrcBaseUrl(options?.baseUrl);
  const path =
    type === "tv" && season !== undefined && episode !== undefined
      ? `/info/tv/${encodeURIComponent(parsedId.id)}/${season}/${episode}.json`
      : `/info/${type}/${encodeURIComponent(parsedId.id)}.json`;

  return {
    ok: true,
    type,
    id: parsedId.id,
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
    url: `${safeOrigin}${path}`,
  };
}

/**
 * Fetches metadata & availability for a single movie, TV show, or episode from `/info/...json`.
 * Returns `available: true` on HTTP 200 and `available: false` on HTTP 404.
 */
export async function fetchVidSrcContentInfo(
  input: {
    type: VidSrcContentType;
    id: string | number;
    season?: number | undefined;
    episode?: number | undefined;
  },
  options?: { baseUrl?: string | null; fetchImpl?: typeof fetch },
): Promise<VidSrcContentInfoResult> {
  const built = buildVidSrcInfoApiUrl(input, { baseUrl: options?.baseUrl });
  if (!built.ok) {
    return {
      success: false,
      provider: "vidsrc",
      code: "VALIDATION_ERROR",
      error: built.error,
      status: 400,
    };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetchImpl(built.url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "MovieStream/1.0",
      },
      signal: controller.signal,
    });

    if (res.status === 404) {
      const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
      return {
        success: true,
        available: false,
        provider: "vidsrc",
        statusCode: 404,
        message:
          typeof body?.message === "string" && body.message.trim()
            ? body.message.trim()
            : "This title is not available on VidSrc.",
        endpointUrl: built.url,
      };
    }

    if (!res.ok) {
      return {
        success: false,
        provider: "vidsrc",
        code: "UPSTREAM_ERROR",
        error: `VidSrc info API responded with HTTP ${res.status}.`,
        status: 502,
        endpointUrl: built.url,
      };
    }

    const rec = (await res.json()) as Record<string, unknown>;
    const rawImdb = typeof rec["imdb_id"] === "string" ? rec["imdb_id"].trim() : null;
    const imdbId = rawImdb && IMDB_ID_RE.test(rawImdb) ? rawImdb.toLowerCase() : null;
    const tmdbId = parsePositiveInt(rec["tmdb_id"], { min: 1, max: 999_999_999 });
    const title = String(rec["title"] ?? rec["show_title"] ?? `Title ${built.id}`).trim();
    const year = extractYearFromDate(rec["year"]);
    const quality =
      typeof rec["quality"] === "string" && rec["quality"].trim() ? rec["quality"].trim() : null;
    const poster =
      typeof rec["poster"] === "string" && rec["poster"].startsWith("https://")
        ? rec["poster"]
        : null;
    const parsedRating = Number(rec["imdb_rating"]);
    const imdbRating =
      Number.isFinite(parsedRating) && parsedRating > 0 && parsedRating <= 10
        ? Number(parsedRating.toFixed(1))
        : null;
    const timeAdded =
      typeof rec["time_added"] === "string" && rec["time_added"].trim()
        ? rec["time_added"].trim()
        : null;

    const rawType = String(rec["type"] ?? "").toLowerCase();
    const outType: "movie" | "tv" | "episode" =
      rawType === "episode" || (built.season !== undefined && built.episode !== undefined)
        ? "episode"
        : rawType === "tv" || built.type === "tv"
          ? "tv"
          : "movie";

    const seasons: VidSrcSeasonInfo[] | undefined = Array.isArray(rec["seasons"])
      ? (rec["seasons"] as Array<Record<string, unknown>>)
          .map((s) => {
            const seasonNum = parsePositiveInt(s["season"], { min: 1, max: 200 });
            const epCount = parsePositiveInt(s["episodes"], { min: 1, max: 5_000 }) ?? 0;
            if (!seasonNum) return null;
            return {
              season: seasonNum,
              episodes: epCount,
              firstEpisode: parsePositiveInt(s["first_episode"], { min: 1, max: 5_000 }),
              lastEpisode: parsePositiveInt(s["last_episode"], { min: 1, max: 5_000 }),
              quality: typeof s["quality"] === "string" ? s["quality"].trim() : null,
            };
          })
          .filter((x): x is VidSrcSeasonInfo => x !== null)
      : undefined;

    const totalEpisodes =
      parsePositiveInt(rec["total_episodes"], { min: 1, max: 50_000 }) ?? undefined;
    const safeOrigin = resolveSafeVidSrcBaseUrl(options?.baseUrl);

    const safeEmbedUrl =
      typeof rec["embed_url"] === "string" && isAllowedVidSrcEmbedUrl(rec["embed_url"], safeOrigin)
        ? rec["embed_url"]
        : null;
    const safeEmbedUrlTmdb =
      typeof rec["embed_url_tmdb"] === "string" &&
      isAllowedVidSrcEmbedUrl(rec["embed_url_tmdb"], safeOrigin)
        ? rec["embed_url_tmdb"]
        : null;

    return {
      success: true,
      available: true,
      provider: "vidsrc",
      type: outType,
      imdbId,
      tmdbId,
      title,
      year,
      quality,
      poster,
      imdbRating,
      embedUrl: safeEmbedUrl,
      embedUrlTmdb: safeEmbedUrlTmdb,
      timeAdded,
      ...(built.season !== undefined ? { season: built.season } : {}),
      ...(built.episode !== undefined ? { episode: built.episode } : {}),
      ...(seasons ? { seasons } : {}),
      ...(totalEpisodes !== undefined ? { totalEpisodes } : {}),
      endpointUrl: built.url,
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "VidSrc content info API timed out after 6 seconds."
        : "Unable to reach the VidSrc content info API.";
    return {
      success: false,
      provider: "vidsrc",
      code: "UPSTREAM_ERROR",
      error: message,
      status: 502,
      endpointUrl: built.url,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds strictly validated VidSrc Latest Content Lists URLs:
 *
 * On `vidsrc.sh` and custom domains (default):
 * - Movies:   https://{origin}/movies/latest/page-{N}.json
 * - TV shows: https://{origin}/tvshows/latest/page-{N}.json
 * - Episodes: https://{origin}/episodes/latest/page-{N}.json
 *
 * On legacy `vidsrc.to`:
 * - Movies:   https://vidsrc.to/vapi/movie/{new|add}[/{page}]
 * - TV shows: https://vidsrc.to/vapi/tv/{new|add}[/{page}]
 * - Episodes: https://vidsrc.to/vapi/episode/latest[/{page}]
 */
export function buildVidSrcLatestApiUrl(
  input: {
    kind?: unknown;
    type?: unknown;
    page?: unknown;
  },
  options?: { baseUrl?: string | null },
):
  | {
      ok: true;
      kind: VidSrcFeedKind;
      feedType: VidSrcFeedType | "latest";
      page: number;
      url: string;
    }
  | { ok: false; error: string } {
  const kind = normalizeVidSrcFeedKind(input.kind);
  if (!kind) {
    return { ok: false, error: "Invalid feed kind. Expected 'movie', 'tv', or 'episode'." };
  }

  let page = 1;
  const hasPage = input.page !== undefined && input.page !== null && input.page !== "";
  if (hasPage) {
    const parsedPage = parsePositiveInt(input.page, { min: 1, max: 50_000 });
    if (!parsedPage) {
      return { ok: false, error: "Page must be a positive integer between 1 and 50000." };
    }
    page = parsedPage;
  }

  const safeOrigin = resolveSafeVidSrcBaseUrl(options?.baseUrl);

  if (isLegacyVidSrcToOrigin(safeOrigin)) {
    if (kind === "episode") {
      const path = hasPage ? `/vapi/episode/latest/${page}` : "/vapi/episode/latest";
      return { ok: true, kind: "episode", feedType: "latest", page, url: `${safeOrigin}${path}` };
    }
    const feedType = normalizeVidSrcFeedType(input.type ?? "new");
    if (!feedType) {
      return { ok: false, error: "Feed type must be 'new' or 'add'." };
    }
    const path = hasPage ? `/vapi/${kind}/${feedType}/${page}` : `/vapi/${kind}/${feedType}`;
    return { ok: true, kind, feedType, page, url: `${safeOrigin}${path}` };
  }

  // Modern vidsrc.sh / custom domain paginated JSON feeds (50 items/page)
  const segment =
    kind === "movie" ? "movies" : kind === "tv" ? "tvshows" : "episodes";
  return {
    ok: true,
    kind,
    feedType: "latest",
    page,
    url: `${safeOrigin}/${segment}/latest/page-${page}.json`,
  };
}

/**
 * Fetches a plain-text daily VidSrc Content ID List from `/ids/{file}` (e.g. `movie_tmdb.txt`).
 */
export async function fetchVidSrcIdList(
  input: {
    file: VidSrcIdListFile;
    offset?: number | undefined;
    limit?: number | undefined;
  },
  options?: { baseUrl?: string | null; fetchImpl?: typeof fetch },
): Promise<VidSrcIdListResult> {
  const file = normalizeVidSrcIdListFile(input.file);
  if (!file) {
    return {
      success: false,
      provider: "vidsrc",
      code: "VALIDATION_ERROR",
      error: `Invalid ID list file. Expected one of: ${VIDSRC_ID_LIST_FILES.join(", ")}`,
      status: 400,
    };
  }

  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const limit = Math.min(Math.max(1, Math.floor(input.limit ?? 100)), 500);
  const safeOrigin = resolveSafeVidSrcBaseUrl(options?.baseUrl);
  const endpointUrl = `${safeOrigin}/ids/${file}`;

  const fetchImpl = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchImpl(endpointUrl, {
      method: "GET",
      headers: {
        Accept: "text/plain",
        "User-Agent": "MovieStream/1.0",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        success: false,
        provider: "vidsrc",
        code: "UPSTREAM_ERROR",
        error: `VidSrc ID list responded with HTTP ${res.status}.`,
        status: 502,
        endpointUrl,
      };
    }

    const text = await res.text();
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && /^[a-z0-9_]+$/i.test(line));

    return {
      success: true,
      provider: "vidsrc",
      file,
      endpointUrl,
      totalCount: lines.length,
      offset,
      limit,
      items: lines.slice(offset, offset + limit),
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "VidSrc ID list request timed out."
        : "Unable to reach the VidSrc ID list endpoint.";
    return {
      success: false,
      provider: "vidsrc",
      code: "UPSTREAM_ERROR",
      error: message,
      status: 502,
      endpointUrl,
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeVidSrcUrlFormat(raw: unknown): VidSrcUrlFormat {
  if (raw === "query" || raw === "aggregator") return "query";
  return "path";
}

function urlFormatToDbDefaultMode(format: VidSrcUrlFormat): "standard" | "aggregator" {
  return format === "query" ? "aggregator" : "standard";
}

function defaultVidSrcConfig(): VidSrcProviderConfig {
  const now = new Date().toISOString();
  const baseUrl = resolveSafeVidSrcBaseUrl();
  return {
    providerName: "vidsrc",
    enabled: true,
    supportedContentTypes: ["movie", "tv"],
    movieEnabled: true,
    tvEnabled: true,
    downloadsEnabled: true,
    urlFormat: "path",
    baseUrl,
    isCustomDomain: isCustomVidSrcDomain(baseUrl),
    createdAt: now,
    updatedAt: now,
    updatedBy: null,
  };
}

function rowToConfig(row: Record<string, unknown>): VidSrcProviderConfig {
  const rawTypes = Array.isArray(row["supported_content_types"])
    ? (row["supported_content_types"] as unknown[])
        .map((t) => normalizeVidSrcType(t))
        .filter((t): t is VidSrcContentType => t !== null)
    : [];
  const movieEnabled =
    typeof row["movie_enabled"] === "boolean"
      ? row["movie_enabled"]
      : rawTypes.length === 0 || rawTypes.includes("movie");
  const tvEnabled =
    typeof row["tv_enabled"] === "boolean"
      ? row["tv_enabled"]
      : rawTypes.length === 0 || rawTypes.includes("tv");

  const supportedContentTypes: VidSrcContentType[] = [];
  if (movieEnabled) supportedContentTypes.push("movie");
  if (tvEnabled) supportedContentTypes.push("tv");

  const now = new Date().toISOString();
  const rawBaseUrl = typeof row["base_url"] === "string" ? row["base_url"] : null;
  const updatedBy = typeof row["updated_by"] === "string" ? row["updated_by"] : null;
  // Auto-upgrade untouched legacy seed row from vidsrc.to to vidsrc.sh while preserving explicit admin choices
  const effectiveRawBase =
    !updatedBy && rawBaseUrl && isLegacyVidSrcToOrigin(rawBaseUrl)
      ? VIDSRC_DEFAULT_BASE_URL
      : rawBaseUrl;
  const baseUrl = resolveSafeVidSrcBaseUrl(effectiveRawBase);
  // Untouched legacy seed rows stored `downloads_enabled: false` before VidSrc downloads were enabled
  const downloadsEnabled = !updatedBy ? true : row["downloads_enabled"] !== false;
  const urlFormat = normalizeVidSrcUrlFormat(row["url_format"] ?? row["default_mode"]);

  return {
    providerName: "vidsrc",
    enabled: row["enabled"] === true,
    supportedContentTypes,
    movieEnabled,
    tvEnabled,
    downloadsEnabled,
    urlFormat,
    baseUrl,
    isCustomDomain: isCustomVidSrcDomain(baseUrl),
    createdAt: typeof row["created_at"] === "string" ? row["created_at"] : now,
    updatedAt: typeof row["updated_at"] === "string" ? row["updated_at"] : now,
    updatedBy,
  };
}

function isMissingRelationOrColumnError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = String((err as { code?: unknown }).code ?? "");
  const msg = String((err as { message?: unknown }).message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

export function clearVidSrcCaches(): void {
  cachedConfig = null;
  fallbackInMemoryConfig = null;
  embedUrlCache.clear();
}

export function toPublicVidSrcConfig(cfg: VidSrcProviderConfig): VidSrcPublicConfig {
  return {
    provider: "vidsrc",
    enabled: cfg.enabled,
    supportedContentTypes: cfg.supportedContentTypes,
    movieEnabled: cfg.movieEnabled,
    tvEnabled: cfg.tvEnabled,
    downloadsEnabled: cfg.downloadsEnabled,
    urlFormat: cfg.urlFormat,
    allowedOrigin: cfg.baseUrl,
    isCustomDomain: cfg.isCustomDomain,
    supportsImdbId: true,
    supportsTmdbId: true,
    supportsCustomSubtitles: true,
    supportsPlayerEvents: !isLegacyVidSrcToOrigin(cfg.baseUrl),
  };
}

/**
 * Loads the persisted VidSrc provider settings from Supabase `playback_provider_settings`.
 * Cached briefly (15s) to prevent unnecessary DB queries during playback.
 */
export async function getVidSrcConfig(options?: {
  bypassCache?: boolean;
}): Promise<VidSrcProviderConfig> {
  const now = Date.now();
  if (!options?.bypassCache && cachedConfig && cachedConfig.expiresAt > now) {
    return cachedConfig.value;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const dbResult = await Promise.race([
      supabaseAdmin
        .from("playback_provider_settings")
        .select("*")
        .eq("provider_name", VIDSRC_PROVIDER_NAME)
        .maybeSingle(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 2_500);
      }),
    ]);

    if (!dbResult) {
      const fallback = fallbackInMemoryConfig ?? defaultVidSrcConfig();
      cachedConfig = { value: fallback, expiresAt: now + 15_000 };
      return fallback;
    }

    const { data, error } = dbResult;

    if (error) {
      if (isMissingRelationOrColumnError(error)) {
        await ensureRiveStreamSchema();
      }
      const fallback = fallbackInMemoryConfig ?? defaultVidSrcConfig();
      cachedConfig = { value: fallback, expiresAt: now + 10_000 };
      return fallback;
    }

    if (data) {
      const cfg = rowToConfig(data as unknown as Record<string, unknown>);
      fallbackInMemoryConfig = cfg;
      cachedConfig = { value: cfg, expiresAt: now + CONFIG_CACHE_TTL_MS };
      return cfg;
    }

    const seed = defaultVidSrcConfig();
    await supabaseAdmin.from("playback_provider_settings").upsert(
      {
        provider_name: VIDSRC_PROVIDER_NAME,
        enabled: seed.enabled,
        default_mode: urlFormatToDbDefaultMode(seed.urlFormat),
        supported_content_types: seed.supportedContentTypes,
        movie_enabled: seed.movieEnabled,
        tv_enabled: seed.tvEnabled,
        downloads_enabled: seed.downloadsEnabled,
        base_url: seed.baseUrl,
        updated_at: seed.updatedAt,
      },
      { onConflict: "provider_name" },
    );
    fallbackInMemoryConfig = seed;
    cachedConfig = { value: seed, expiresAt: now + CONFIG_CACHE_TTL_MS };
    return seed;
  } catch {
    const fallback = fallbackInMemoryConfig ?? defaultVidSrcConfig();
    cachedConfig = { value: fallback, expiresAt: now + 10_000 };
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function updateVidSrcConfig(input: {
  enabled?: boolean | undefined;
  movieEnabled?: boolean | undefined;
  tvEnabled?: boolean | undefined;
  downloadsEnabled?: boolean | undefined;
  urlFormat?: VidSrcUrlFormat | undefined;
  baseUrl?: string | null | undefined;
  updatedBy: string;
}): Promise<VidSrcProviderConfig> {
  const current = await getVidSrcConfig({ bypassCache: true });
  const nowIso = new Date().toISOString();

  const nextEnabled = typeof input.enabled === "boolean" ? input.enabled : current.enabled;
  const nextMovieEnabled =
    typeof input.movieEnabled === "boolean" ? input.movieEnabled : current.movieEnabled;
  const nextTvEnabled =
    typeof input.tvEnabled === "boolean" ? input.tvEnabled : current.tvEnabled;
  const nextDownloadsEnabled =
    typeof input.downloadsEnabled === "boolean"
      ? input.downloadsEnabled
      : current.downloadsEnabled;
  const nextUrlFormat: VidSrcUrlFormat =
    input.urlFormat === "path" || input.urlFormat === "query"
      ? input.urlFormat
      : current.urlFormat;

  let nextBaseUrl = current.baseUrl;
  if (input.baseUrl !== undefined) {
    if (input.baseUrl === null || input.baseUrl.trim() === "") {
      nextBaseUrl = VIDSRC_DEFAULT_BASE_URL;
    } else {
      const validated = validateVidSrcDomainOrigin(input.baseUrl);
      if (!validated) {
        throw new Error(
          "Custom domain must be a valid public HTTPS domain (e.g. https://vidsrc.sh or https://player.yoursite.com).",
        );
      }
      nextBaseUrl = validated;
    }
  }

  const supportedContentTypes: VidSrcContentType[] = [];
  if (nextMovieEnabled) supportedContentTypes.push("movie");
  if (nextTvEnabled) supportedContentTypes.push("tv");

  const nextConfig: VidSrcProviderConfig = {
    providerName: "vidsrc",
    enabled: nextEnabled,
    supportedContentTypes,
    movieEnabled: nextMovieEnabled,
    tvEnabled: nextTvEnabled,
    downloadsEnabled: nextDownloadsEnabled,
    urlFormat: nextUrlFormat,
    baseUrl: nextBaseUrl,
    isCustomDomain: isCustomVidSrcDomain(nextBaseUrl),
    createdAt: current.createdAt,
    updatedAt: nowIso,
    updatedBy: input.updatedBy,
  };

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const payload = {
      provider_name: VIDSRC_PROVIDER_NAME,
      enabled: nextConfig.enabled,
      default_mode: urlFormatToDbDefaultMode(nextConfig.urlFormat),
      supported_content_types: nextConfig.supportedContentTypes,
      movie_enabled: nextConfig.movieEnabled,
      tv_enabled: nextConfig.tvEnabled,
      downloads_enabled: nextConfig.downloadsEnabled,
      base_url: nextConfig.baseUrl,
      updated_by: input.updatedBy,
      updated_at: nowIso,
    };

    const { error } = await supabaseAdmin
      .from("playback_provider_settings")
      .upsert(payload, { onConflict: "provider_name" });

    if (error && isMissingRelationOrColumnError(error)) {
      const created = await ensureRiveStreamSchema();
      if (created) {
        await supabaseAdmin
          .from("playback_provider_settings")
          .upsert(payload, { onConflict: "provider_name" });
      }
    }
  } catch {
    // Keep in-memory fallback updated
  }

  fallbackInMemoryConfig = nextConfig;
  cachedConfig = { value: nextConfig, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS };
  embedUrlCache.clear();
  return nextConfig;
}

async function resolveCatalogVidSrcContext(params: {
  type: VidSrcContentType;
  movieId?: string | undefined;
  seriesId?: string | undefined;
  episodeId?: string | undefined;
  legacyOrigin?: boolean;
}): Promise<{
  tmdbId: number | null;
  season?: number;
  episode?: number;
  subtitleUrl?: string | null;
  subtitleLabel?: string | null;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const allowedExts = params.legacyOrigin ? [".vtt"] : [".vtt", ".srt"];

  if (params.type === "movie" && params.movieId && UUID_RE.test(params.movieId)) {
    const [{ data: movieData, error }, { data: sourceData }] = await Promise.all([
      supabaseAdmin.from("movies").select("id, tmdb_id").eq("id", params.movieId).maybeSingle(),
      supabaseAdmin
        .from("media_sources")
        .select("subtitle_url, subtitle_label")
        .eq("movie_id", params.movieId)
        .not("subtitle_url", "is", null)
        .limit(1)
        .maybeSingle(),
    ]);
    const tmdbId =
      !error && movieData
        ? parsePositiveInt((movieData as { tmdb_id?: unknown }).tmdb_id, {
            min: 1,
            max: 999_999_999,
          })
        : null;
    const rawSub = (sourceData as { subtitle_url?: unknown } | null)?.subtitle_url;
    const safeSub = validateVidSrcSubtitleUrl(rawSub, { allowedExtensions: allowedExts });
    const safeLabel = sanitizeVidSrcSubtitleLabel(
      (sourceData as { subtitle_label?: unknown } | null)?.subtitle_label,
    );
    return { tmdbId, subtitleUrl: safeSub, subtitleLabel: safeLabel };
  }

  if (params.type === "tv" && params.episodeId && UUID_RE.test(params.episodeId)) {
    const [{ data: epData, error: epErr }, { data: sourceData }] = await Promise.all([
      supabaseAdmin
        .from("episodes")
        .select("id, series_id, season_number, episode_number")
        .eq("id", params.episodeId)
        .maybeSingle(),
      supabaseAdmin
        .from("media_sources")
        .select("subtitle_url, subtitle_label")
        .eq("episode_id", params.episodeId)
        .not("subtitle_url", "is", null)
        .limit(1)
        .maybeSingle(),
    ]);
    if (!epErr && epData?.series_id) {
      const { data: seriesData } = await supabaseAdmin
        .from("series")
        .select("id, tmdb_id")
        .eq("id", epData.series_id)
        .maybeSingle();
      const seriesTmdbId = parsePositiveInt(
        (seriesData as { tmdb_id?: unknown } | null)?.tmdb_id,
        { min: 1, max: 999_999_999 },
      );
      const rawSub = (sourceData as { subtitle_url?: unknown } | null)?.subtitle_url;
      const safeSub = validateVidSrcSubtitleUrl(rawSub, { allowedExtensions: allowedExts });
      const safeLabel = sanitizeVidSrcSubtitleLabel(
        (sourceData as { subtitle_label?: unknown } | null)?.subtitle_label,
      );
      return {
        tmdbId: seriesTmdbId,
        season: epData.season_number,
        episode: epData.episode_number,
        subtitleUrl: safeSub,
        subtitleLabel: safeLabel,
      };
    }
    return { tmdbId: null };
  }

  if (params.type === "tv" && params.seriesId && UUID_RE.test(params.seriesId)) {
    const { data: seriesData, error: sErr } = await supabaseAdmin
      .from("series")
      .select("id, tmdb_id")
      .eq("id", params.seriesId)
      .maybeSingle();
    if (!sErr && seriesData) {
      return {
        tmdbId: parsePositiveInt((seriesData as { tmdb_id?: unknown }).tmdb_id, {
          min: 1,
          max: 999_999_999,
        }),
      };
    }
  }

  return { tmdbId: null };
}

/**
 * Full server-side VidSrc playback authorization & embed URL resolution.
 * Enforces:
 * 1. Provider enabled & content type (movie/tv) enabled (unless `allowAdminTest` is true for verified admins).
 * 2. Strict input validation (type, TMDB/IMDb ID, optional TV season/episode, playback & subtitle params).
 * 3. MovieStream subscription entitlement & free preview viewing limits.
 */
export async function authorizeVidSrcPlayback(params: {
  userId: string;
  type: unknown;
  id?: unknown;
  tmdbId?: unknown;
  imdbId?: unknown;
  season?: unknown;
  episode?: unknown;
  format?: VidSrcUrlFormat | undefined;
  autoplay?: unknown;
  autonext?: unknown;
  startAt?: unknown;
  dsLang?: unknown;
  subUrl?: unknown;
  subFile?: unknown;
  subLabel?: unknown;
  subLang?: unknown;
  subInfo?: unknown;
  movieId?: string | undefined;
  seriesId?: string | undefined;
  episodeId?: string | undefined;
  allowAdminTest?: boolean;
  requirePremium?: boolean;
}): Promise<VidSrcAuthorizedPlaybackResult> {
  const type = normalizeVidSrcType(params.type);
  if (!type) {
    return {
      success: false,
      provider: "vidsrc",
      code: "INVALID_TYPE",
      error: "Invalid content type. Expected 'movie' or 'tv'.",
      status: 400,
    };
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [config, verification, rawPreviewRemaining] = await Promise.all([
    getVidSrcConfig(),
    verifyActiveSubscription(supabaseAdmin, params.userId),
    getRemainingPreviewSeconds(supabaseAdmin, params.userId),
  ]);

  const isAdmin = verification.reason === "admin";
  const bypassProviderDisabled = Boolean(params.allowAdminTest && isAdmin);

  if (!config.enabled && !bypassProviderDisabled) {
    return {
      success: false,
      provider: "vidsrc",
      code: "PROVIDER_DISABLED",
      error: "This streaming server is currently paused.",
      status: 503,
    };
  }

  if (!bypassProviderDisabled) {
    if (type === "movie" && !config.movieEnabled) {
      return {
        success: false,
        provider: "vidsrc",
        code: "CONTENT_TYPE_DISABLED",
        error: "Movie playback on this server is currently paused.",
        status: 403,
      };
    }
    if (type === "tv" && !config.tvEnabled) {
      return {
        success: false,
        provider: "vidsrc",
        code: "CONTENT_TYPE_DISABLED",
        error: "TV show playback on this server is currently paused.",
        status: 403,
      };
    }
  }

  const isPremium = verification.hasUnlimitedAccess;
  if (!isPremium && verification.reason === "promo-expired") {
    return {
      success: false,
      provider: "vidsrc",
      code: "PROMO_EXPIRED",
      error: "Your promotional access has expired. Subscribe to continue watching on MovieStream.",
      status: 403,
      previewRemaining: 0,
    };
  }

  if (params.requirePremium && !isPremium) {
    return {
      success: false,
      provider: "vidsrc",
      code: "PREMIUM_REQUIRED",
      error: "An active MovieStream VIP premium subscription is required to stream movies.",
      status: 403,
      previewRemaining: 0,
    };
  }

  if (!isPremium && (rawPreviewRemaining ?? 0) <= 0) {
    return {
      success: false,
      provider: "vidsrc",
      code: "PREVIEW_USED",
      error: "Your free preview has ended. Subscribe to unlock unlimited playback.",
      status: 403,
      previewRemaining: 0,
    };
  }

  let resolvedId: unknown =
    params.id !== undefined && params.id !== null && params.id !== ""
      ? params.id
      : params.imdbId !== undefined && params.imdbId !== null && params.imdbId !== ""
        ? params.imdbId
        : params.tmdbId;
  let resolvedSeason = params.season;
  let resolvedEpisode = params.episode;
  let resolvedSubUrl = params.subUrl ?? params.subFile;
  let resolvedSubLabel = params.subLabel;

  const needsDbContext =
    resolvedId === undefined ||
    resolvedId === null ||
    resolvedId === "" ||
    (type === "tv" && (resolvedSeason === undefined || resolvedEpisode === undefined)) ||
    (!params.subInfo && !resolvedSubUrl && Boolean(params.movieId || params.episodeId));

  if (needsDbContext && (params.movieId || params.seriesId || params.episodeId)) {
    const dbCtx = await resolveCatalogVidSrcContext({
      type,
      movieId: params.movieId,
      seriesId: params.seriesId,
      episodeId: params.episodeId,
      legacyOrigin: isLegacyVidSrcToOrigin(config.baseUrl),
    });
    if ((resolvedId === undefined || resolvedId === null || resolvedId === "") && dbCtx.tmdbId) {
      resolvedId = dbCtx.tmdbId;
    }
    if (type === "tv") {
      if (resolvedSeason === undefined && dbCtx.season !== undefined) {
        resolvedSeason = dbCtx.season;
      }
      if (resolvedEpisode === undefined && dbCtx.episode !== undefined) {
        resolvedEpisode = dbCtx.episode;
      }
    }
    if (!params.subInfo && !resolvedSubUrl && dbCtx.subtitleUrl) {
      resolvedSubUrl = dbCtx.subtitleUrl;
      if (!resolvedSubLabel && dbCtx.subtitleLabel) {
        resolvedSubLabel = dbCtx.subtitleLabel;
      }
    }
  }

  const beforeSize = embedUrlCache.size;
  const built = buildVidSrcEmbedUrl(
    {
      type,
      id: resolvedId,
      season: resolvedSeason,
      episode: resolvedEpisode,
      format: params.format ?? config.urlFormat,
      autoplay: params.autoplay,
      autonext: params.autonext,
      startAt: params.startAt,
      dsLang: params.dsLang,
      subUrl: resolvedSubUrl,
      subLabel: resolvedSubLabel,
      subLang: params.subLang,
      subInfo: params.subInfo,
    },
    { baseUrl: config.baseUrl },
  );

  if (!built.success) {
    return built;
  }

  return {
    ...built,
    previewRemaining: isPremium ? null : rawPreviewRemaining,
    isPremium,
    cached: embedUrlCache.size === beforeSize,
  };
}

// ---------------------------------------------------------------------------
// VidSrc Latest Listing API Clients & DB Importer
// ---------------------------------------------------------------------------

function extractYearFromDate(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1888 && raw <= 2100) {
    return raw;
  }
  if (typeof raw === "string") {
    const m = /(19|20)\d{2}/.exec(raw);
    if (m) return Number(m[0]);
  }
  return null;
}

function stripTrailingYear(title: string): string {
  return title.replace(/\s+(?:19|20)\d{2}$/, "").trim() || title.trim();
}

function normalizeLatestFeedItems(
  rawPayload: unknown,
  kind: VidSrcFeedKind,
  baseUrl: string,
): { items: VidSrcLatestItem[]; totalPages: number | null } {
  let rawItems: unknown[] = [];
  let totalPages: number | null = null;

  if (Array.isArray(rawPayload)) {
    rawItems = rawPayload;
  } else if (rawPayload && typeof rawPayload === "object") {
    const obj = rawPayload as Record<string, unknown>;
    const result = obj["result"];
    if (Array.isArray(result)) {
      rawItems = result;
    } else if (result && typeof result === "object") {
      const rObj = result as Record<string, unknown>;
      if (Array.isArray(rObj["items"])) rawItems = rObj["items"];
      else if (Array.isArray(rObj["data"])) rawItems = rObj["data"];
      else if (Array.isArray(rObj["list"])) rawItems = rObj["list"];
      totalPages =
        parsePositiveInt(rObj["pages"] ?? rObj["total_pages"] ?? rObj["totalPages"], {
          min: 1,
          max: 100_000,
        }) ?? null;
    } else if (Array.isArray(obj["items"])) {
      rawItems = obj["items"];
    } else if (Array.isArray(obj["data"])) {
      rawItems = obj["data"];
    }
    if (totalPages === null) {
      totalPages =
        parsePositiveInt(obj["pages"] ?? obj["total_pages"] ?? obj["totalPages"], {
          min: 1,
          max: 100_000,
        }) ?? null;
    }
  }

  const items: VidSrcLatestItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;

    const rawImdb =
      typeof rec["imdb_id"] === "string"
        ? rec["imdb_id"].trim()
        : typeof rec["imdbId"] === "string"
          ? rec["imdbId"].trim()
          : typeof rec["id"] === "string" && IMDB_ID_RE.test(rec["id"].trim())
            ? rec["id"].trim()
            : null;
    const imdbId = rawImdb && IMDB_ID_RE.test(rawImdb) ? rawImdb.toLowerCase() : null;

    const tmdbId =
      parsePositiveInt(
        rec["tmdb_id"] ?? rec["tmdbId"] ?? rec["show_tmdb_id"] ?? rec["id"],
        { min: 1, max: 999_999_999 },
      ) ?? null;

    const season =
      kind === "episode"
        ? parsePositiveInt(rec["season"] ?? rec["season_number"] ?? rec["s"], {
            min: 1,
            max: 200,
          })
        : null;
    const episode =
      kind === "episode"
        ? parsePositiveInt(rec["episode"] ?? rec["episode_number"] ?? rec["e"], {
            min: 1,
            max: 5_000,
          })
        : null;

    const primaryId = tmdbId ? String(tmdbId) : imdbId;
    if (!primaryId) continue;

    const rawTitle = String(
      rec["title"] ?? rec["show_title"] ?? rec["name"] ?? `Title ${primaryId}`,
    )
      .trim()
      .slice(0, 200);
    const timeAdded =
      typeof rec["time_added"] === "string" && rec["time_added"].trim()
        ? rec["time_added"].trim()
        : null;
    const releaseDate =
      typeof rec["release_date"] === "string"
        ? rec["release_date"].trim()
        : typeof rec["first_air_date"] === "string"
          ? rec["first_air_date"].trim()
          : timeAdded;
    const releaseYear = extractYearFromDate(rec["year"] ?? rawTitle ?? releaseDate);
    const title = stripTrailingYear(rawTitle);
    const quality =
      typeof rec["quality"] === "string" && rec["quality"].trim()
        ? rec["quality"].trim().slice(0, 32)
        : null;

    const builtPrimary = buildVidSrcEmbedUrl(
      {
        type: kind === "movie" ? "movie" : "tv",
        id: imdbId ?? primaryId,
        ...(kind === "episode" && season ? { season } : {}),
        ...(kind === "episode" && season && episode ? { episode } : {}),
      },
      { baseUrl },
    );
    const builtTmdb = tmdbId
      ? buildVidSrcEmbedUrl(
          {
            type: kind === "movie" ? "movie" : "tv",
            id: tmdbId,
            ...(kind === "episode" && season ? { season } : {}),
            ...(kind === "episode" && season && episode ? { episode } : {}),
          },
          { baseUrl },
        )
      : null;

    items.push({
      id: primaryId,
      title,
      type: kind,
      imdbId,
      tmdbId,
      season,
      episode,
      releaseDate,
      releaseYear,
      quality,
      timeAdded,
      embedUrl: builtPrimary.success ? builtPrimary.embedUrl : null,
      embedUrlTmdb: builtTmdb?.success ? builtTmdb.embedUrl : null,
    });
  }

  return { items, totalPages };
}

/**
 * Fetches latest movies, TV shows, or episodes directly from VidSrc's JSON feeds.
 * Strictly constrained to the validated VidSrc origin with a 6s timeout.
 */
export async function fetchVidSrcLatestFeed(
  input: {
    kind: VidSrcFeedKind;
    type?: VidSrcFeedType | undefined;
    page?: number | undefined;
  },
  options?: {
    baseUrl?: string | null;
    fetchImpl?: typeof fetch;
  },
): Promise<VidSrcLatestFeedResult | VidSrcLatestFeedError> {
  const built = buildVidSrcLatestApiUrl(input, { baseUrl: options?.baseUrl });
  if (!built.ok) {
    return {
      success: false,
      provider: "vidsrc",
      code: "VALIDATION_ERROR",
      error: built.error,
      status: 400,
    };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetchImpl(built.url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "MovieStream/1.0",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        success: false,
        provider: "vidsrc",
        code: "UPSTREAM_ERROR",
        error: `VidSrc listing API responded with HTTP ${res.status}.`,
        status: 502,
        endpointUrl: built.url,
      };
    }

    const json = (await res.json()) as unknown;
    const safeBase = resolveSafeVidSrcBaseUrl(options?.baseUrl);
    const { items, totalPages } = normalizeLatestFeedItems(json, built.kind, safeBase);

    return {
      success: true,
      provider: "vidsrc",
      kind: built.kind,
      feedType: built.feedType,
      page: built.page,
      totalPages,
      endpointUrl: built.url,
      items,
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "VidSrc listing API timed out after 6 seconds."
        : "Unable to reach the VidSrc listing API.";
    return {
      success: false,
      provider: "vidsrc",
      code: "UPSTREAM_ERROR",
      error: message,
      status: 502,
      endpointUrl: built.url,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchVidSrcLatestMovies(
  input: { type?: VidSrcFeedType; page?: number } = {},
  options?: { baseUrl?: string | null; fetchImpl?: typeof fetch },
) {
  return fetchVidSrcLatestFeed(
    { kind: "movie", type: input.type ?? "new", page: input.page },
    options,
  );
}

export async function fetchVidSrcLatestTv(
  input: { type?: VidSrcFeedType; page?: number } = {},
  options?: { baseUrl?: string | null; fetchImpl?: typeof fetch },
) {
  return fetchVidSrcLatestFeed(
    { kind: "tv", type: input.type ?? "new", page: input.page },
    options,
  );
}

export async function fetchVidSrcLatestEpisodes(
  input: { page?: number } = {},
  options?: { baseUrl?: string | null; fetchImpl?: typeof fetch },
) {
  return fetchVidSrcLatestFeed({ kind: "episode", page: input.page }, options);
}

function slugifyCatalogTitle(title: string, tmdbId: number): string {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "title"}-tmdb-${tmdbId}`;
}

async function fetchCinemetaEnrichment(
  kind: "movie" | "tv",
  imdbId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  tmdbId: number | null;
  title: string | null;
  year: number | null;
  description: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number | null;
} | null> {
  if (!IMDB_ID_RE.test(imdbId)) return null;
  const cinemetaType = kind === "tv" ? "series" : "movie";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const res = await fetchImpl(
      `https://v3-cinemeta.strem.io/meta/${cinemetaType}/${imdbId}.json`,
      { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { meta?: Record<string, unknown> };
    const meta = json?.meta;
    if (!meta || typeof meta !== "object") return null;
    const tmdbId = parsePositiveInt(meta["moviedb_id"], { min: 1, max: 999_999_999 });
    const title = typeof meta["name"] === "string" && meta["name"].trim() ? meta["name"].trim() : null;
    const year = extractYearFromDate(meta["releaseInfo"] ?? meta["year"]);
    const description =
      typeof meta["description"] === "string" && meta["description"].trim()
        ? meta["description"].trim().slice(0, 800)
        : null;
    const posterUrl =
      typeof meta["poster"] === "string" && meta["poster"].startsWith("https://")
        ? meta["poster"]
        : `https://images.metahub.space/poster/medium/${imdbId}/img`;
    const backdropUrl =
      typeof meta["background"] === "string" && meta["background"].startsWith("https://")
        ? meta["background"]
        : `https://images.metahub.space/background/medium/${imdbId}/img`;
    const parsedRating = Number(meta["imdbRating"]);
    const rating =
      Number.isFinite(parsedRating) && parsedRating > 0 && parsedRating <= 10
        ? Number(parsedRating.toFixed(1))
        : null;
    return { tmdbId, title, year, description, posterUrl, backdropUrl, rating };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Imports a page from VidSrc's latest movies or TV shows feed directly into MovieStream's
 * Supabase `movies` / `series` tables (enriched via VidSrc `/info/...json` + Cinemeta for posters,
 * ratings, seasons count, and descriptions) so they are immediately playable.
 * NEVER uploads anything to Bunny Stream (`bunnyUploadsTriggered: 0`).
 */
export async function importVidSrcLatestToDb(input: {
  kind: "movie" | "tv";
  type?: VidSrcFeedType;
  page?: number;
  limit?: number;
}): Promise<VidSrcCatalogImportSummary> {
  const page = input.page ?? 1;
  const maxItems = Math.min(Math.max(input.limit ?? 25, 1), 50);

  await ensureRiveStreamSchema();
  const cfg = await getVidSrcConfig();
  const feed = await fetchVidSrcLatestFeed(
    { kind: input.kind, type: input.type ?? "new", page },
    { baseUrl: cfg.baseUrl },
  );

  const summary: VidSrcCatalogImportSummary = {
    kind: input.kind,
    feedType: feed.success ? feed.feedType : input.type ?? "latest",
    page,
    fetched: 0,
    moviesImported: 0,
    moviesUpdated: 0,
    seriesImported: 0,
    seriesUpdated: 0,
    skipped: 0,
    bunnyUploadsTriggered: 0,
    errors: [],
  };

  if (!feed.success) {
    summary.errors.push(feed.error);
    return summary;
  }

  const batch = feed.items.slice(0, maxItems);
  summary.fetched = batch.length;
  if (batch.length === 0) return summary;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const table = input.kind === "movie" ? "movies" : "series";
  const canQueryInfo = !isLegacyVidSrcToOrigin(cfg.baseUrl);

  for (const item of batch) {
    try {
      const [infoRes, meta] = await Promise.all([
        canQueryInfo
          ? fetchVidSrcContentInfo({ type: input.kind, id: item.id }, { baseUrl: cfg.baseUrl })
          : Promise.resolve(null),
        item.imdbId ? fetchCinemetaEnrichment(input.kind, item.imdbId) : Promise.resolve(null),
      ]);

      const info = infoRes && infoRes.success && infoRes.available ? infoRes : null;
      const tmdbId = item.tmdbId ?? info?.tmdbId ?? meta?.tmdbId ?? null;
      if (!tmdbId) {
        summary.skipped += 1;
        continue;
      }

      const title = (info?.title || meta?.title || item.title).trim();
      const releaseYear = info?.year ?? meta?.year ?? item.releaseYear ?? new Date().getUTCFullYear();
      const description =
        meta?.description ||
        `Stream ${title} (${releaseYear}) on MovieStream with VidSrc playback.`;
      const posterUrl = info?.poster ?? meta?.posterUrl ?? null;
      const backdropUrl = meta?.backdropUrl ?? posterUrl;
      const rating = info?.imdbRating ?? meta?.rating ?? null;
      const seasonsCount =
        input.kind === "tv" && info?.seasons && info.seasons.length > 0
          ? info.seasons.length
          : 1;

      const { data: existing } = await supabaseAdmin
        .from(table)
        .select("id, poster_url, backdrop_url, description")
        .eq("tmdb_id", tmdbId)
        .maybeSingle();

      if (existing?.id) {
        const patch: Record<string, unknown> = { published: true };
        if (!existing.poster_url && posterUrl) patch["poster_url"] = posterUrl;
        if (!existing.backdrop_url && backdropUrl) patch["backdrop_url"] = backdropUrl;
        if ((!existing.description || existing.description.length < 15) && description) {
          patch["description"] = description;
        }
        await supabaseAdmin.from(table).update(patch).eq("id", existing.id);
        if (input.kind === "movie") summary.moviesUpdated += 1;
        else summary.seriesUpdated += 1;
        continue;
      }

      const slug = slugifyCatalogTitle(title, tmdbId);
      const insertPayload: Record<string, unknown> = {
        title,
        slug,
        description,
        release_year: releaseYear,
        poster_url: posterUrl,
        backdrop_url: backdropUrl,
        age_rating: "PG-13",
        published: true,
        tmdb_id: tmdbId,
        ...(rating ? { rating } : {}),
        ...(input.kind === "movie" ? { duration_minutes: 105 } : { seasons_count: seasonsCount }),
      };

      const { error: insertErr } = await supabaseAdmin
        .from(table)
        .upsert(insertPayload as never, { onConflict: "slug" });

      if (insertErr) {
        summary.errors.push(`${title}: ${insertErr.message}`);
      } else if (input.kind === "movie") {
        summary.moviesImported += 1;
      } else {
        summary.seriesImported += 1;
      }
    } catch (err) {
      summary.errors.push(
        `${item.title}: ${err instanceof Error ? err.message : "Failed to import"}`,
      );
    }
  }

  return summary;
}

export type VidSrcCatalogTab = "all" | "movie" | "tv" | "episode";

export type VidSrcCatalogItem = {
  id: string;
  mediaType: VidSrcContentType;
  itemKind: VidSrcFeedKind;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  releaseYear: number | null;
  overview: string;
  genres: string[];
  rating: number | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  quality: string | null;
  season: number | null;
  episode: number | null;
  seasonsCount: number | null;
  timeAdded: string | null;
  source: "catalog" | "vidsrc-live";
};

export type VidSrcCatalogResponse = {
  config: VidSrcPublicConfig;
  page: number;
  hasMorePages: boolean;
  items: VidSrcCatalogItem[];
  liveFeedAvailable: boolean;
  category: "trending" | "popular" | "top_rated" | "new_releases";
  genre: string;
  catalogProvider: "tmdb-v3" | "cinemeta-tmdb" | "vidsrc-live";
};

const VIDSRC_FEED_CACHE_TTL_MS = 120_000;
const VIDSRC_INFO_CACHE_TTL_MS = 600_000;
const vidSrcFeedCache = new Map<
  string,
  { expiresAt: number; result: VidSrcLatestFeedResult }
>();
const vidSrcInfoCache = new Map<
  string,
  {
    expiresAt: number;
    poster: string | null;
    rating: number | null;
    year: number | null;
    title: string | null;
    quality: string | null;
    seasonsCount: number | null;
  }
>();

function pruneMapIfLarge<K, V>(map: Map<K, V>, maxSize: number) {
  if (map.size <= maxSize) return;
  const excess = map.size - maxSize;
  let removed = 0;
  for (const key of map.keys()) {
    map.delete(key);
    removed += 1;
    if (removed >= excess) break;
  }
}

async function getCachedVidSrcFeed(
  kind: VidSrcFeedKind,
  page: number,
  baseUrl: string,
): Promise<VidSrcLatestFeedResult | null> {
  const key = `${baseUrl}|${kind}|${page}`;
  const now = Date.now();
  const cached = vidSrcFeedCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }
  const res = await fetchVidSrcLatestFeed({ kind, type: "new", page }, { baseUrl });
  if (!res.success) return null;
  pruneMapIfLarge(vidSrcFeedCache, 60);
  vidSrcFeedCache.set(key, { expiresAt: now + VIDSRC_FEED_CACHE_TTL_MS, result: res });
  return res;
}

async function getCachedVidSrcItemMeta(
  mediaType: VidSrcContentType,
  lookupId: string,
  baseUrl: string,
): Promise<{
  poster: string | null;
  rating: number | null;
  year: number | null;
  title: string | null;
  quality: string | null;
  seasonsCount: number | null;
} | null> {
  const key = `${baseUrl}|${mediaType}|${lookupId.toLowerCase()}`;
  const now = Date.now();
  const cached = vidSrcInfoCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached;
  }
  const info = await fetchVidSrcContentInfo({ type: mediaType, id: lookupId }, { baseUrl });
  if (!info.success || !info.available) {
    return null;
  }
  const entry = {
    expiresAt: now + VIDSRC_INFO_CACHE_TTL_MS,
    poster: info.poster,
    rating: info.imdbRating,
    year: info.year,
    title: info.title || null,
    quality: info.quality,
    seasonsCount: info.seasons && info.seasons.length > 0 ? info.seasons.length : null,
  };
  pruneMapIfLarge(vidSrcInfoCache, 400);
  vidSrcInfoCache.set(key, entry);
  return entry;
}

function withSoftTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function interleaveLists<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}

/**
 * Builds the dynamic browse catalog for MovieStream's dedicated VidSrc tab.
 * Supports dynamic TMDB media categories (`trending`, `popular`, `top_rated`, `new_releases`),
 * Movie & TV genre filters, full-text + direct IMDb/TMDB search, and live VidSrc latest episodes.
 */
export async function getVidSrcCatalog(params?: {
  tab?: VidSrcCatalogTab;
  category?: "trending" | "popular" | "top_rated" | "new_releases";
  genre?: string;
  query?: string;
  page?: number;
}): Promise<VidSrcCatalogResponse> {
  const tab: VidSrcCatalogTab = params?.tab ?? "all";
  const category = params?.category ?? "trending";
  const cleanGenre = (params?.genre ?? "").trim();
  const cleanQuery = (params?.query ?? "").trim();
  const page = parsePositiveInt(params?.page ?? 1, { min: 1, max: 5_000 }) ?? 1;

  const cfg = await getVidSrcConfig();
  const publicConfig = toPublicVidSrcConfig(cfg);

  if (!publicConfig.enabled) {
    return {
      config: publicConfig,
      page,
      hasMorePages: false,
      items: [],
      liveFeedAvailable: false,
      category,
      genre: cleanGenre,
      catalogProvider: "vidsrc-live",
    };
  }

  const merged = new Map<string, VidSrcCatalogItem>();
  const putItem = (item: VidSrcCatalogItem) => {
    const idKey = item.tmdbId ? `tmdb:${item.tmdbId}` : `imdb:${item.imdbId ?? item.id}`;
    const epPart =
      item.itemKind === "episode" && item.season && item.episode
        ? `:s${item.season}e${item.episode}`
        : "";
    const key = `${item.itemKind}:${idKey}${epPart}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, item);
      return;
    }
    merged.set(key, {
      ...existing,
      imdbId: existing.imdbId ?? item.imdbId,
      tmdbId: existing.tmdbId ?? item.tmdbId,
      posterUrl: existing.posterUrl ?? item.posterUrl,
      backdropUrl: existing.backdropUrl ?? item.backdropUrl,
      rating: existing.rating ?? item.rating,
      quality: existing.quality ?? item.quality,
      overview: existing.overview || item.overview,
      genres: existing.genres.length > 0 ? existing.genres : item.genres,
      timeAdded: existing.timeAdded ?? item.timeAdded,
    });
  };

  let liveFeedAvailable = false;
  let hasMorePages = false;
  let catalogProvider: "tmdb-v3" | "cinemeta-tmdb" | "vidsrc-live" = "cinemeta-tmdb";

  // Dedicated Latest Episodes tab uses VidSrc's live episode feed directly
  if (tab === "episode") {
    catalogProvider = "vidsrc-live";
    if (publicConfig.tvEnabled) {
      const epFeed = await getCachedVidSrcFeed("episode", page, cfg.baseUrl);
      if (epFeed) {
        liveFeedAvailable = true;
        if (epFeed.items.length >= 20 || (epFeed.totalPages !== null && page < epFeed.totalPages)) {
          hasMorePages = true;
        }
        for (const raw of epFeed.items) {
          const epSuffix =
            raw.season && raw.episode ? `-s${raw.season}e${raw.episode}` : "";
          putItem({
            id: `vidsrc-episode-${raw.tmdbId ?? raw.imdbId ?? raw.id}${epSuffix}`,
            mediaType: "tv",
            itemKind: "episode",
            tmdbId: raw.tmdbId,
            imdbId: raw.imdbId,
            title: raw.title,
            releaseYear: raw.releaseYear,
            overview: "",
            genres: [],
            rating: null,
            posterUrl: null,
            backdropUrl: null,
            quality: raw.quality,
            season: raw.season,
            episode: raw.episode,
            seasonsCount: null,
            timeAdded: raw.timeAdded,
            source: "vidsrc-live",
          });
        }
      }
    }
  } else {
    // Dynamic TMDB categories (Trending, Popular, Top Rated, New Releases) + Genre filters
    const { fetchTmdbCategoryCatalog } = await import("./tmdb-catalog.server");
    const wantMovies = (tab === "all" || tab === "movie") && publicConfig.movieEnabled;
    const wantTv = (tab === "all" || tab === "tv") && publicConfig.tvEnabled;
    const parsedDirectId = cleanQuery ? parseVidSrcMediaId(cleanQuery) : null;

    // Only run full-text TMDB search when query isn't a raw IMDb/TMDB ID
    const textSearchQuery = parsedDirectId ? "" : cleanQuery;

    const [movieRes, tvRes, vidsrcMovieLatest, vidsrcTvLatest] = await Promise.all([
      wantMovies && !parsedDirectId
        ? withSoftTimeout(
            fetchTmdbCategoryCatalog({
              mediaType: "movie",
              category,
              genre: cleanGenre,
              query: textSearchQuery,
              page,
            }),
            6_000,
            null,
          )
        : Promise.resolve(null),
      wantTv && !parsedDirectId
        ? withSoftTimeout(
            fetchTmdbCategoryCatalog({
              mediaType: "tv",
              category,
              genre: cleanGenre,
              query: textSearchQuery,
              page,
            }),
            6_000,
            null,
          )
        : Promise.resolve(null),
      // Blend live VidSrc latest releases on New Releases when no genre/query filter is active
      wantMovies && category === "new_releases" && !cleanGenre && !cleanQuery
        ? withSoftTimeout(getCachedVidSrcFeed("movie", page, cfg.baseUrl), 3_500, null)
        : Promise.resolve(null),
      wantTv && category === "new_releases" && !cleanGenre && !cleanQuery
        ? withSoftTimeout(getCachedVidSrcFeed("tv", page, cfg.baseUrl), 3_500, null)
        : Promise.resolve(null),
    ]);

    if (movieRes?.provider === "tmdb-v3" || tvRes?.provider === "tmdb-v3") {
      catalogProvider = "tmdb-v3";
    }

    const movieItems = movieRes?.items ?? [];
    const tvItems = tvRes?.items ?? [];

    if (movieItems.length > 0 || tvItems.length > 0) {
      liveFeedAvailable = true;
    }
    if (movieRes?.hasMorePages || tvRes?.hasMorePages) {
      hasMorePages = true;
    }

    const combinedPrimary =
      tab === "all" ? interleaveLists(movieItems, tvItems) : [...movieItems, ...tvItems];
    for (const item of combinedPrimary) {
      putItem(item);
    }

    // Append VidSrc latest feed entries for New Releases
    for (const feed of [vidsrcMovieLatest, vidsrcTvLatest]) {
      if (!feed) continue;
      liveFeedAvailable = true;
      if (feed.items.length >= 20) hasMorePages = true;
      for (const raw of feed.items) {
        const mediaType: VidSrcContentType = raw.type === "movie" ? "movie" : "tv";
        putItem({
          id: `vidsrc-${raw.type}-${raw.tmdbId ?? raw.imdbId ?? raw.id}`,
          mediaType,
          itemKind: mediaType,
          tmdbId: raw.tmdbId,
          imdbId: raw.imdbId,
          title: raw.title,
          releaseYear: raw.releaseYear,
          overview: "",
          genres: [],
          rating: null,
          posterUrl: null,
          backdropUrl: null,
          quality: raw.quality,
          season: raw.season,
          episode: raw.episode,
          seasonsCount: null,
          timeAdded: raw.timeAdded,
          source: "vidsrc-live",
        });
      }
    }

    // If user searched directly by IMDb ID (tt...) or numeric TMDB ID, probe VidSrc Content Info API
    if (parsedDirectId) {
      const typesToProbe: VidSrcContentType[] =
        tab === "movie" ? ["movie"] : tab === "tv" ? ["tv"] : ["movie", "tv"];
      const probed = await withSoftTimeout(
        Promise.all(
          typesToProbe
            .filter((t) => (t === "movie" ? publicConfig.movieEnabled : publicConfig.tvEnabled))
            .map((t) =>
              fetchVidSrcContentInfo({ type: t, id: parsedDirectId.id }, { baseUrl: cfg.baseUrl }),
            ),
        ),
        3_500,
        [] as VidSrcContentInfoResult[],
      );
      for (const info of probed) {
        if (info.success && info.available) {
          const mediaType: VidSrcContentType = info.type === "movie" ? "movie" : "tv";
          putItem({
            id: `vidsrc-lookup-${mediaType}-${info.tmdbId ?? info.imdbId ?? parsedDirectId.id}`,
            mediaType,
            itemKind: mediaType,
            tmdbId: info.tmdbId ?? parsedDirectId.tmdbId,
            imdbId: info.imdbId ?? parsedDirectId.imdbId,
            title: info.title,
            releaseYear: info.year,
            overview: "",
            genres: [],
            rating: info.imdbRating,
            posterUrl: info.poster,
            backdropUrl: null,
            quality: info.quality,
            season: null,
            episode: null,
            seasonsCount: info.seasons && info.seasons.length > 0 ? info.seasons.length : null,
            timeAdded: info.timeAdded,
            source: "vidsrc-live",
          });
        }
      }
    }
  }

  let items = Array.from(merged.values());

  // Apply search filter for episodes tab when a query is present
  if (tab === "episode" && cleanQuery) {
    const qLower = cleanQuery.toLowerCase();
    items = items.filter((item) => {
      if (item.title.toLowerCase().includes(qLower)) return true;
      if (item.imdbId && item.imdbId.toLowerCase() === qLower) return true;
      if (item.tmdbId && String(item.tmdbId) === cleanQuery) return true;
      return false;
    });
  }

  // Enrich up to 16 visible live-feed cards lacking posters (e.g. Latest Episodes)
  const toEnrich = items
    .filter((item) => !item.posterUrl && (item.imdbId || item.tmdbId))
    .slice(0, 16);

  if (toEnrich.length > 0) {
    await withSoftTimeout(
      Promise.all(
        toEnrich.map(async (item) => {
          const lookupId = item.imdbId ?? (item.tmdbId ? String(item.tmdbId) : null);
          if (!lookupId) return;
          const meta = await getCachedVidSrcItemMeta(item.mediaType, lookupId, cfg.baseUrl);
          if (!meta) return;
          if (meta.poster) item.posterUrl = meta.poster;
          if (meta.rating !== null) item.rating = meta.rating;
          if (meta.year && !item.releaseYear) item.releaseYear = meta.year;
          if (meta.title && item.title.includes("(TV Series")) item.title = meta.title;
          if (meta.quality && !item.quality) item.quality = meta.quality;
          if (meta.seasonsCount && !item.seasonsCount) item.seasonsCount = meta.seasonsCount;
        }),
      ),
      2_500,
      [],
    );
  }

  return {
    config: publicConfig,
    page,
    hasMorePages,
    items,
    liveFeedAvailable,
    category,
    genre: cleanGenre,
    catalogProvider,
  };
}


