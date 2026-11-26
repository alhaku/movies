// Server-only Munowatch API client, parsers, SSRF guards, and playback ticket signer.
// Never import this file into browser bundles.
import crypto from "node:crypto";
import { getServerEnv } from "./env.server";

const DEFAULT_MUNOWATCH_BASE_URL = "https://mumowatch.ai.studio";

export type MunowatchMediaType = "MOVIE" | "SERIES" | string;

export type MunowatchDashboardItem = {
  id: string | number;
  title: string;
  image?: string;
  vj?: string;
  quality?: string;
  duration?: string;
  media_type?: MunowatchMediaType;
  type?: MunowatchMediaType;
  is_series?: boolean;
  series_code?: string | number | null;
  section?: string;
  category_name?: string;
  description?: string;
  size?: string;
  timestamp?: string;
  playingurl?: string | null;
  streamurl?: string | null;
  release_year?: number;
  rating?: number;
};

export type MunowatchDashboardSection = {
  id?: string | number;
  name?: string;
  title?: string;
  category?: string;
  slug?: string;
  count?: number;
  items?: MunowatchDashboardItem[];
  movies?: MunowatchDashboardItem[];
};

export type MunowatchDashboardResponse = {
  sections?: MunowatchDashboardSection[];
  unique_movies?: number;
  movies?: MunowatchDashboardItem[];
  total?: number;
  timestamp?: string;
  stats?: Record<string, unknown>;
};

export type MunowatchMovieDetail = {
  id: string | number;
  paid?: unknown;
  subscriber?: unknown;
  title: string;
  series_title?: string | null;
  size?: string;
  timestamp?: string;
  series_code?: string | number | null;
  state?: unknown;
  ldur?: string | number | null;
  type?: MunowatchMediaType;
  category_id?: string | number | null;
  category_name?: string | null;
  playingurl?: string | null;
  description?: string | null;
  vj?: string | null;
  image?: string | null;
  duration?: string | number | null;
  streamurl?: string | null;
  media_type?: MunowatchMediaType;
  is_series?: boolean;
  season?: number | string;
  episode?: number | string;
  quality?: string | null;
  section?: string | null;
};

export type MunowatchSeriesEpisode = {
  id: string | number;
  title?: string;
  season?: number | string;
  season_number?: number | string;
  episode?: number | string;
  episode_number?: number | string;
  series_code?: string | number | null;
  image?: string | null;
  vj?: string | null;
  duration?: string | number | null;
  size?: string | null;
  playingurl?: string | null;
  streamurl?: string | null;
  description?: string | null;
  timestamp?: string | null;
};

export type MunowatchSeriesSeason = {
  season?: number | string;
  season_number?: number | string;
  title?: string;
  series_code?: string | number | null;
  image?: string | null;
  vj?: string | null;
  count?: number;
  episodes?: MunowatchSeriesEpisode[];
};

export type MunowatchSeriesDetail = {
  title: string;
  slug?: string;
  series_code?: string | number | null;
  series_codes?: Array<string | number>;
  season_count?: number;
  episode_count?: number;
  count?: number;
  image?: string | null;
  vj?: string | null;
  description?: string | null;
  seasons?: MunowatchSeriesSeason[];
  episodes?: MunowatchSeriesEpisode[];
  seed_id?: string | number | null;
  base_name?: string | null;
};

export type MunowatchSearchResponse = {
  query?: string;
  type_filter?: string;
  total?: number;
  movies?: MunowatchDashboardItem[];
  series?: MunowatchSeriesDetail[];
  items?: MunowatchDashboardItem[];
};

export type MunowatchChannel = {
  id: string;
  name: string;
  category?: string;
  bitrate?: string;
  resolution?: string;
  currentShow?: string;
  vj?: string;
  viewers?: string;
  thumbnail?: string;
  playingurl?: string;
};

export type JsonSerializable =
  string | number | boolean | null | { [key: string]: JsonSerializable } | JsonSerializable[];

export type MunowatchDiagnostics = {
  baseUrl: string;
  reachable: boolean;
  presets: JsonSerializable;
  audit: JsonSerializable;
  workerCode: JsonSerializable;
  checkedAt: string;
  recentErrors: Array<{ timestamp: string; endpoint: string; status: number; message: string }>;
};

