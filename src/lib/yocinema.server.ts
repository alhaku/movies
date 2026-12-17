// Server-only YOCINEMA API client. Never import this file in browser bundles.
import { ServerSwrCache } from "./cache.server";
import { EXTERNAL_MOVIE_APIS_DISCONNECTED } from "./catalog";
import { getServerEnv } from "./env.server";

const DEFAULT_BASE_URL = "https://api.yocinema.cc.cd/api/v1";

export type YocinemaCastItem = {
  name: string;
  role?: string;
  character?: string;
  avatarUrl?: string;
  castId?: string;
};

export type YocinemaCrew = {
  directors?: YocinemaCastItem[];
  writers?: YocinemaCastItem[];
  producers?: YocinemaCastItem[];
};

export type YocinemaEpisode = {
  _id?: string;
  season?: number;
  seasonNumber?: number;
  episode?: number;
  episodeNumber?: number;
  title?: string;
  description?: string;
  duration?: number;
  still?: string;
  streamUrl?: string;
  downloadUrl?: string;
};

export type YocinemaSeason = {
  seasonNumber: number;
  episodes: YocinemaEpisode[];
};

export type YocinemaMovie = {
  _id: string;
  title: string;
  description?: string;
  releaseDate?: string;
  duration?: number;
  genre?: string | string[];
  cover?: string;
  stills?: string;
  heroImage?: string;
  imdbRating?: number;
  imdbRatingCount?: number;
  country?: string;
  type?: "movie" | "series";
  vjName?: string;
  trendingRank?: number;
  trailerUrl?: string;
  cast?: YocinemaCastItem[];
  crew?: YocinemaCrew;
  episodes?: YocinemaEpisode[];
  seasons?: YocinemaSeason[];
  streamUrl?: string;
  downloadUrl?: string;
};

export type YocinemaPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type YocinemaCastProfile = {
  name: string;
  bio?: string;
  birthday?: string;
  placeOfBirth?: string;
  photo?: string;
  knownFor?: string;
  filmography?: Array<{
    title: string;
    character?: string;
    releaseDate?: string;
    poster?: string;
    onYocinema?: boolean;
    versions?: Array<{ movieId: string; vjName?: string }>;
  }>;
};

export type YocinemaApiErrorEntry = {
  timestamp: string;
  endpoint: string;
  status: number;
  message: string;
};

export class YocinemaApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly endpoint: string,
  ) {
    super(message);
    this.name = "YocinemaApiError";
  }
}

const telemetry = {
  rateLimit: {
    limit: null as number | null,
    remaining: null as number | null,
    updatedAt: null as string | null,
  },
  totalRequests: 0,
  failedRequests: 0,
  dedupedRequests: 0,
  lastLatencyMs: null as number | null,
  totalLatencyMs: 0,
  latencySamples: 0,
  lastSyncDurationMs: null as number | null,
  errors: [] as YocinemaApiErrorEntry[],
  lastConnectionCheck: null as { ok: boolean; message: string; checkedAt: string } | null,
};

function recordApiSuccess(latencyMs: number) {
  const safeMs = Math.max(0, Math.round(latencyMs));
  telemetry.totalRequests++;
  telemetry.lastLatencyMs = safeMs;
  telemetry.totalLatencyMs += safeMs;
  telemetry.latencySamples++;
}

function recordApiError(endpoint: string, status: number, message: string) {
  telemetry.totalRequests++;
  telemetry.failedRequests++;
  telemetry.errors.unshift({
    timestamp: new Date().toISOString(),
    endpoint,
    status,
    message,
  });
  if (telemetry.errors.length > 50) telemetry.errors.length = 50;
}

export function recordYocinemaSyncDuration(durationMs: number) {
  telemetry.lastSyncDurationMs = Math.max(0, Math.round(durationMs));
}

export function getYocinemaTelemetry() {
  const cacheStats = yoMetaCache.getStats();
  return {
    configured: yocinemaConfigured(),
    baseUrl: yocinemaBaseUrl(),
    rateLimit: { ...telemetry.rateLimit },
    totalRequests: telemetry.totalRequests,
    failedRequests: telemetry.failedRequests,
    dedupedRequests: telemetry.dedupedRequests + cacheStats.deduped,
    lastLatencyMs: telemetry.lastLatencyMs,
    avgLatencyMs:
      telemetry.latencySamples > 0
        ? Math.round(telemetry.totalLatencyMs / telemetry.latencySamples)
        : null,
    lastSyncDurationMs: telemetry.lastSyncDurationMs,
    cacheHitRate: cacheStats.hitRate,
    cache: cacheStats,
    recentErrors: [...telemetry.errors],
    lastConnectionCheck: telemetry.lastConnectionCheck,
  };
}

function readServerEnv(name: string): string | undefined {
  return getServerEnv(name);
}