export type MunowatchPlayRef =
  | { kind: "movie"; id: string }
  | { kind: "episode"; id: string }
  | { kind: "channel"; id: string }
  | { kind: "series"; code: string };

export class MunowatchApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly endpoint: string,
  ) {
    super(message);
    this.name = "MunowatchApiError";
  }
}

const recentErrors: Array<{
  timestamp: string;
  endpoint: string;
  status: number;
  message: string;
}> = [];

const DEAD_MOVIE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours for upstream dead/deleted movie IDs
const TRANSIENT_MOVIE_TTL_MS = 10 * 60 * 1000; // 10 min cooldown for transient failures
const MAX_UNAVAILABLE_MOVIE_ENTRIES = 2_000;

const unavailableMovieIds = new Map<
  string,
  { expiresAt: number; status: number; reason: string }
>();

export function isMunowatchDeadItemResponse(status: number, bodyText?: string | null): boolean {
  if (status === 404 || status === 410) return true;
  if (status === 500 && bodyText && /download failed:\s*(?:404|410|500)/i.test(bodyText)) {
    return true;
  }
  return false;
}

export function markMunowatchMovieUnavailable(
  munowatchId: string,
  status: number,
  reason = "Upstream media unavailable",
  ttlMs = status === 404 || status === 410 || status === 500
    ? DEAD_MOVIE_TTL_MS
    : TRANSIENT_MOVIE_TTL_MS,
) {
  const cleanId = munowatchId.trim();
  if (!cleanId) return;
  if (unavailableMovieIds.size >= MAX_UNAVAILABLE_MOVIE_ENTRIES && !unavailableMovieIds.has(cleanId)) {
    const oldestKey = unavailableMovieIds.keys().next().value;
    if (oldestKey) unavailableMovieIds.delete(oldestKey);
  }
  unavailableMovieIds.set(cleanId, {
    expiresAt: Date.now() + Math.max(1_000, ttlMs),
    status,
    reason,
  });
}

export function isMunowatchMovieUnavailable(munowatchId: string): boolean {
  const cleanId = munowatchId.trim();
  if (!cleanId) return false;
  const entry = unavailableMovieIds.get(cleanId);
  if (!entry) return false;
  if (Date.now() >= entry.expiresAt) {
    unavailableMovieIds.delete(cleanId);
    return false;
  }
  return true;
}

export function clearMunowatchUnavailableCache() {
  unavailableMovieIds.clear();
}

export function clearMunowatchRecentErrors() {
  recentErrors.length = 0;
}

function recordMunowatchError(endpoint: string, status: number, message: string) {
  const now = Date.now();
  const duplicate = recentErrors.find(
    (entry) =>
      entry.endpoint === endpoint &&
      entry.status === status &&
      now - Date.parse(entry.timestamp) < 60_000,
  );
  if (duplicate) {
    duplicate.timestamp = new Date(now).toISOString();
    duplicate.message = message;
    return;
  }
  recentErrors.unshift({
    timestamp: new Date(now).toISOString(),
    endpoint,
    status,
    message,
  });
  if (recentErrors.length > 40) recentErrors.length = 40;
}

export function getMunowatchRecentErrors() {
  return [...recentErrors];
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^10\./.test(host)) return true;
  if (/^127\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true;
  if (/^(fe80|fc00|fd00):/i.test(host)) return true;
  return false;
}

export function isSafeMunowatchMediaUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (isDisallowedHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function munowatchBaseUrl(): string {
  const raw = getServerEnv("MUNOWATCH_API_BASE_URL")?.trim() || "";
  if (!raw) return DEFAULT_MUNOWATCH_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return DEFAULT_MUNOWATCH_BASE_URL;
    }
    if (isDisallowedHostname(parsed.hostname)) {
      return DEFAULT_MUNOWATCH_BASE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_MUNOWATCH_BASE_URL;
  }
}

export function getMunowatchSyncIntervalMinutes(): number {
  const raw = Number(getServerEnv("MUNOWATCH_SYNC_INTERVAL_MINUTES") ?? "15");
  if (!Number.isFinite(raw) || raw < 5) return 15;
  return Math.min(1440, Math.round(raw));
}