export function yocinemaConfigured(): boolean {
  if (EXTERNAL_MOVIE_APIS_DISCONNECTED) return false;
  return !!readServerEnv("YOCINEMA_API_KEY")?.replace(/^copy\s+/i, "").trim();
}

export function yocinemaBaseUrl(): string {
  const raw = readServerEnv("YOCINEMA_API_BASE_URL") || "";
  const match = raw.match(/https?:\/\/[^\s"'<>]+/i);
  const candidate = (match ? match[0] : raw || DEFAULT_BASE_URL).replace(/\/+$/, "");
  try {
    return new URL(candidate).toString().replace(/\/+$/, "");
  } catch {
    return DEFAULT_BASE_URL;
  }
}

export function getYocinemaApiKeyForServer(): string | null {
  return readServerEnv("YOCINEMA_API_KEY")?.replace(/^copy\s+/i, "").trim() || null;
}

function getApiKey(): string {
  const key = getYocinemaApiKeyForServer();
  if (!key) {
    throw new YocinemaApiError(
      "YOCINEMA_API_KEY is not configured in server environment secrets.",
      401,
      "config",
    );
  }
  return key;
}

export function normaliseDurationMinutes(raw?: number | null): number {
  if (!raw || !Number.isFinite(raw) || raw <= 0) return 0;
  if (raw >= 600) return Math.max(1, Math.round(raw / 60));
  return Math.round(raw);
}

/** Converts a YOCINEMA image URL or API path into our authenticated backend image proxy URL. */
export function toProxyImageUrl(rawUrl?: string | null): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/api/yocinema/image")) return trimmed;

  const base = yocinemaBaseUrl();
  const origin = new URL(base).origin;

  if (trimmed.startsWith("/api/v1/")) {
    return `/api/yocinema/image?path=${encodeURIComponent(trimmed)}`;
  }
  if (trimmed.startsWith(origin)) {
    const u = new URL(trimmed);
    return `/api/yocinema/image?path=${encodeURIComponent(u.pathname + u.search)}`;
  }
  // External non-YOCINEMA URL (e.g. local /images/... or CDN)
  return trimmed;
}

/** Validates that a path requested through our image proxy belongs strictly to YOCINEMA API image paths. */
export function isAllowedYocinemaImagePath(rawPath: string): boolean {
  if (!rawPath || !rawPath.startsWith("/api/v1/")) return false;
  if (rawPath.includes("..") || rawPath.includes("\\")) return false;
  return (
    /^\/api\/v1\/movies\/public\/cover\/[a-zA-Z0-9_-]+(?:\?.*)?$/.test(rawPath) ||
    /^\/api\/v1\/movies\/[a-zA-Z0-9_-]+\/(cover|stills|hero)(?:\?.*)?$/.test(rawPath) ||
    /^\/api\/v1\/movies\/[a-zA-Z0-9_-]+\/cast\/\d+\/avatar(?:\?.*)?$/.test(rawPath) ||
    /^\/api\/v1\/movies\/[a-zA-Z0-9_-]+\/episodes\/\d+\/\d+\/still(?:\?.*)?$/.test(rawPath) ||
    /^\/api\/v1\/cast\/[a-zA-Z0-9_-]+\/(photo|avatar)(?:\?.*)?$/.test(rawPath)
  );
}

function unwrapData<T>(json: unknown): T {
  if (json && typeof json === "object" && "data" in json) {
    const outer = json as { data?: unknown };
    if (outer.data != null) {
      const inner = outer.data;
      if (
        inner &&
        typeof inner === "object" &&
        "success" in inner &&
        "data" in inner &&
        (inner as { data?: unknown }).data != null
      ) {
        return (inner as { data: T }).data;
      }
      return inner as T;
    }
  }
  return json as T;
}

const TRANSIENT_RETRY_STATUSES = new Set([429, 502, 503, 504, 522, 524]);

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: unknown; message?: unknown };
  const name = typeof e.name === "string" ? e.name : "";
  const msg = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return (
    name === "TimeoutError" ||
    name === "AbortError" ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("aborted")
  );
}

const inFlightYoGetRequests = new Map<string, Promise<unknown>>();