export function normalizeVjName(raw?: string | null): string {
  if (!raw) return "";
  let cleaned = raw.trim().replace(/\s+/g, " ");
  // Strip repeated leading "VJ " / "V.J." prefixes (because UI templates already display "VJ {vj_name}")
  while (/^v\.?\s*j\.?(?=$|[\s:.-])[\s:.-]*/i.test(cleaned)) {
    cleaned = cleaned.replace(/^v\.?\s*j\.?(?=$|[\s:.-])[\s:.-]*/i, "").trim();
  }
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  if (lower === "hd") return "HD";
  if (lower === "ice p") return "Ice P";
  if (lower === "little t") return "Little T";
  if (lower === "mr k") return "Mr K";
  return cleaned
    .split(" ")
    .filter(Boolean)
    .map((part) => {
      if (part.length <= 2 && /^[a-z]+$/i.test(part) && part.toLowerCase() === "hd") return "HD";
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(" ");
}

/**
 * Detects synthetic stub titles emitted by Munowatch `/dashboard` for unexpanded items
 * (e.g., `"Media #1990"`, `"Media #67581"`, `"Untitled"`).
 */
export function isMunowatchPlaceholderTitle(title?: string | null): boolean {
  const clean = title?.trim() ?? "";
  if (!clean) return true;
  if (/^media\s*#\d+$/i.test(clean)) return true;
  if (/^untitled(?:\s+(?:movie|series|media|title))?$/i.test(clean)) return true;
  return false;
}

/**
 * Detects synthetic stub descriptions emitted by Munowatch `/dashboard` for unexpanded items.
 */
export function isMunowatchPlaceholderDescription(description?: string | null): boolean {
  const clean = description?.trim() ?? "";
  if (!clean) return true;
  return /available for instant high-speed streaming via munowatch proxy/i.test(clean);
}

/**
 * Detects the generic `"VJ Luganda"` / `"Luganda"` stub VJ emitted on unexpanded dashboard rows.
 */
export function isMunowatchPlaceholderVj(vj?: string | null): boolean {
  const clean = normalizeVjName(vj);
  if (!clean) return true;
  return clean.toLowerCase() === "luganda";
}

/**
 * Extracts a numeric Munowatch ID from `munowatch_id`, a stub title (`"Media #1990"`),
 * or a Munowatch slug (`"media-1990-mw-1990"`).
 */
export function extractMunowatchIdFromPlaceholder(row: {
  munowatch_id?: string | null;
  title?: string | null;
  slug?: string | null;
}): string | null {
  const explicit = row.munowatch_id?.trim();
  if (explicit) return explicit;
  const titleMatch = /^media\s*#(\d+)$/i.exec(row.title?.trim() ?? "");
  if (titleMatch?.[1]) return titleMatch[1];
  const slugMatch = /-mw-(\d+)$/i.exec(row.slug?.trim() ?? "");
  if (slugMatch?.[1]) return slugMatch[1];
  return null;
}

/**
 * Returns a verified safe HTTPS playback URL from a Munowatch movie detail or fallback field,
 * or `null` if no direct playable URL is present.
 */
export function extractDirectMunowatchPlayUrl(
  detail?: Pick<MunowatchMovieDetail, "playingurl" | "streamurl"> | null,
  fallbackPlayingUrl?: string | null,
): string | null {
  const candidates = [detail?.playingurl, detail?.streamurl, fallbackPlayingUrl];
  for (const raw of candidates) {
    const trimmed = raw?.trim() ?? "";
    if (trimmed && isSafeMunowatchMediaUrl(trimmed)) return trimmed;
  }
  return null;
}

/**
 * Upstream Munowatch renders `XXh YYm` where series episodes often encode MM:SS as hours/minutes
 * (e.g., `"47h 10m"` = 47m 10s, `"53h 20m"` = 53m 20s), while movies encode `"01h 24m"` = 84m.
 */
export function parseMunowatchDurationMinutes(raw?: string | number | null): number {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw >= 600 ? Math.max(1, Math.round(raw / 60)) : Math.round(raw);
  }
  if (!raw || typeof raw !== "string") return 0;
  const s = raw.trim();
  if (!s) return 0;

  const hm = /^(\d+)\s*h(?:\s*(\d+)\s*m)?/i.exec(s);
  if (hm) {
    const hours = Number(hm[1] ?? 0);
    const mins = Number(hm[2] ?? 0);
    if (hours >= 10) {
      return Math.max(1, hours + (mins >= 30 ? 1 : 0));
    }
    return Math.max(1, hours * 60 + mins);
  }

  const mmss = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (mmss) {
    if (mmss[3] !== undefined) {
      const h = Number(mmss[1]);
      const m = Number(mmss[2]);
      return h >= 10 ? Math.max(1, h) : Math.max(1, h * 60 + m);
    }
    return Math.max(1, Number(mmss[1]));
  }

  const minsOnly = /^(\d+)\s*(?:m|min|mins|minutes?)\b/i.exec(s);
  if (minsOnly) {
    return Math.max(1, Number(minsOnly[1]));
  }

  const plain = Number(s);
  if (Number.isFinite(plain) && plain > 0) {
    return plain >= 600 ? Math.max(1, Math.round(plain / 60)) : Math.round(plain);
  }
  return 0;
}

export function parseMunowatchSizeBytes(raw?: string | null): number | null {
  if (!raw || typeof raw !== "string") return null;
  const m = /([\d.]+)\s*(B|KB|MB|GB|TB)\b/i.exec(raw.trim());
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (m[2] ?? "MB").toUpperCase();
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  };
  return Math.round(value * (multipliers[unit] ?? 1024 ** 2));
}

export function parseMunowatchQualities(raw?: string | null): string[] {
  if (!raw) return ["720p", "1080p"];
  const upper = raw.toUpperCase();
  if (upper.includes("4K") || upper.includes("2160")) return ["720p", "1080p", "4K"];
  if (upper.includes("1080") || upper.includes("FHD")) return ["720p", "1080p"];
  if (upper.includes("480") || upper.includes("SD")) return ["480p", "720p"];
  return ["720p", "1080p"];
}

export function parseMunowatchRefFromVideoUrl(url?: string | null): MunowatchPlayRef | null {
  if (!url) return null;
  const m = /^munowatch:\/\/(movie|episode|channel|series)\/([a-zA-Z0-9_-]+)/i.exec(url.trim());
  if (!m) return null;
  const kind = (m[1] ?? "").toLowerCase();
  const id = m[2] ?? "";
  if (!id) return null;
  if (kind === "movie") return { kind: "movie", id };
  if (kind === "episode") return { kind: "episode", id };
  if (kind === "channel") return { kind: "channel", id };
  if (kind === "series") return { kind: "series", code: id };
  return null;
}

export function buildMunowatchVideoRef(ref: MunowatchPlayRef): string {
  return ref.kind === "series"
    ? `munowatch://series/${ref.code}`
    : `munowatch://${ref.kind}/${ref.id}`;
}

export function sanitizeMunowatchImageUrl(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/")) return `${munowatchBaseUrl()}${trimmed}`;
  return isSafeMunowatchMediaUrl(trimmed) ? trimmed : "";
}

async function readErrorBodySnippet(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 512).trim();
  } catch {
    await res.body?.cancel().catch(() => {});
    return "";
  }
}

async function munoFetchJson<T>(
  endpoint: string,
  options: { timeoutMs?: number; retries?: number; suppressErrorLog?: boolean } = {},
): Promise<T> {
  const { timeoutMs = 15_000, retries = 1, suppressErrorLog = false } = options;
  const url = `${munowatchBaseUrl()}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;

  let attempt = 0;
  while (true) {
    attempt++;
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const snippet = await readErrorBodySnippet(res);
        const deadItem = isMunowatchDeadItemResponse(res.status, snippet);

        if (!deadItem && (res.status === 429 || res.status >= 500) && attempt <= retries + 1) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }

        const msg = snippet
          ? `Munowatch API error (${res.status}) on ${endpoint}: ${snippet.slice(0, 120)}`
          : `Munowatch API error (${res.status}) on ${endpoint}`;
        if (!suppressErrorLog && !deadItem) {
          recordMunowatchError(endpoint, res.status, msg);
        }
        throw new MunowatchApiError(msg, res.status, endpoint);
      }
      const data = (await res.json()) as T;
      return data;
    } catch (err) {
      if (err instanceof MunowatchApiError) throw err;
      const msg = err instanceof Error ? err.message : `Failed contacting Munowatch ${endpoint}`;
      if (attempt <= retries + 1) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      if (!suppressErrorLog) {
        recordMunowatchError(endpoint, 0, msg);
      }
      throw new MunowatchApiError(msg, 0, endpoint);
    }
  }
}

export async function fetchMunowatchDashboard(): Promise<MunowatchDashboardResponse> {
  return munoFetchJson<MunowatchDashboardResponse>("/dashboard", { timeoutMs: 16_000, retries: 1 });
}

export async function searchMunowatch(
  query: string,
  type: "all" | "movie" | "series" = "all",
): Promise<MunowatchSearchResponse> {
  const q = encodeURIComponent(query.trim());
  const t = encodeURIComponent(type);
  return munoFetchJson<MunowatchSearchResponse>(`/search?q=${q}&type=${t}`, {
    timeoutMs: 16_000,
    retries: 1,
  });
}

export async function fetchMunowatchMovie(
  id: string,
  options: {
    retries?: number;
    suppressErrorLog?: boolean;
    bypassUnavailableCache?: boolean;
  } = {},
): Promise<MunowatchMovieDetail> {
  const cleanId = id.trim();
  const endpoint = `/movie/${encodeURIComponent(cleanId)}`;
  if (!options.bypassUnavailableCache && isMunowatchMovieUnavailable(cleanId)) {
    throw new MunowatchApiError(`Munowatch item ${cleanId} is unavailable upstream`, 404, endpoint);
  }
  try {
    const detail = await munoFetchJson<MunowatchMovieDetail>(endpoint, {
      timeoutMs: 12_000,
      retries: options.retries ?? 1,
      suppressErrorLog: options.suppressErrorLog ?? false,
    });
    unavailableMovieIds.delete(cleanId);
    return detail;
  } catch (err) {
    if (err instanceof MunowatchApiError) {
      if (isMunowatchDeadItemResponse(err.status, err.message)) {
        markMunowatchMovieUnavailable(cleanId, err.status, err.message, DEAD_MOVIE_TTL_MS);
      } else if (err.status >= 500) {
        markMunowatchMovieUnavailable(cleanId, err.status, err.message, TRANSIENT_MOVIE_TTL_MS);
      }
    }
    throw err;
  }
}

export async function fetchMunowatchSeries(codeOrSlug: string): Promise<MunowatchSeriesDetail> {
  return munoFetchJson<MunowatchSeriesDetail>(`/series/${encodeURIComponent(codeOrSlug.trim())}`, {
    timeoutMs: 20_000,
    retries: 1,
  });
}

export async function fetchMunowatchChannels(): Promise<MunowatchChannel[]> {
  const res = await munoFetchJson<MunowatchChannel[] | { channels?: MunowatchChannel[] }>(
    "/api/channels",
    { timeoutMs: 12_000, retries: 1 },
  );
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.channels)) return res.channels;
  return [];
}

export async function fetchMunowatchDiagnostics(): Promise<MunowatchDiagnostics> {
  const baseUrl = munowatchBaseUrl();
  const [presetsRes, auditRes, workerRes] = await Promise.allSettled([
    munoFetchJson<JsonSerializable>("/api/presets", { timeoutMs: 8_000, retries: 0 }),
    munoFetchJson<JsonSerializable>("/api/audit", { timeoutMs: 8_000, retries: 0 }),
    munoFetchJson<JsonSerializable>("/api/worker-code", { timeoutMs: 8_000, retries: 0 }),
  ]);

  return {
    baseUrl,
    reachable:
      presetsRes.status === "fulfilled" ||
      auditRes.status === "fulfilled" ||
      workerRes.status === "fulfilled",
    presets: presetsRes.status === "fulfilled" ? presetsRes.value : null,
    audit: auditRes.status === "fulfilled" ? auditRes.value : null,
    workerCode: workerRes.status === "fulfilled" ? workerRes.value : null,
    checkedAt: new Date().toISOString(),
    recentErrors: getMunowatchRecentErrors(),
  };
}

const MUNOWATCH_INITIAL_PROXY_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB for fast initial MP4 probe/startup
const MUNOWATCH_MAX_PROXY_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB cap keeps serverless/Vercel responses fast & below 4.5 MB limit

/**
 * Bounds incoming browser `Range` headers for the Munowatch server proxy so open-ended
 * requests (`Range: bytes=0-` or missing `Range`) stream in fast 2–4 MB `206 Partial Content`
 * chunks instead of holding an 800 MB pipe open through serverless functions.
 */
export function boundMunowatchProxyRange(rawRange: string | null | undefined): string {
  const trimmed = rawRange?.trim() ?? "";
  if (!trimmed) {
    return `bytes=0-${MUNOWATCH_INITIAL_PROXY_CHUNK_BYTES - 1}`;
  }

  // Open-ended range: `bytes=START-`
  const openMatch = /^bytes=(\d+)-$/i.exec(trimmed);
  if (openMatch) {
    const start = Number(openMatch[1]);
    if (Number.isFinite(start) && start >= 0) {
      const chunkSize =
        start === 0 ? MUNOWATCH_INITIAL_PROXY_CHUNK_BYTES : MUNOWATCH_MAX_PROXY_CHUNK_BYTES;
      return `bytes=${start}-${start + chunkSize - 1}`;
    }
  }

  // Explicit bounded range: `bytes=START-END`
  const boundedMatch = /^bytes=(\d+)-(\d+)$/i.exec(trimmed);
  if (boundedMatch) {
    const start = Number(boundedMatch[1]);
    const end = Number(boundedMatch[2]);
    if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start) {
      const maxEnd = start + MUNOWATCH_MAX_PROXY_CHUNK_BYTES - 1;
      return `bytes=${start}-${Math.min(end, maxEnd)}`;
    }
  }

  // Suffix range (`bytes=-N`) or multi-range: forward verbatim
  return trimmed;
}

export async function resolveMunowatchPlayUrl(
  munowatchId: string,
  options: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  const cleanId = munowatchId.trim();
  if (!cleanId) return null;

  if (!options.forceRefresh && isMunowatchMovieUnavailable(cleanId)) {
    return null;
  }

  const { playUrlCache } = await import("./cache.server");
  const cacheKey = `munowatch:play:v1:${cleanId}`;
  if (options.forceRefresh) {
    playUrlCache.invalidate(cacheKey);
    unavailableMovieIds.delete(cleanId);
  }

  const resolved = await playUrlCache.getOrLoad<string | null>(
    cacheKey,
    async () => {
      const targetUrl = `${munowatchBaseUrl()}/movie/${encodeURIComponent(cleanId)}/play`;
      let deadItemUpstream = false;
      try {
        const res = await fetch(targetUrl, {
          method: "GET",
          headers: {
            Accept: "application/json,*/*",
          },
          redirect: "manual",
          signal: AbortSignal.timeout(6_000),
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          await res.body?.cancel().catch(() => {});
          if (loc) {
            const candidate = new URL(loc, targetUrl).toString();
            if (isSafeMunowatchMediaUrl(candidate)) return candidate;
          }
        } else if (!res.ok) {
          const snippet = await readErrorBodySnippet(res);
          if (isMunowatchDeadItemResponse(res.status, snippet)) {
            deadItemUpstream = true;
            markMunowatchMovieUnavailable(cleanId, res.status, snippet || "Unavailable upstream");
          }
        } else {
          await res.body?.cancel().catch(() => {});
        }
      } catch {
        // Fall through to movie detail endpoint
      }

      if (deadItemUpstream) {
        return null;
      }

      try {
        const detail = await fetchMunowatchMovie(cleanId, {
          retries: 0,
          suppressErrorLog: true,
        });
        const direct = detail.playingurl?.trim() || detail.streamurl?.trim() || "";
        if (isSafeMunowatchMediaUrl(direct)) return direct;
      } catch {
        // Ignore fallback failure
      }
      return null;
    },
    {
      ttlMs: 1000 * 60 * 15, // 15 min fresh (Bunny Pull Zone URLs are stable; proxy auto-invalidates on 401/403/404/410)
      staleTtlMs: 1000 * 60 * 45, // 45 min background stale-while-revalidate so viewers never wait on cold resolves
      allowDistributed: true,
      estimateBytes: (val) => (typeof val === "string" ? val.length * 2 + 64 : 64),
    },
  );

  if (!resolved) {
    playUrlCache.invalidate(cacheKey);
  }
  return resolved;
}

export async function invalidateMunowatchPlayUrl(munowatchId: string): Promise<void> {
  const { playUrlCache } = await import("./cache.server");
  playUrlCache.invalidate(`munowatch:play:v1:${munowatchId.trim()}`);
}

/**
 * Seeds `playUrlCache` with a verified direct CDN URL already returned by `/movie/:id`
 * so synced or repaired titles start playing immediately without a cold `/play` hop.
 */
export async function seedMunowatchPlayUrlCache(
  munowatchId: string,
  directUrl: string,
): Promise<void> {
  const cleanId = munowatchId.trim();
  const cleanUrl = directUrl.trim();
  if (!cleanId || !isSafeMunowatchMediaUrl(cleanUrl)) return;
  const { playUrlCache } = await import("./cache.server");
  const cacheKey = `munowatch:play:v1:${cleanId}`;
  playUrlCache.invalidate(cacheKey);
  await playUrlCache.getOrLoad<string | null>(
    cacheKey,
    async () => cleanUrl,
    {
      ttlMs: 1000 * 60 * 15,
      staleTtlMs: 1000 * 60 * 45,
      allowDistributed: true,
      estimateBytes: (val) => (typeof val === "string" ? val.length * 2 + 64 : 64),
    },
  );
}

export async function resolveMunowatchSeriesPlayUrl(
  seriesCode: string,
  seasonNumber = 1,
  episodeNumber = 1,
  options: { forceRefresh?: boolean } = {},
): Promise<{ cdnUrl: string; episodeId: string } | null> {
  const cleanCode = seriesCode.trim();
  if (!cleanCode) return null;

  const { playUrlCache } = await import("./cache.server");
  const cacheKey = `munowatch:series:v1:${cleanCode}:s${seasonNumber}:e${episodeNumber}`;
  if (options.forceRefresh) {
    playUrlCache.invalidate(cacheKey);
  }

  const resolved = await playUrlCache.getOrLoad<{ cdnUrl: string; episodeId: string } | null>(
    cacheKey,
    async () => {
      // 1. Check upstream `/series/<series_code>/movie/play` directly in case it redirects
      try {
        const directUrl = `${munowatchBaseUrl()}/series/${encodeURIComponent(cleanCode)}/movie/play`;
        const res = await fetch(directUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(5_000),
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          await res.body?.cancel().catch(() => {});
          if (loc) {
            const candidate = new URL(loc, directUrl).toString();
            if (isSafeMunowatchMediaUrl(candidate)) {
              return { cdnUrl: candidate, episodeId: cleanCode };
            }
          }
        } else {
          await res.body?.cancel().catch(() => {});
        }
      } catch {
        // Expected when upstream uses /movie/:episodeId/play
      }

      // 2. Resolve series episodes and look up target (season, episode) -> /movie/:episodeId/play
      const detail = await fetchMunowatchSeries(cleanCode).catch(() => null);
      if (!detail) return null;
      const flatEpisodes: Array<
        MunowatchSeriesEpisode & { parsedSeason: number; parsedEpisode: number }
      > = [];
      for (const s of detail.seasons ?? []) {
        const sNum = Number(s.season ?? s.season_number ?? 1) || 1;
        for (const ep of s.episodes ?? []) {
          flatEpisodes.push({
            ...ep,
            parsedSeason: Number(ep.season ?? ep.season_number ?? sNum) || sNum,
            parsedEpisode: Number(ep.episode ?? ep.episode_number ?? 1) || 1,
          });
        }
      }
      for (const ep of detail.episodes ?? []) {
        flatEpisodes.push({
          ...ep,
          parsedSeason: Number(ep.season ?? ep.season_number ?? 1) || 1,
          parsedEpisode: Number(ep.episode ?? ep.episode_number ?? 1) || 1,
        });
      }

      const target =
        flatEpisodes.find(
          (e) => e.parsedSeason === seasonNumber && e.parsedEpisode === episodeNumber,
        ) ?? flatEpisodes[0];
      if (!target?.id) return null;

      const epId = String(target.id);
      const directField = target.playingurl?.trim() || target.streamurl?.trim() || "";
      if (isSafeMunowatchMediaUrl(directField)) {
        return { cdnUrl: directField, episodeId: epId };
      }
      const cdnUrl = await resolveMunowatchPlayUrl(
        epId,
        options.forceRefresh ? { forceRefresh: true } : {},
      );
      if (!cdnUrl) return null;
      return { cdnUrl, episodeId: epId };
    },
    {
      ttlMs: 1000 * 60 * 15,
      staleTtlMs: 1000 * 60 * 30,
      allowDistributed: true,
    },
  );

  if (!resolved) {
    playUrlCache.invalidate(cacheKey);
  }
  return resolved;
}

export async function seedMunowatchChannelPlayUrlCache(
  channelId: string,
  directUrl: string,
): Promise<void> {
  const cleanId = channelId.trim();
  const cleanUrl = directUrl.trim();
  if (!cleanId || !isSafeMunowatchMediaUrl(cleanUrl)) return;
  const { playUrlCache } = await import("./cache.server");
  const cacheKey = `munowatch:channel:v1:${cleanId}`;
  playUrlCache.invalidate(cacheKey);
  await playUrlCache.getOrLoad<string | null>(
    cacheKey,
    async () => cleanUrl,
    {
      ttlMs: 1000 * 60 * 10,
      staleTtlMs: 1000 * 60 * 20,
      estimateBytes: (val) => (typeof val === "string" ? val.length * 2 + 64 : 64),
    },
  );
}

export async function resolveMunowatchChannelPlayUrl(
  channelId: string,
  options: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  const cleanId = channelId.trim();
  if (!cleanId) return null;
  const { playUrlCache } = await import("./cache.server");
  const cacheKey = `munowatch:channel:v1:${cleanId}`;
  if (options.forceRefresh) {
    playUrlCache.invalidate(cacheKey);
  }

  const resolved = await playUrlCache.getOrLoad<string | null>(
    cacheKey,
    async () => {
      const channels = await fetchMunowatchChannels().catch(() => []);
      const match = channels.find((c) => c.id === cleanId);
      if (match?.playingurl && isSafeMunowatchMediaUrl(match.playingurl)) {
        return match.playingurl.trim();
      }
      return null;
    },
    { ttlMs: 1000 * 60 * 10, staleTtlMs: 1000 * 60 * 20 },
  );

  if (!resolved) {
    playUrlCache.invalidate(cacheKey);
  }
  return resolved;
}

let ephemeralMunowatchSecret: string | null = null;

function getMunowatchTicketSecret(): Buffer {
  const baseSecret = getServerEnv("MUNOWATCH_TICKET_SECRET");
  if (baseSecret) {
    return crypto
      .createHmac("sha256", baseSecret)
      .update("moviestream:munowatch-ticket:v1")
      .digest();
  }
  if (!ephemeralMunowatchSecret) {
    ephemeralMunowatchSecret = crypto.randomBytes(32).toString("hex");
  }
  return crypto
    .createHmac("sha256", ephemeralMunowatchSecret)
    .update("moviestream:munowatch-ticket:v1")
    .digest();
}

export type MunowatchPlaybackTicketPayload = {
  kind: "movie" | "episode" | "channel" | "series";
  munowatchId: string;
  season?: number | null;
  episode?: number | null;
  userId: string;
  isFreePreview: boolean;
  exp: number;
};

export function signMunowatchTicket(payload: MunowatchPlaybackTicketPayload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getMunowatchTicketSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

export function verifyMunowatchTicket(ticket: string): MunowatchPlaybackTicketPayload | null {
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;
  const expected = crypto
    .createHmac("sha256", getMunowatchTicketSecret())
    .update(data)
    .digest("base64url");
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(data, "base64url").toString("utf8"),
    ) as MunowatchPlaybackTicketPayload;
    if (
      !parsed?.munowatchId ||
      !parsed?.userId ||
      !parsed?.kind ||
      !parsed?.exp ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