async function yoRequest<T>(
  endpoint: string,
  options: {
    method?: "GET" | "POST";
    body?: Record<string, unknown>;
    requiresAuth?: boolean;
    retries?: number;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const { method = "GET", body, requiresAuth = true, retries = 2, timeoutMs = 30_000 } = options;
  if (EXTERNAL_MOVIE_APIS_DISCONNECTED) {
    throw new YocinemaApiError("YoCinema movie API is disconnected.", 410, endpoint);
  }
  const url = `${yocinemaBaseUrl()}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
    Connection: "keep-alive",
  };
  let keyTag = "public";
  if (requiresAuth) {
    const key = getApiKey();
    headers["X-API-Key"] = key;
    keyTag = key.slice(-6);
  }
  if (body) {
    headers["Content-Type"] = "application/json";
  }

  const isWorkersRuntime =
    typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
  const dedupeKey = method === "GET" && !isWorkersRuntime ? `${url}:${keyTag}` : null;
  if (dedupeKey) {
    const existing = inFlightYoGetRequests.get(dedupeKey) as Promise<T> | undefined;
    if (existing) {
      telemetry.dedupedRequests++;
      return existing;
    }
  }

  const execute = (async (): Promise<T> => {
    let attempt = 0;
    while (true) {
      attempt++;
      const attemptTimeoutMs = Math.min(45_000, timeoutMs + (attempt - 1) * 5_000);
      const startedAt = Date.now();
      let res: Response;
      let json: unknown = null;
      try {
        const reqInit: RequestInit = { method, headers };
        if (body) reqInit.body = JSON.stringify(body);
        if (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal) {
          reqInit.signal = AbortSignal.timeout(attemptTimeoutMs);
        }
        res = await fetch(url, reqInit);

        const limitHdr = res.headers.get("X-RateLimit-Limit");
        const remHdr = res.headers.get("X-RateLimit-Remaining");
        if (limitHdr !== null || remHdr !== null) {
          telemetry.rateLimit = {
            limit: limitHdr ? Number(limitHdr) : telemetry.rateLimit.limit,
            remaining: remHdr ? Number(remHdr) : telemetry.rateLimit.remaining,
            updatedAt: new Date().toISOString(),
          };
        }

        if (TRANSIENT_RETRY_STATUSES.has(res.status) && attempt <= retries && method === "GET") {
          const retryAfter = Number(res.headers.get("Retry-After") ?? "0");
          const delayMs =
            res.status === 429 && retryAfter > 0
              ? Math.min(10_000, Math.max(1_000, retryAfter * 1_000))
              : Math.min(5_000, 600 * attempt);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }

        const rawText = await res.text();
        if (rawText) {
          try {
            json = JSON.parse(rawText);
          } catch {
            json = null;
          }
        }
      } catch (err) {
        const msg = isAbortOrTimeoutError(err)
          ? `YOCINEMA request timed out after ${Math.round(attemptTimeoutMs / 1000)}s`
          : err instanceof Error
            ? err.message
            : "Network error contacting YOCINEMA";
        if (attempt <= retries && method === "GET") {
          await new Promise((r) => setTimeout(r, 600 * attempt));
          continue;
        }
        recordApiError(endpoint, 0, msg);
        throw new YocinemaApiError(msg, 0, endpoint);
      }

      if (!res.ok) {
        const errObj = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
        const errMsg =
          (errObj && (errObj["error"] || errObj["message"])) || `YOCINEMA API error (${res.status})`;
        recordApiError(endpoint, res.status, String(errMsg));
        throw new YocinemaApiError(String(errMsg), res.status, endpoint);
      }

      recordApiSuccess(Date.now() - startedAt);
      return unwrapData<T>(json);
    }
  })().finally(() => {
    if (dedupeKey) {
      inFlightYoGetRequests.delete(dedupeKey);
    }
  });

  if (dedupeKey) {
    inFlightYoGetRequests.set(dedupeKey, execute);
  }
  return execute;
}

const yoMetaCache = new ServerSwrCache({
  maxEntries: 400,
  maxBytes: 16 * 1024 * 1024,
  namespace: "yocinema:meta",
  allowDistributed: true,
});

export const YOCINEMA_META_TTLS = {
  listMs: 2 * 60_000,
  movieMs: 5 * 60_000,
  episodesMs: 5 * 60_000,
  relatedMs: 10 * 60_000,
  facetsMs: 15 * 60_000,
} as const;

export function clearYocinemaMetaCache(): void {
  yoMetaCache.clear();
}

function metaCacheKey(kind: string, suffix: string): string {
  const keyTag = (getYocinemaApiKeyForServer() ?? "none").slice(-6);
  return `${kind}:v1:${keyTag}:${suffix}`;
}

export async function listMovies(params: {
  page?: number;
  limit?: number;
  genre?: string;
  vj?: string;
  search?: string;
  type?: "movie" | "series";
  sort?: "latest" | "featured" | "rating";
  bypassCache?: boolean;
} = {}): Promise<{ movies: YocinemaMovie[]; pagination: YocinemaPagination }> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.genre) qs.set("genre", params.genre);
  if (params.vj) qs.set("vj", params.vj);
  const normalizedSearch = params.search?.trim().replace(/\s+/g, " ");
  if (normalizedSearch) qs.set("search", normalizedSearch);
  if (params.type) qs.set("type", params.type);
  if (params.sort) qs.set("sort", params.sort);
  const query = qs.toString();

  if (params.bypassCache) {
    return yoRequest(`/movies${query ? `?${query}` : ""}`);
  }

  const cacheQs = new URLSearchParams(qs);
  if (normalizedSearch) cacheQs.set("search", normalizedSearch.toLowerCase());
  const key = metaCacheKey("list", cacheQs.toString() || "default");

  return yoMetaCache.getOrLoad(
    key,
    () => yoRequest<{ movies: YocinemaMovie[]; pagination: YocinemaPagination }>(`/movies${query ? `?${query}` : ""}`),
    {
      ttlMs: YOCINEMA_META_TTLS.listMs,
      staleTtlMs: 10 * 60_000,
      allowDistributed: true,
      fallbackToStaleOnError: true,
    },
  );
}

export async function getMovie(
  id: string,
  options: { bypassCache?: boolean } = {},
): Promise<YocinemaMovie> {
  const key = metaCacheKey("movie", id);
  if (options.bypassCache) {
    yoMetaCache.invalidate(key);
  }
  return yoMetaCache.getOrLoad(
    key,
    () => yoRequest<YocinemaMovie>(`/movies/${encodeURIComponent(id)}`, { timeoutMs: 30_000, retries: 2 }),
    {
      ttlMs: YOCINEMA_META_TTLS.movieMs,
      staleTtlMs: 15 * 60_000,
      allowDistributed: true,
      fallbackToStaleOnError: true,
    },
  );
}

export async function getFacets(options: { bypassCache?: boolean } = {}): Promise<{
  genres: string[];
  vjs: string[];
  types: string[];
}> {
  const key = metaCacheKey("facets", "all");
  if (options.bypassCache) {
    yoMetaCache.invalidate(key);
  }
  return yoMetaCache.getOrLoad(
    key,
    () => yoRequest<{ genres: string[]; vjs: string[]; types: string[] }>(`/movies/facets`),
    {
      ttlMs: YOCINEMA_META_TTLS.facetsMs,
      staleTtlMs: 30 * 60_000,
      allowDistributed: true,
      fallbackToStaleOnError: true,
    },
  );
}

export async function getRelated(id: string, limit = 12): Promise<YocinemaMovie[]> {
  return yoMetaCache.getOrLoad(
    metaCacheKey("related", `${id}:${limit}`),
    async () => {
      const data = await yoRequest<{ movies?: YocinemaMovie[] } | YocinemaMovie[]>(
        `/movies/${encodeURIComponent(id)}/related?limit=${limit}`,
      );
      return Array.isArray(data) ? data : data?.movies ?? [];
    },
    {
      ttlMs: YOCINEMA_META_TTLS.relatedMs,
      staleTtlMs: 20 * 60_000,
      allowDistributed: true,
      fallbackToStaleOnError: true,
    },
  );
}

export async function getCastDetails(castId: string): Promise<YocinemaCastProfile> {
  return yoRequest(`/movies/cast/${encodeURIComponent(castId)}`);
}

export async function getPublicFeed(params: {
  limit?: number;
  sort?: "latest" | "popular" | "rating";
} = {}): Promise<{ movies: YocinemaMovie[] }> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.sort) qs.set("sort", params.sort);
  const query = qs.toString();
  return yoRequest(`/movies/public${query ? `?${query}` : ""}`, { requiresAuth: false });
}

export async function getPublicStats(): Promise<{
  stats: {
    totalMovies: number;
    totalSeries: number;
    totalUsers?: number;
    totalDevelopers?: number;
    totalApiCalls?: number;
    uptime?: number;
  };
}> {
  return yoRequest(`/stats/public`, { requiresAuth: false });
}

export async function getEpisodes(
  id: string,
  options: { bypassCache?: boolean } = {},
): Promise<{ episodes: YocinemaEpisode[] }> {
  const key = metaCacheKey("episodes", id);
  if (options.bypassCache) {
    yoMetaCache.invalidate(key);
  }
  return yoMetaCache.getOrLoad(
    key,
    () => yoRequest<{ episodes: YocinemaEpisode[] }>(`/movies/${encodeURIComponent(id)}/episodes`),
    {
      ttlMs: YOCINEMA_META_TTLS.episodesMs,
      staleTtlMs: 15 * 60_000,
      allowDistributed: true,
      fallbackToStaleOnError: true,
    },
  );
}

export async function getEpisode(
  id: string,
  season: number,
  episode: number,
): Promise<YocinemaEpisode> {
  return yoRequest(
    `/movies/${encodeURIComponent(id)}/episodes/${season}/${episode}`,
  );
}

export async function getMovieStream(
  id: string,
  type: "translated" | "original" = "translated",
): Promise<{ streamUrl: string; expiresAt?: string | null }> {
  return yoRequest(`/movies/${encodeURIComponent(id)}/stream`, {
    method: "POST",
    body: { type },
  });
}

export async function getEpisodeStream(
  id: string,
  season: number,
  episode: number,
  type: "translated" | "original" = "translated",
): Promise<{ streamUrl: string; expiresAt?: string | null }> {
  return yoRequest(
    `/movies/${encodeURIComponent(id)}/episodes/${season}/${episode}/stream`,
    {
      method: "POST",
      body: { type },
    },
  );
}

export async function createStreamToken(
  id: string,
  ttlSeconds?: number,
): Promise<{ streamToken: string; expiresIn?: number }> {
  return yoRequest(`/movies/${encodeURIComponent(id)}/stream-token`, {
    method: "POST",
    body: ttlSeconds ? { ttl: ttlSeconds } : {},
  });
}

export function buildPlayUrl(
  id: string,
  type: "translated" | "original" = "translated",
  streamToken?: string,
): string {
  const base = `${yocinemaBaseUrl()}/movies/${encodeURIComponent(id)}/play?type=${type}`;
  return streamToken ? `${base}&streamToken=${encodeURIComponent(streamToken)}` : base;
}

export function buildEpisodePlayUrl(
  id: string,
  season: number,
  episode: number,
  type: "translated" | "original" = "translated",
  streamToken?: string,
): string {
  const base = `${yocinemaBaseUrl()}/movies/${encodeURIComponent(id)}/episodes/${season}/${episode}/play?type=${type}`;
  return streamToken ? `${base}&streamToken=${encodeURIComponent(streamToken)}` : base;
}

export function buildDownloadUrl(
  id: string,
  type: "translated" | "original" = "translated",
  streamToken?: string,
): string {
  const base = `${yocinemaBaseUrl()}/movies/${encodeURIComponent(id)}/download.mp4?type=${type}`;
  return streamToken ? `${base}&streamToken=${encodeURIComponent(streamToken)}` : base;
}

export function buildEpisodeDownloadUrl(
  id: string,
  season: number,
  episode: number,
  type: "translated" | "original" = "translated",
  streamToken?: string,
): string {
  const base = `${yocinemaBaseUrl()}/movies/${encodeURIComponent(id)}/episodes/${season}/${episode}/download.mp4?type=${type}`;
  return streamToken ? `${base}&streamToken=${encodeURIComponent(streamToken)}` : base;
}

function isSafePublicImageRedirect(resolvedUrl: string, apiOrigin: string): boolean {
  try {
    const parsed = new URL(resolvedUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.origin === apiOrigin) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local") ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    for (const key of parsed.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (lower === "api_key" || lower === "apikey" || lower === "x-api-key") {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const PERMANENT_IMAGE_CDN_HOSTS = new Set([
  "image.tmdb.org",
  "pbcdnw.aoneroom.com",
]);

/** True when a resolved CDN URL is a permanent, unsigned public image asset safe to persist directly. */
export function isPermanentPublicImageUrl(resolvedUrl: string): boolean {
  try {
    const parsed = new URL(resolvedUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.search.length > 0) return false;
    return PERMANENT_IMAGE_CDN_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type YocinemaHop1Result =
  | { kind: "redirect"; location: string }
  | { kind: "response"; response: Response };

export type ResolveHop1Options = {
  /** When true, tries the faster unauthenticated `/api/v1/movies/public/cover/:id` endpoint first for `/cover` paths. */
  preferPublicCover?: boolean;
  /** Number of retries on transient 429/5xx/network failures (default 0). */
  retries?: number;
  /** Per-attempt timeout in ms when AbortSignal.timeout is available. */
  timeoutMs?: number;
};

function combineTimeoutSignal(parent: AbortSignal | undefined, timeoutMs?: number): AbortSignal | undefined {
  if (!timeoutMs || typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") {
    return parent;
  }
  const timer = AbortSignal.timeout(timeoutMs);
  if (!parent) return timer;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([parent, timer]);
  }
  return timer;
}

/**
 * Performs Hop 1 against the YOCINEMA API with X-API-Key and `redirect: "manual"`.
 * When YOCINEMA responds with a 3xx redirect to a public HTTPS image CDN URL (no secrets),
 * returns `{ kind: "redirect", location }` so `/api/yocinema/image` can cache and 302 directly
 * to the CDN instead of double-proxying image bytes through Cloudflare Workers / workerd.
 */
export async function resolveYocinemaAssetHop1(
  apiPath: string,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
  options: ResolveHop1Options = {},
): Promise<YocinemaHop1Result> {
  if (EXTERNAL_MOVIE_APIS_DISCONNECTED) {
    return {
      kind: "response",
      response: new Response(
        JSON.stringify({ ok: false, error: "YoCinema movie API is disconnected." }),
        { status: 410, headers: { "content-type": "application/json", "cache-control": "no-store" } },
      ),
    };
  }
  const origin = new URL(yocinemaBaseUrl()).origin;
  const maxRetries = Math.max(0, options.retries ?? 0);

  // Build candidate paths: when preferPublicCover is set on `/api/v1/movies/:id/cover`,
  // try the 3x faster unauthenticated `/api/v1/movies/public/cover/:id` route first.
  const coverMatch = options.preferPublicCover
    ? /^\/api\/v1\/movies\/([a-zA-Z0-9_-]+)\/cover$/.exec(apiPath)
    : null;
  const candidates: string[] = coverMatch
    ? [`/api/v1/movies/public/cover/${coverMatch[1]}`, apiPath]
    : [apiPath];

  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
    const candidatePath = candidates[cIdx]!;
    const targetUrl = candidatePath.startsWith("http") ? candidatePath : `${origin}${candidatePath}`;
    const isPublic = candidatePath.startsWith("/api/v1/movies/public/");

    const headers: Record<string, string> = { ...extraHeaders };
    if (!isPublic) {
      headers["X-API-Key"] = getApiKey();
    }

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (signal?.aborted) {
        throw signal.reason ?? new Error("Aborted");
      }
      try {
        const firstInit: RequestInit = {
          method: "GET",
          headers,
          redirect: "manual",
        };
        const attemptSignal = combineTimeoutSignal(signal, options.timeoutMs);
        if (attemptSignal) firstInit.signal = attemptSignal;

        const first = await fetch(targetUrl, firstInit);

        if (first.status >= 300 && first.status < 400) {
          const loc = first.headers.get("location");
          if (loc) {
            const resolved = new URL(loc, targetUrl).toString();
            if (isSafePublicImageRedirect(resolved, origin)) {
              await first.body?.cancel().catch(() => {});
              return { kind: "redirect", location: resolved };
            }
            await first.body?.cancel().catch(() => {});
            const followInit: RequestInit = {
              method: "GET",
              headers: extraHeaders,
              redirect: "follow",
            };
            const followSignal = combineTimeoutSignal(signal, options.timeoutMs);
            if (followSignal) followInit.signal = followSignal;
            const second = await fetch(resolved, followInit);
            return { kind: "response", response: second };
          }
        }

        // Retry transient 429/5xx responses
        const isTransient = first.status === 429 || first.status >= 500;
        if (isTransient && attempt < maxRetries) {
          await first.body?.cancel().catch(() => {});
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }

        // If public cover candidate failed with 4xx/5xx, fall back to authenticated path
        if (!first.ok && cIdx < candidates.length - 1) {
          await first.body?.cancel().catch(() => {});
          lastResponse = null;
          break;
        }

        return { kind: "response", response: first };
      } catch (err) {
        lastError = err;
        if (signal?.aborted) throw err;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }
        if (cIdx < candidates.length - 1) {
          break;
        }
        throw err;
      }
    }
  }

  if (lastResponse) return { kind: "response", response: lastResponse };
  throw lastError ?? new Error("Failed to resolve YoCinema asset");
}

export type ResolvedYocinemaPlayTarget = {
  /** Direct CDN URL (when Hop 1 returned a 3xx redirect) or null if YoCinema serves directly. */
  cdnUrl: string | null;
  audioType: "translated" | "original";
};

function playCacheKey(
  yocinemaId: string,
  season: number | null | undefined,
  episode: number | null | undefined,
  audioType: "translated" | "original",
): string {
  return `play:v1:${yocinemaId}:${season ?? "m"}:${episode ?? "m"}:${audioType}`;
}

export async function invalidateYocinemaPlayRedirect(params: {
  yocinemaId: string;
  season?: number | null | undefined;
  episode?: number | null | undefined;
  audioType?: "translated" | "original" | undefined;
}): Promise<void> {
  const { playUrlCache } = await import("./cache.server");
  const primary = params.audioType ?? "translated";
  playUrlCache.invalidate(playCacheKey(params.yocinemaId, params.season, params.episode, primary));
}

/**
 * Extracts a safe public HTTPS origin (scheme + host only, zero path/query/tokens) suitable for
 * browser `<link rel="preconnect">` hints without exposing signed media URLs or private hosts.
 */
export function extractSafePreconnectOrigin(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local") ||
      host.startsWith("169.254.") ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves and caches the YoCinema Hop-1 video CDN redirect (`https://cdn.../m/...`) for 12 minutes.
 * Eliminates repeated 1.5–9s YoCinema API round-trips on every browser/ExoPlayer HTTP Range request.
 * Automatically falls back from `"translated"` to `"original"` (or vice versa) when the primary track is missing.
 */
export const PLAY_URL_CACHE_TTLS = {
  freshMs: 1000 * 60 * 12, // 12m fresh — well within signed CDN validity
  staleMs: 1000 * 60 * 8, // 8m background SWR (20m max total)
} as const;

export async function resolveYocinemaPlayRedirect(params: {
  yocinemaId: string;
  season?: number | null | undefined;
  episode?: number | null | undefined;
  audioType?: "translated" | "original" | undefined;
  signal?: AbortSignal | undefined;
  forceRefresh?: boolean | undefined;
}): Promise<ResolvedYocinemaPlayTarget | null> {
  if (EXTERNAL_MOVIE_APIS_DISCONNECTED) return null;
  const { playUrlCache } = await import("./cache.server");
  const primaryAudio: "translated" | "original" = params.audioType ?? "translated";
  const key = playCacheKey(params.yocinemaId, params.season, params.episode, primaryAudio);

  if (params.forceRefresh) {
    playUrlCache.invalidate(key);
  }

  const candidateAudios: Array<"translated" | "original"> =
    primaryAudio === "translated" ? ["translated", "original"] : ["original", "translated"];

  const resolved = await playUrlCache.getOrLoad<ResolvedYocinemaPlayTarget | null>(
    key,
    async () => {
      const apiKey = getApiKey();
      for (let i = 0; i < candidateAudios.length; i++) {
        const audio = candidateAudios[i]!;
        const targetUrl =
          params.season != null && params.episode != null
            ? buildEpisodePlayUrl(params.yocinemaId, params.season, params.episode, audio)
            : buildPlayUrl(params.yocinemaId, audio);

        try {
          // Do not tie the shared cached Hop-1 resolution to a single caller's AbortSignal:
          // browsers frequently abort an initial Range probe while the next Range request is
          // immediately issued for the same movie, so letting Hop-1 finish populates the cache.
          // Send `Range: bytes=0-0` so if an upstream route responds directly (206) instead of 302,
          // it never starts buffering an entire video file before we read headers.
          const init: RequestInit = {
            method: "GET",
            headers: {
              "X-API-Key": apiKey,
              Range: "bytes=0-0",
            },
            redirect: "manual",
          };
          // Give primary track 10s so cold Render.com responses finish on the first try instead of
          // aborting early and forcing a second cold round-trip via the proxy fallback.
          const attemptSignal = combineTimeoutSignal(undefined, i === 0 ? 10_000 : 6_000);
          if (attemptSignal) init.signal = attemptSignal;

          const res = await fetch(targetUrl, init);
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get("location");
            await res.body?.cancel().catch(() => {});
            if (loc) {
              const cdnUrl = new URL(loc, targetUrl).toString();
              if (cdnUrl.startsWith("https://") || cdnUrl.startsWith("http://")) {
                return { cdnUrl, audioType: audio };
              }
            }
            continue;
          }

          await res.body?.cancel().catch(() => {});
          if (res.ok || res.status === 206) {
            // Upstream serves video directly without redirect
            return { cdnUrl: null, audioType: audio };
          }

          // Only try the fallback audio track when the primary track is explicitly absent (400/404/410).
          // On transient 5xx/429 server overload, hitting the same upstream again only doubles wait time.
          if (res.status !== 400 && res.status !== 404 && res.status !== 410) {
            break;
          }
        } catch {
          // Do not burn another full timeout on the exact same unreachable/slow host
          break;
        }
      }
      return null;
    },
    {
      // Tightened to 12m fresh + 8m background SWR (20m max) so expiring signed CDN links are
      // never served beyond validity, while /api/yocinema/play + VideoPlayer also auto-refresh on 401/403/404/410.
      ttlMs: PLAY_URL_CACHE_TTLS.freshMs,
      staleTtlMs: PLAY_URL_CACHE_TTLS.staleMs,
      estimateBytes: (val) => {
        const item = val as ResolvedYocinemaPlayTarget | null;
        return item?.cdnUrl ? item.cdnUrl.length * 2 + 128 : 128;
      },
    },
  );

  // Never keep a failed null resolution cached
  if (!resolved) {
    playUrlCache.invalidate(key);
  }
  return resolved;
}

const YOCINEMA_WARMUP_INTERVAL_MS = 1000 * 60 * 6; // 6 min — keeps Render.com upstream awake & top movies hot
let lastYocinemaWarmupAt = 0;
let yocinemaWarmupInFlight = false;

/**
 * Non-blocking server background keep-alive & Hop-1 CDN redirect pre-warmer for featured/trending movies.
 * Prevents Render.com cold-start stalls (20–100s) and ensures top movies resolve in <1ms on Watch click.
 */
export function scheduleYocinemaWarmup(yocinemaIds: string[]): void {
  const isWorkersRuntime =
    typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
  if (isWorkersRuntime || process.env["VITEST"] || !yocinemaConfigured()) return;

  const now = Date.now();
  if (yocinemaWarmupInFlight || now - lastYocinemaWarmupAt < YOCINEMA_WARMUP_INTERVAL_MS) return;

  const uniqueIds = Array.from(
    new Set(yocinemaIds.map((id) => id.trim()).filter(Boolean)),
  ).slice(0, 8);
  if (uniqueIds.length === 0) return;

  lastYocinemaWarmupAt = now;
  yocinemaWarmupInFlight = true;

  void (async () => {
    try {
      // Bounded concurrency = 2 so we populate playUrlCache quickly without spiking upstream rate limits
      let cursor = 0;
      const worker = async () => {
        while (cursor < uniqueIds.length) {
          const id = uniqueIds[cursor++]!;
          await resolveYocinemaPlayRedirect({
            yocinemaId: id,
            audioType: "translated",
          }).catch(() => null);
        }
      };
      await Promise.all([worker(), worker()]);
    } finally {
      yocinemaWarmupInFlight = false;
    }
  })();
}

/** Fetches a protected YOCINEMA asset (image/media), attaching X-API-Key on the first hop and following 302/307 redirects cleanly. */
export async function fetchYocinemaAsset(
  apiPath: string,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
  method: "GET" | "HEAD" = "GET",
): Promise<Response> {
  if (EXTERNAL_MOVIE_APIS_DISCONNECTED) {
    return new Response(
      JSON.stringify({ ok: false, error: "YoCinema movie API is disconnected." }),
      { status: 410, headers: { "content-type": "application/json", "cache-control": "no-store" } },
    );
  }
  const origin = new URL(yocinemaBaseUrl()).origin;
  const targetUrl = apiPath.startsWith("http") ? apiPath : `${origin}${apiPath}`;
  const isPublic = apiPath.startsWith("/api/v1/movies/public/");

  const headers: Record<string, string> = { ...extraHeaders };
  if (!isPublic) {
    headers["X-API-Key"] = getApiKey();
  }

  // Always use GET on Hop 1 with redirect: "manual" because YOCINEMA API routes resolve
  // to CDN 302/307 redirects on GET, and we must strip X-API-Key before following CDN redirects.
  const firstInit: RequestInit = {
    method: "GET",
    headers,
    redirect: "manual",
  };
  if (signal) firstInit.signal = signal;
  const first = await fetch(targetUrl, firstInit);

  if (first.status >= 300 && first.status < 400) {
    const loc = first.headers.get("location");
    if (loc) {
      await first.body?.cancel().catch(() => {});
      const resolved = new URL(loc, targetUrl).toString();
      const followInit: RequestInit = {
        method,
        headers: extraHeaders,
        redirect: "follow",
      };
      if (signal) followInit.signal = signal;
      const second = await fetch(resolved, followInit);
      if (method === "HEAD" && (second.status === 405 || second.status === 501)) {
        await second.body?.cancel().catch(() => {});
        const rangeInit: RequestInit = {
          method: "GET",
          headers: { ...extraHeaders, Range: extraHeaders["Range"] || "bytes=0-0" },
          redirect: "follow",
        };
        if (signal) rangeInit.signal = signal;
        return fetch(resolved, rangeInit);
      }
      return second;
    }
  }
  return first;
}

/** Verifies live YOCINEMA API connectivity and key validity (without throwing). */
export async function checkYocinemaConnection(): Promise<{
  configured: boolean;
  reachable: boolean;
  authenticated: boolean;
  message: string;
  publicStats?: Awaited<ReturnType<typeof getPublicStats>>["stats"];
  rateLimit: typeof telemetry.rateLimit;
}> {
  if (EXTERNAL_MOVIE_APIS_DISCONNECTED) {
    const msg = "YoCinema movie API is disconnected.";
    telemetry.lastConnectionCheck = { ok: false, message: msg, checkedAt: new Date().toISOString() };
    return {
      configured: false,
      reachable: false,
      authenticated: false,
      message: msg,
      rateLimit: { ...telemetry.rateLimit },
    };
  }
  let publicStats: Awaited<ReturnType<typeof getPublicStats>>["stats"] | undefined;
  let reachable = false;
  try {
    const s = await getPublicStats();
    publicStats = s?.stats;
    reachable = true;
  } catch {
    reachable = false;
  }

  if (!yocinemaConfigured()) {
    const msg = "YOCINEMA_API_KEY is not configured in server environment secrets.";
    telemetry.lastConnectionCheck = { ok: false, message: msg, checkedAt: new Date().toISOString() };
    return {
      configured: false,
      reachable,
      authenticated: false,
      message: msg,
      ...(publicStats ? { publicStats } : {}),
      rateLimit: { ...telemetry.rateLimit },
    };
  }

  try {
    await getFacets({ bypassCache: true });
    const msg = "Connected and authenticated with YOCINEMA API";
    telemetry.lastConnectionCheck = { ok: true, message: msg, checkedAt: new Date().toISOString() };
    return {
      configured: true,
      reachable: true,
      authenticated: true,
      message: msg,
      ...(publicStats ? { publicStats } : {}),
      rateLimit: { ...telemetry.rateLimit },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Authentication failed";
    telemetry.lastConnectionCheck = { ok: false, message: msg, checkedAt: new Date().toISOString() };
    return {
      configured: true,
      reachable,
      authenticated: false,
      message: msg,
      ...(publicStats ? { publicStats } : {}),
      rateLimit: { ...telemetry.rateLimit },
    };
  }
}
