// Server-only Dedicated Bunny Stream Mirror service.
// Uses EXCLUSIVELY `BUNNY_MIRROR_*` environment variables (separate from primary `BUNNY_STREAM_*`)
// so translated catalog titles can be hosted & transcoded to fast adaptive HLS in a dedicated
// Bunny Stream library and automatically preferred during playback without proxying video bytes.
//
// SECURITY:
// - Never import in client bundles; never return BUNNY_MIRROR_API_KEY or BUNNY_MIRROR_TOKEN_AUTH_KEY.
// - Enforces strict public HTTPS URL validation (blocks loopback/private/link-local hosts) before
//   calling Bunny's server-side `/videos/fetch` API.
// - Database queries use parameterized Supabase client builders; table RLS restricts access to service_role.

import {
  buildBunnyEmbedPlaybackUrl,
  buildBunnySignedCdnUrl,
  getBunnyMirrorServerConfig,
  isValidBunnyLibraryId,
  isValidBunnyVideoId,
  normalizeBunnyCdnHostname,
} from "./bunny-stream.server";
import { executeDatabaseSql, getResolvedDatabaseUrl } from "./db.server";
import { getServerEnv } from "./env.server";
import { resolveServerSupabaseConfig } from "./supabase-url.server";

export type BunnyMirrorMediaType = "movie" | "episode";
export type BunnyMirrorStatus = "queued" | "processing" | "transcoding" | "ready" | "failed";

export type BunnyMirrorRecord = {
  id: string;
  external_id: string;
  media_type: BunnyMirrorMediaType;
  title: string;
  series_title: string | null;
  season_number: number | null;
  episode_number: number | null;
  vj_name: string | null;
  poster_url: string | null;
  bunny_library_id: string;
  bunny_video_id: string;
  bunny_cdn_hostname: string | null;
  status: BunnyMirrorStatus;
  encode_progress: number;
  duration_seconds: number | null;
  available_resolutions: string | null;
  source_url_host: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type BunnyMirrorPlaybackResolution = {
  provider: "bunny";
  url: string;
  embedUrl: string | null;
  fallbackUrl: string | null;
  bunnyLibraryId: string;
  bunnyVideoId: string;
  cdnDomain: string | null;
  videoFormat: "hls" | "unknown";
  isHls: boolean;
  preconnectOrigin: string;
};

export type BunnyMirrorConnectionStatus = {
  configured: boolean;
  libraryId: string | null;
  cdnHostname: string | null;
  tokenAuthEnabled: boolean;
  reachable: boolean;
  libraryVideoCount: number | null;
  message: string;
};

export const BUNNY_STREAM_MIRRORS_SETUP_SQL = `
CREATE TABLE IF NOT EXISTS public.bunny_stream_mirrors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('movie', 'episode')),
  title text NOT NULL,
  series_title text NULL,
  season_number integer NULL,
  episode_number integer NULL,
  vj_name text NULL,
  poster_url text NULL,
  bunny_library_id text NOT NULL,
  bunny_video_id text NOT NULL,
  bunny_cdn_hostname text NULL,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('queued', 'processing', 'transcoding', 'ready', 'failed')),
  encode_progress integer NOT NULL DEFAULT 0,
  duration_seconds integer NULL,
  available_resolutions text NULL,
  source_url_host text NULL,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (external_id, media_type)
);
CREATE INDEX IF NOT EXISTS bunny_stream_mirrors_status_idx
  ON public.bunny_stream_mirrors (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS bunny_stream_mirrors_video_idx
  ON public.bunny_stream_mirrors (bunny_library_id, bunny_video_id);
ALTER TABLE public.bunny_stream_mirrors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bunny_stream_mirrors FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.bunny_stream_mirrors TO service_role;
`;

const CACHE_TTL_MS = 2 * 60_000; // 2m positive & negative lookup cache (invalidated on admin writes)
const LOOKUP_TIMEOUT_MS = 900;
const BUNNY_API_TIMEOUT_MS = 12_000;
const MAX_CACHE_ENTRIES = 5_000;

type CacheEntry = {
  record: BunnyMirrorRecord | null;
  expiresAtMs: number;
};

const globalMirrorState = globalThis as unknown as {
  __msBunnyMirrorCache?: Map<string, CacheEntry>;
  __msBunnyMirrorBootstrapPromise?: Promise<boolean> | null;
  __msBunnyMirrorDbUnavailableUntilMs?: number;
};

function getCache(): Map<string, CacheEntry> {
  if (!globalMirrorState.__msBunnyMirrorCache) {
    globalMirrorState.__msBunnyMirrorCache = new Map();
  }
  const map = globalMirrorState.__msBunnyMirrorCache;
  if (map.size > MAX_CACHE_ENTRIES) {
    let drop = Math.floor(MAX_CACHE_ENTRIES * 0.2);
    for (const k of map.keys()) {
      map.delete(k);
      if (--drop <= 0) break;
    }
  }
  return map;
}

function cacheKey(externalId: string, mediaType: BunnyMirrorMediaType): string {
  return `${mediaType}:${externalId.trim()}`;
}

export function invalidateBunnyMirrorCache(externalId?: string, mediaType?: BunnyMirrorMediaType): void {
  const cache = getCache();
  if (externalId && mediaType) {
    cache.delete(cacheKey(externalId, mediaType));
    return;
  }
  cache.clear();
}

function isDbEnabled(): boolean {
  if (typeof process !== "undefined" && process.env["VITEST"]) return false;
  if ((globalMirrorState.__msBunnyMirrorDbUnavailableUntilMs ?? 0) > Date.now()) return false;
  const supa = resolveServerSupabaseConfig();
  return Boolean(supa?.url && supa?.serviceRoleKey);
}

function markDbTemporarilyUnavailable(err: unknown): void {
  const msg =
    err && typeof err === "object" && "message" in err ? String((err as { message?: unknown }).message) : "";
  const code =
    err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
  if (
    code === "42P01" ||
    code === "PGRST205" ||
    /does not exist|Could not find the table|fetch failed|ECONNREFUSED/i.test(msg)
  ) {
    globalMirrorState.__msBunnyMirrorDbUnavailableUntilMs = Date.now() + 60_000;
  }
}

async function ensureMirrorTable(): Promise<boolean> {
  if (!isDbEnabled()) return false;
  if (globalMirrorState.__msBunnyMirrorBootstrapPromise) {
    return globalMirrorState.__msBunnyMirrorBootstrapPromise;
  }
  globalMirrorState.__msBunnyMirrorBootstrapPromise = (async () => {
    try {
      if (getResolvedDatabaseUrl()) {
        await executeDatabaseSql(BUNNY_STREAM_MIRRORS_SETUP_SQL);
      }
      return true;
    } catch {
      return true;
    }
  })();
  return globalMirrorState.__msBunnyMirrorBootstrapPromise;
}

type MirrorTableClient = {
  from: (table: "bunny_stream_mirrors") => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        eq: (col2: string, val2: string) => {
          maybeSingle: () => Promise<{ data: BunnyMirrorRecord | null; error: { message?: string; code?: string } | null }>;
        };
        order: (col: string, opts: { ascending: boolean }) => {
          limit: (n: number) => Promise<{ data: BunnyMirrorRecord[] | null; error: { message?: string; code?: string } | null }>;
        };
      };
      in: (col: string, vals: string[]) => {
        order: (col: string, opts: { ascending: boolean }) => {
          limit: (n: number) => Promise<{ data: BunnyMirrorRecord[] | null; error: { message?: string; code?: string } | null }>;
        };
      };
      order: (col: string, opts: { ascending: boolean }) => {
        limit: (n: number) => Promise<{ data: BunnyMirrorRecord[] | null; error: { message?: string; code?: string } | null }>;
      };
    };
    upsert: (
      row: Record<string, unknown>,
      opts: { onConflict: string },
    ) => {
      select: (cols: string) => {
        single: () => Promise<{ data: BunnyMirrorRecord | null; error: { message?: string; code?: string } | null }>;
      };
    };
    update: (patch: Record<string, unknown>) => {
      eq: (col: string, val: string) => {
        eq: (col2: string, val2: string) => Promise<{ error: { message?: string; code?: string } | null }>;
      };
    };
    delete: () => {
      eq: (col: string, val: string) => {
        eq: (col2: string, val2: string) => Promise<{ error: { message?: string; code?: string } | null }>;
      };
    };
  };
};

async function getMirrorTableClient(): Promise<MirrorTableClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as MirrorTableClient;
}

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  // IPv4 private / loopback / link-local / CGNAT / metadata checks
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 ULA / link-local
  if (host.includes(":") && (/^(fc|fd|fe[89ab]|::1|::ffff:127\.|::ffff:10\.|::ffff:169\.254\.)/i.test(host))) {
    return true;
  }
  return false;
}

/**
 * Validates that a remote video URL passed to Bunny's `/videos/fetch` API is a strict public HTTPS URL
 * and never targets localhost, link-local metadata, or private network ranges.
 */
export function validateSafeMirrorFetchUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrDisallowedHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Maps Bunny Stream numeric status codes to our mirror status enum.
 * Bunny codes: 0=created, 1=uploaded, 2=processing, 3=transcoding, 4=finished, 5=error, 6=upload-failed.
 */
export function mapBunnyNumericStatus(
  statusCode: number | undefined,
  availableResolutions?: string | null,
): BunnyMirrorStatus {
  const hasResolutions = Boolean(availableResolutions && availableResolutions.trim().length > 0);
  if (statusCode === 4 || (statusCode === 3 && hasResolutions)) return "ready";
  if (statusCode === 3) return "transcoding";
  if (statusCode === 1 || statusCode === 2) return "processing";
  if (statusCode === 5 || statusCode === 6) return "failed";
  return "queued";
}

/**
 * Fast, RAM-cached lookup for a `ready` Bunny Stream mirror for a translated movie or episode.
 * Never throws or blocks playback — returns `null` cleanly if not mirrored or DB is unavailable.
 */
export async function lookupReadyBunnyMirror(
  externalId: string | null | undefined,
  mediaType: BunnyMirrorMediaType,
): Promise<BunnyMirrorRecord | null> {
  const cleanId = externalId?.trim();
  if (!cleanId) return null;

  const key = cacheKey(cleanId, mediaType);
  const now = Date.now();
  const cached = getCache().get(key);
  if (cached && cached.expiresAtMs > now) {
    return cached.record && cached.record.status === "ready" ? cached.record : null;
  }

  if (!isDbEnabled()) return null;

  try {
    await ensureMirrorTable();
    const client = await getMirrorTableClient();
    const queryPromise = client
      .from("bunny_stream_mirrors")
      .select("*")
      .eq("external_id", cleanId)
      .eq("media_type", mediaType)
      .maybeSingle();

    const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) =>
      setTimeout(() => resolve({ data: null, error: { message: "lookup timeout" } }), LOOKUP_TIMEOUT_MS),
    );

    const { data, error } = await Promise.race([queryPromise, timeoutPromise]);
    if (error) {
      if (error.message !== "lookup timeout") {
        markDbTemporarilyUnavailable(error);
      }
      return null;
    }

    getCache().set(key, { record: data ?? null, expiresAtMs: now + CACHE_TTL_MS });
    return data && data.status === "ready" ? data : null;
  } catch (err) {
    markDbTemporarilyUnavailable(err);
    return null;
  }
}

/**
 * Builds the playback response for a `ready` Bunny Stream mirror row.
 * Prefers direct Bunny Stream adaptive HLS (`playlist.m3u8`) when a Pull Zone CDN hostname is known
 * so the app's native VideoPlayer delivers ~1-2s startup + full Picture-in-Picture support;
 * falls back cleanly to Bunny Media Player embed if only the library ID is configured.
 */
export function buildBunnyMirrorPlayback(
  record: Pick<BunnyMirrorRecord, "bunny_library_id" | "bunny_video_id" | "bunny_cdn_hostname">,
  options: {
    expiresUnixSec: number;
    resumeSeconds?: number;
    env?: Record<string, string | undefined>;
  },
): BunnyMirrorPlaybackResolution | null {
  if (!isValidBunnyLibraryId(record.bunny_library_id) || !isValidBunnyVideoId(record.bunny_video_id)) {
    return null;
  }

  const mirrorCfg = getBunnyMirrorServerConfig(options.env);
  const effectiveCdn =
    normalizeBunnyCdnHostname(record.bunny_cdn_hostname) ?? mirrorCfg.cdnHostname;
  // Only apply BUNNY_MIRROR_TOKEN_AUTH_KEY if this record belongs to the configured mirror library
  const tokenAuthKey =
    mirrorCfg.tokenAuthKey && (!mirrorCfg.libraryId || mirrorCfg.libraryId === record.bunny_library_id)
      ? mirrorCfg.tokenAuthKey
      : null;

  const embedFallback = buildBunnyEmbedPlaybackUrl({
    libraryId: record.bunny_library_id,
    videoId: record.bunny_video_id,
    tokenAuthKey,
    expiresUnixSec: options.expiresUnixSec,
    ...(options.resumeSeconds !== undefined ? { resumeSeconds: options.resumeSeconds } : {}),
    autoplay: true,
    preload: true,
    responsive: true,
  });

  if (effectiveCdn) {
    const hlsUrl = buildBunnySignedCdnUrl({
      cdnHostname: effectiveCdn,
      videoId: record.bunny_video_id,
      fileName: "playlist.m3u8",
      tokenAuthKey,
      expiresUnixSec: options.expiresUnixSec,
    });
    if (hlsUrl) {
      return {
        provider: "bunny",
        url: hlsUrl,
        embedUrl: null,
        fallbackUrl: null,
        bunnyLibraryId: record.bunny_library_id,
        bunnyVideoId: record.bunny_video_id,
        cdnDomain: effectiveCdn,
        videoFormat: "hls",
        isHls: true,
        preconnectOrigin: `https://${effectiveCdn}`,
      };
    }
  }

  return {
    provider: "bunny",
    url: embedFallback,
    embedUrl: embedFallback,
    fallbackUrl: null,
    bunnyLibraryId: record.bunny_library_id,
    bunnyVideoId: record.bunny_video_id,
    cdnDomain: "player.mediadelivery.net",
    videoFormat: "unknown",
    isHls: false,
    preconnectOrigin: "https://player.mediadelivery.net",
  };
}

/** Lists all stored Bunny mirror rows (up to `limit`) for the admin migration dashboard. */
export async function listAllBunnyMirrors(limit = 3000): Promise<BunnyMirrorRecord[]> {
  if (!isDbEnabled()) return [];
  try {
    await ensureMirrorTable();
    const client = await getMirrorTableClient();
    const { data, error } = await client
      .from("bunny_stream_mirrors")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) {
      markDbTemporarilyUnavailable(error);
      return [];
    }
    return data ?? [];
  } catch (err) {
    markDbTemporarilyUnavailable(err);
    return [];
  }
}

/** Tests live API connectivity to the dedicated BUNNY_MIRROR_* Bunny Stream library. */
export async function testBunnyMirrorConnection(): Promise<BunnyMirrorConnectionStatus> {
  const cfg = getBunnyMirrorServerConfig();
  if (!cfg.configured || !cfg.libraryId || !cfg.apiKey) {
    return {
      configured: false,
      libraryId: cfg.libraryId,
      cdnHostname: cfg.cdnHostname,
      tokenAuthEnabled: Boolean(cfg.tokenAuthKey),
      reachable: false,
      libraryVideoCount: null,
      message:
        "Add BUNNY_MIRROR_LIBRARY_ID, BUNNY_MIRROR_API_KEY, and BUNNY_MIRROR_CDN_HOSTNAME in server environment secrets to connect your dedicated Bunny Stream library.",
    };
  }

  try {
    const res = await fetch(
      `https://video.bunnycdn.com/library/${encodeURIComponent(cfg.libraryId)}/videos?page=1&itemsPerPage=1`,
      {
        headers: {
          AccessKey: cfg.apiKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(BUNNY_API_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      return {
        configured: true,
        libraryId: cfg.libraryId,
        cdnHostname: cfg.cdnHostname,
        tokenAuthEnabled: Boolean(cfg.tokenAuthKey),
        reachable: false,
        libraryVideoCount: null,
        message:
          res.status === 401 || res.status === 403
            ? `Bunny Stream rejected the API key (HTTP ${res.status}). Check BUNNY_MIRROR_API_KEY and BUNNY_MIRROR_LIBRARY_ID.`
            : `Bunny Stream returned HTTP ${res.status} for library ${cfg.libraryId}.`,
      };
    }
    const payload = (await res.json()) as { totalItems?: number };
    const count = typeof payload.totalItems === "number" ? payload.totalItems : null;
    return {
      configured: true,
      libraryId: cfg.libraryId,
      cdnHostname: cfg.cdnHostname,
      tokenAuthEnabled: Boolean(cfg.tokenAuthKey),
      reachable: true,
      libraryVideoCount: count,
      message: cfg.cdnHostname
        ? `Connected to dedicated Bunny Stream library #${cfg.libraryId} (${count ?? 0} videos, HLS CDN ${cfg.cdnHostname}).`
        : `Connected to library #${cfg.libraryId} (${count ?? 0} videos). Add BUNNY_MIRROR_CDN_HOSTNAME for direct HLS playback with PiP.`,
    };
  } catch (err) {
    return {
      configured: true,
      libraryId: cfg.libraryId,
      cdnHostname: cfg.cdnHostname,
      tokenAuthEnabled: Boolean(cfg.tokenAuthKey),
      reachable: false,
      libraryVideoCount: null,
      message: err instanceof Error ? `Connection error: ${err.message}` : "Could not reach Bunny Stream API.",
    };
  }
}

/**
 * Triggers a server-to-server Bunny Stream remote fetch (`/videos/fetch`) into the dedicated
 * BUNNY_MIRROR_* library so Bunny pulls and transcodes the video directly to adaptive HLS.
 */
export async function enqueueRemoteFetchToBunnyMirror(params: {
  externalId: string;
  mediaType: BunnyMirrorMediaType;
  title: string;
  seriesTitle?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  vjName?: string | null;
  posterUrl?: string | null;
  sourceUrl: string;
}): Promise<BunnyMirrorRecord> {
  const cfg = getBunnyMirrorServerConfig();
  if (!cfg.configured || !cfg.libraryId || !cfg.apiKey) {
    throw new Error(
      "Dedicated Bunny Stream library is not configured. Set BUNNY_MIRROR_LIBRARY_ID and BUNNY_MIRROR_API_KEY in server secrets.",
    );
  }

  const safeUrl = validateSafeMirrorFetchUrl(params.sourceUrl);
  if (!safeUrl) {
    throw new Error("Source stream URL is missing or not a valid public HTTPS video link.");
  }

  const displayTitle =
    params.mediaType === "episode" && params.seriesTitle
      ? `${params.seriesTitle} S${String(params.seasonNumber ?? 1).padStart(2, "0")}E${String(params.episodeNumber ?? 1).padStart(2, "0")} - ${params.title}`
      : params.title;

  const res = await fetch(
    `https://video.bunnycdn.com/library/${encodeURIComponent(cfg.libraryId)}/videos/fetch`,
    {
      method: "POST",
      headers: {
        AccessKey: cfg.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        url: safeUrl,
        title: displayTitle.slice(0, 180),
      }),
      signal: AbortSignal.timeout(BUNNY_API_TIMEOUT_MS),
    },
  );

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Bunny Stream rejected the transfer (HTTP ${res.status}).`);
  }

  let videoId: string | undefined;
  try {
    const parsed = JSON.parse(rawText) as { id?: string; guid?: string; videoId?: string };
    videoId = parsed.id ?? parsed.guid ?? parsed.videoId;
  } catch {
    videoId = undefined;
  }

  if (!videoId || !isValidBunnyVideoId(videoId)) {
    throw new Error("Bunny Stream accepted the transfer but did not return a valid video ID.");
  }

  const sourceHost = new URL(safeUrl).hostname;
  return upsertBunnyMirrorRecord({
    external_id: params.externalId.trim(),
    media_type: params.mediaType,
    title: params.title.trim(),
    series_title: params.seriesTitle ?? null,
    season_number: params.seasonNumber ?? null,
    episode_number: params.episodeNumber ?? null,
    vj_name: params.vjName ?? null,
    poster_url: params.posterUrl ?? null,
    bunny_library_id: cfg.libraryId,
    bunny_video_id: videoId.trim(),
    bunny_cdn_hostname: cfg.cdnHostname,
    status: "processing",
    encode_progress: 0,
    duration_seconds: null,
    available_resolutions: null,
    source_url_host: sourceHost,
    last_error: null,
  });
}

/** Links an existing video already uploaded to the dedicated Bunny Stream library. */
export async function linkManualBunnyMirrorRecord(params: {
  externalId: string;
  mediaType: BunnyMirrorMediaType;
  title: string;
  seriesTitle?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  vjName?: string | null;
  posterUrl?: string | null;
  bunnyVideoId: string;
  bunnyLibraryId?: string | null;
  bunnyCdnHostname?: string | null;
}): Promise<BunnyMirrorRecord> {
  const cfg = getBunnyMirrorServerConfig();
  const libraryId = params.bunnyLibraryId?.trim() || cfg.libraryId;
  if (!libraryId || !isValidBunnyLibraryId(libraryId)) {
    throw new Error("A valid Bunny Library ID is required (set BUNNY_MIRROR_LIBRARY_ID or enter it explicitly).");
  }
  const videoId = params.bunnyVideoId.trim();
  if (!isValidBunnyVideoId(videoId)) {
    throw new Error("Invalid Bunny Video ID format.");
  }

  const cdnHostname = normalizeBunnyCdnHostname(params.bunnyCdnHostname) ?? cfg.cdnHostname;
  let status: BunnyMirrorStatus = "ready";
  let encodeProgress = 100;
  let durationSeconds: number | null = null;
  let availableResolutions: string | null = null;
  let lastError: string | null = null;

  // Verify live encoding status if API key matches this dedicated library
  if (cfg.apiKey && cfg.libraryId === libraryId) {
    try {
      const apiRes = await fetch(
        `https://video.bunnycdn.com/library/${encodeURIComponent(libraryId)}/videos/${encodeURIComponent(videoId)}`,
        {
          headers: { AccessKey: cfg.apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(8_000),
        },
      );
      if (apiRes.status === 404) {
        throw new Error(`Video ID "${videoId}" was not found in Bunny Stream library #${libraryId}.`);
      }
      if (apiRes.ok) {
        const v = (await apiRes.json()) as {
          status?: number;
          encodeProgress?: number;
          length?: number;
          availableResolutions?: string;
        };
        status = mapBunnyNumericStatus(v.status, v.availableResolutions);
        encodeProgress = typeof v.encodeProgress === "number" ? Math.round(v.encodeProgress) : status === "ready" ? 100 : 0;
        durationSeconds = typeof v.length === "number" && v.length > 0 ? Math.round(v.length) : null;
        availableResolutions = v.availableResolutions?.trim() || null;
        lastError = status === "failed" ? "Bunny Stream reported an encoding error." : null;
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("was not found")) {
        throw err;
      }
      // Keep optimistic ready status if Bunny status check timed out
    }
  }

  return upsertBunnyMirrorRecord({
    external_id: params.externalId.trim(),
    media_type: params.mediaType,
    title: params.title.trim(),
    series_title: params.seriesTitle ?? null,
    season_number: params.seasonNumber ?? null,
    episode_number: params.episodeNumber ?? null,
    vj_name: params.vjName ?? null,
    poster_url: params.posterUrl ?? null,
    bunny_library_id: libraryId,
    bunny_video_id: videoId,
    bunny_cdn_hostname: cdnHostname,
    status,
    encode_progress: encodeProgress,
    duration_seconds: durationSeconds,
    available_resolutions: availableResolutions,
    source_url_host: "manual-link",
    last_error: lastError,
  });
}

async function upsertBunnyMirrorRecord(row: {
  external_id: string;
  media_type: BunnyMirrorMediaType;
  title: string;
  series_title: string | null;
  season_number: number | null;
  episode_number: number | null;
  vj_name: string | null;
  poster_url: string | null;
  bunny_library_id: string;
  bunny_video_id: string;
  bunny_cdn_hostname: string | null;
  status: BunnyMirrorStatus;
  encode_progress: number;
  duration_seconds: number | null;
  available_resolutions: string | null;
  source_url_host: string | null;
  last_error: string | null;
}): Promise<BunnyMirrorRecord> {
  await ensureMirrorTable();
  const client = await getMirrorTableClient();
  const payload = {
    ...row,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await client
    .from("bunny_stream_mirrors")
    .upsert(payload, { onConflict: "external_id,media_type" })
    .select("*")
    .single();
  if (error || !data) {
    throw new Error(error?.message || "Failed to save Bunny Stream mirror mapping in database.");
  }
  getCache().set(cacheKey(data.external_id, data.media_type), {
    record: data,
    expiresAtMs: Date.now() + CACHE_TTL_MS,
  });
  return data;
}

/**
 * Refreshes encoding status from Bunny Stream API for queued/processing/transcoding mirror rows
 * so finished HLS videos immediately go live for viewers.
 */
export async function syncPendingBunnyMirrorStatuses(limit = 25): Promise<{
  checked: number;
  ready: number;
  processing: number;
  failed: number;
}> {
  const cfg = getBunnyMirrorServerConfig();
  if (!cfg.configured || !cfg.libraryId || !cfg.apiKey) {
    throw new Error("Dedicated Bunny Stream library credentials are not configured.");
  }

  await ensureMirrorTable();
  const client = await getMirrorTableClient();
  const { data: rows, error } = await client
    .from("bunny_stream_mirrors")
    .select("*")
    .in("status", ["queued", "processing", "transcoding"])
    .order("updated_at", { ascending: true })
    .limit(Math.min(Math.max(1, limit), 50));

  if (error) {
    throw new Error(error.message || "Failed to load pending Bunny Stream mirror jobs.");
  }

  let checked = 0;
  let ready = 0;
  let processing = 0;
  let failed = 0;

  for (const row of rows ?? []) {
    if (row.bunny_library_id !== cfg.libraryId) continue;
    checked += 1;
    try {
      const apiRes = await fetch(
        `https://video.bunnycdn.com/library/${encodeURIComponent(cfg.libraryId)}/videos/${encodeURIComponent(row.bunny_video_id)}`,
        {
          headers: { AccessKey: cfg.apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(8_000),
        },
      );
      if (!apiRes.ok) {
        if (apiRes.status === 404) {
          failed += 1;
          await client
            .from("bunny_stream_mirrors")
            .update({
              status: "failed",
              last_error: "Video no longer exists in Bunny Stream library (404).",
              updated_at: new Date().toISOString(),
            })
            .eq("external_id", row.external_id)
            .eq("media_type", row.media_type);
          invalidateBunnyMirrorCache(row.external_id, row.media_type);
        }
        continue;
      }
      const v = (await apiRes.json()) as {
        status?: number;
        encodeProgress?: number;
        length?: number;
        availableResolutions?: string;
      };
      const nextStatus = mapBunnyNumericStatus(v.status, v.availableResolutions);
      const nextProgress =
        typeof v.encodeProgress === "number" ? Math.round(v.encodeProgress) : nextStatus === "ready" ? 100 : row.encode_progress;
      const nextDuration = typeof v.length === "number" && v.length > 0 ? Math.round(v.length) : row.duration_seconds;
      const nextResolutions = v.availableResolutions?.trim() || row.available_resolutions;

      await client
        .from("bunny_stream_mirrors")
        .update({
          status: nextStatus,
          encode_progress: nextProgress,
          duration_seconds: nextDuration,
          available_resolutions: nextResolutions,
          bunny_cdn_hostname: row.bunny_cdn_hostname ?? cfg.cdnHostname,
          last_error: nextStatus === "failed" ? "Bunny Stream failed to fetch or encode this source." : null,
          updated_at: new Date().toISOString(),
        })
        .eq("external_id", row.external_id)
        .eq("media_type", row.media_type);

      invalidateBunnyMirrorCache(row.external_id, row.media_type);

      if (nextStatus === "ready") ready += 1;
      else if (nextStatus === "failed") failed += 1;
      else processing += 1;
    } catch {
      processing += 1;
    }
  }

  return { checked, ready, processing, failed };
}

/** Removes a Bunny Stream mirror mapping (and optionally deletes the video in the dedicated Bunny library). */
export async function deleteBunnyMirrorRecord(params: {
  externalId: string;
  mediaType: BunnyMirrorMediaType;
  deleteFromBunny?: boolean;
}): Promise<void> {
  await ensureMirrorTable();
  const client = await getMirrorTableClient();

  if (params.deleteFromBunny) {
    const cfg = getBunnyMirrorServerConfig();
    const { data: existing } = await client
      .from("bunny_stream_mirrors")
      .select("*")
      .eq("external_id", params.externalId.trim())
      .eq("media_type", params.mediaType)
      .maybeSingle();

    if (
      existing &&
      cfg.configured &&
      cfg.libraryId &&
      cfg.apiKey &&
      existing.bunny_library_id === cfg.libraryId &&
      isValidBunnyVideoId(existing.bunny_video_id)
    ) {
      await fetch(
        `https://video.bunnycdn.com/library/${encodeURIComponent(cfg.libraryId)}/videos/${encodeURIComponent(existing.bunny_video_id)}`,
        {
          method: "DELETE",
          headers: { AccessKey: cfg.apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(8_000),
        },
      ).catch(() => {});
    }
  }

  const { error } = await client
    .from("bunny_stream_mirrors")
    .delete()
    .eq("external_id", params.externalId.trim())
    .eq("media_type", params.mediaType);

  if (error) {
    throw new Error(error.message || "Failed to delete Bunny Stream mirror mapping.");
  }

  invalidateBunnyMirrorCache(params.externalId, params.mediaType);
}

// =============================================================================
// Automatic Background Mirroring Engine (zero manual selection required)
// =============================================================================

export type BunnyMirrorAutoTickResult = {
  ok: boolean;
  skippedReason?: string;
  trigger: "boot" | "scheduled" | "cron" | "manual";
  syncedChecked: number;
  syncedReady: number;
  activeEncodingCount: number;
  enqueuedCount: number;
  failedCount: number;
  remainingEstimate: number;
  finishedAt: string;
};

export type BunnyMirrorAutoStatus = {
  enabled: boolean;
  paused: boolean;
  configured: boolean;
  schedulerRunning: boolean;
  runningNow: boolean;
  intervalSeconds: number;
  maxConcurrent: number;
  lastRunAt: string | null;
  lastResult: BunnyMirrorAutoTickResult | null;
  totalAutoEnqueued: number;
};

const FAILED_RETRY_COOLDOWN_MS = 6 * 60 * 60_000; // Wait 6h before auto-retrying a failed source
const AUTO_GLOBAL = globalThis as unknown as {
  __msBunnyMirrorAutoPaused?: boolean;
  __msBunnyMirrorAutoSchedulerStarted?: boolean;
  __msBunnyMirrorAutoInFlight?: Promise<BunnyMirrorAutoTickResult> | null;
  __msBunnyMirrorAutoLastRunAt?: string | null;
  __msBunnyMirrorAutoLastResult?: BunnyMirrorAutoTickResult | null;
  __msBunnyMirrorAutoTotalEnqueued?: number;
  __msBunnyMirrorInFlightIds?: Set<string>;
};

function getInFlightAutoIds(): Set<string> {
  if (!AUTO_GLOBAL.__msBunnyMirrorInFlightIds) {
    AUTO_GLOBAL.__msBunnyMirrorInFlightIds = new Set();
  }
  return AUTO_GLOBAL.__msBunnyMirrorInFlightIds;
}

/** Parses automatic mirroring settings from server env vars (automatic ON by default when library is configured). */
export function getBunnyMirrorAutoSettings(
  env: Record<string, string | undefined> = process.env,
): {
  enabledByEnv: boolean;
  maxConcurrent: number;
  intervalSeconds: number;
  batchSize: number;
} {
  const rawEnabled = getServerEnv("BUNNY_MIRROR_AUTO_ENABLED", env)?.trim().toLowerCase();
  const enabledByEnv = rawEnabled !== "false" && rawEnabled !== "0" && rawEnabled !== "off";

  const rawConc = Number(getServerEnv("BUNNY_MIRROR_MAX_CONCURRENT", env));
  const maxConcurrent =
    Number.isFinite(rawConc) && rawConc >= 1 ? Math.min(15, Math.floor(rawConc)) : 6;

  const rawInterval = Number(getServerEnv("BUNNY_MIRROR_INTERVAL_SECONDS", env));
  const intervalSeconds =
    Number.isFinite(rawInterval) && rawInterval >= 30
      ? Math.min(900, Math.floor(rawInterval))
      : 90;

  const batchSize = Math.min(10, Math.max(1, maxConcurrent));
  return { enabledByEnv, maxConcurrent, intervalSeconds, batchSize };
}

export function isBunnyMirrorAutoEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const cfg = getBunnyMirrorServerConfig(env);
  if (!cfg.configured) return false;
  if (AUTO_GLOBAL.__msBunnyMirrorAutoPaused === true) return false;
  return getBunnyMirrorAutoSettings(env).enabledByEnv;
}

export function setBunnyMirrorAutoPaused(paused: boolean): BunnyMirrorAutoStatus {
  AUTO_GLOBAL.__msBunnyMirrorAutoPaused = paused;
  return getBunnyMirrorAutoStatus();
}

export function getBunnyMirrorAutoStatus(
  env: Record<string, string | undefined> = process.env,
): BunnyMirrorAutoStatus {
  const cfg = getBunnyMirrorServerConfig(env);
  const settings = getBunnyMirrorAutoSettings(env);
  const paused = AUTO_GLOBAL.__msBunnyMirrorAutoPaused === true;
  return {
    enabled: cfg.configured && settings.enabledByEnv && !paused,
    paused,
    configured: cfg.configured,
    schedulerRunning: Boolean(AUTO_GLOBAL.__msBunnyMirrorAutoSchedulerStarted),
    runningNow: Boolean(AUTO_GLOBAL.__msBunnyMirrorAutoInFlight),
    intervalSeconds: settings.intervalSeconds,
    maxConcurrent: settings.maxConcurrent,
    lastRunAt: AUTO_GLOBAL.__msBunnyMirrorAutoLastRunAt ?? null,
    lastResult: AUTO_GLOBAL.__msBunnyMirrorAutoLastResult ?? null,
    totalAutoEnqueued: AUTO_GLOBAL.__msBunnyMirrorAutoTotalEnqueued ?? 0,
  };
}

function isRowActiveEncoding(row: Pick<BunnyMirrorRecord, "status">): boolean {
  return row.status === "queued" || row.status === "processing" || row.status === "transcoding";
}

function isRowEligibleForAutoSkip(row: BunnyMirrorRecord, nowMs: number): boolean {
  if (row.status === "ready" || isRowActiveEncoding(row)) return true;
  if (row.status === "failed") {
    const updatedMs = Date.parse(row.updated_at);
    if (Number.isFinite(updatedMs) && nowMs - updatedMs < FAILED_RETRY_COOLDOWN_MS) {
      return true;
    }
  }
  return false;
}

/**
 * Runs one bounded, single-flight automatic mirroring cycle:
 * 1. Refreshes encoding status for in-progress Bunny Stream jobs so completed HLS videos go live.
 * 2. Fills any open concurrency slots with the next un-mirrored movies (then episodes) automatically.
 */
export async function runBunnyMirrorAutoTick(options?: {
  trigger?: "boot" | "scheduled" | "cron" | "manual";
  maxBatch?: number;
}): Promise<BunnyMirrorAutoTickResult> {
  const trigger = options?.trigger ?? "scheduled";
  const cfg = getBunnyMirrorServerConfig();
  const settings = getBunnyMirrorAutoSettings();

  if (!cfg.configured) {
    return {
      ok: false,
      skippedReason: "Dedicated Bunny Stream library secrets are not configured.",
      trigger,
      syncedChecked: 0,
      syncedReady: 0,
      activeEncodingCount: 0,
      enqueuedCount: 0,
      failedCount: 0,
      remainingEstimate: 0,
      finishedAt: new Date().toISOString(),
    };
  }

  if (trigger !== "manual" && !isBunnyMirrorAutoEnabled()) {
    return {
      ok: true,
      skippedReason: "Automatic mirroring is paused or disabled.",
      trigger,
      syncedChecked: 0,
      syncedReady: 0,
      activeEncodingCount: 0,
      enqueuedCount: 0,
      failedCount: 0,
      remainingEstimate: 0,
      finishedAt: new Date().toISOString(),
    };
  }

  if (AUTO_GLOBAL.__msBunnyMirrorAutoInFlight) {
    return AUTO_GLOBAL.__msBunnyMirrorAutoInFlight;
  }

  const runPromise = (async (): Promise<BunnyMirrorAutoTickResult> => {
    let syncedChecked = 0;
    let syncedReady = 0;
    let enqueuedCount = 0;
    let failedCount = 0;

    try {
      const syncRes = await syncPendingBunnyMirrorStatuses(25).catch(() => ({
        checked: 0,
        ready: 0,
        processing: 0,
        failed: 0,
      }));
      syncedChecked = syncRes.checked;
      syncedReady = syncRes.ready;

      const [{ getSoftwatchCatalogForMirror, resolveSoftwatchBackupPlayUrl }, { isSafeMunowatchMediaUrl }] =
        await Promise.all([import("./softwatch-backup.server"), import("./munowatch.server")]);

      const [catalog, existingRows] = await Promise.all([
        getSoftwatchCatalogForMirror(isSafeMunowatchMediaUrl),
        listAllBunnyMirrors(5000),
      ]);

      const nowMs = Date.now();
      const rowByKey = new Map<string, BunnyMirrorRecord>();
      let activeEncodingCount = 0;
      for (const row of existingRows) {
        rowByKey.set(cacheKey(row.external_id, row.media_type), row);
        if (isRowActiveEncoding(row)) activeEncodingCount += 1;
      }

      const inFlightIds = getInFlightAutoIds();
      const candidates = catalog.filter((entry) => {
        const key = cacheKey(entry.externalId, entry.mediaType);
        if (inFlightIds.has(key)) return false;
        const existing = rowByKey.get(key);
        if (existing && isRowEligibleForAutoSkip(existing, nowMs)) return false;
        return true;
      });

      // Movies first (newest numeric IDs / latest additions first), then series episodes
      candidates.sort((a, b) => {
        if (a.mediaType !== b.mediaType) return a.mediaType === "movie" ? -1 : 1;
        const aNum = Number(a.externalId);
        const bNum = Number(b.externalId);
        if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) {
          return bNum - aNum;
        }
        return a.title.localeCompare(b.title);
      });

      const requestedBatch =
        typeof options?.maxBatch === "number" && options.maxBatch >= 1
          ? Math.min(10, Math.floor(options.maxBatch))
          : settings.batchSize;
      const openSlots = Math.max(0, settings.maxConcurrent - activeEncodingCount);
      const toProcess = candidates.slice(0, Math.min(openSlots, requestedBatch));

      for (const entry of toProcess) {
        const key = cacheKey(entry.externalId, entry.mediaType);
        if (inFlightIds.has(key)) continue;
        inFlightIds.add(key);
        try {
          let sourceUrl = entry.sourceUrl;
          if (!sourceUrl) {
            const resolved = await resolveSoftwatchBackupPlayUrl(
              entry.externalId,
              isSafeMunowatchMediaUrl,
            ).catch(() => null);
            sourceUrl = resolved?.resolvedUrl ?? null;
          }
          if (!sourceUrl || !validateSafeMirrorFetchUrl(sourceUrl)) {
            failedCount += 1;
            continue;
          }

          await enqueueRemoteFetchToBunnyMirror({
            externalId: entry.externalId,
            mediaType: entry.mediaType,
            title: entry.title,
            seriesTitle: entry.seriesTitle,
            seasonNumber: entry.seasonNumber,
            episodeNumber: entry.episodeNumber,
            vjName: entry.vjName,
            posterUrl: entry.posterUrl,
            sourceUrl,
          });
          enqueuedCount += 1;
          activeEncodingCount += 1;
          AUTO_GLOBAL.__msBunnyMirrorAutoTotalEnqueued =
            (AUTO_GLOBAL.__msBunnyMirrorAutoTotalEnqueued ?? 0) + 1;
        } catch (err) {
          failedCount += 1;
          console.warn(
            `[Bunny Auto-Mirror] skipped ${entry.mediaType}#${entry.externalId}:`,
            err instanceof Error ? err.message : String(err),
          );
        } finally {
          inFlightIds.delete(key);
        }
      }

      const result: BunnyMirrorAutoTickResult = {
        ok: true,
        trigger,
        syncedChecked,
        syncedReady,
        activeEncodingCount,
        enqueuedCount,
        failedCount,
        remainingEstimate: Math.max(0, candidates.length - enqueuedCount),
        finishedAt: new Date().toISOString(),
      };
      AUTO_GLOBAL.__msBunnyMirrorAutoLastRunAt = result.finishedAt;
      AUTO_GLOBAL.__msBunnyMirrorAutoLastResult = result;
      return result;
    } catch (err) {
      const result: BunnyMirrorAutoTickResult = {
        ok: false,
        skippedReason: err instanceof Error ? err.message : "Auto-mirror tick failed.",
        trigger,
        syncedChecked,
        syncedReady,
        activeEncodingCount: 0,
        enqueuedCount,
        failedCount,
        remainingEstimate: 0,
        finishedAt: new Date().toISOString(),
      };
      AUTO_GLOBAL.__msBunnyMirrorAutoLastRunAt = result.finishedAt;
      AUTO_GLOBAL.__msBunnyMirrorAutoLastResult = result;
      return result;
    } finally {
      AUTO_GLOBAL.__msBunnyMirrorAutoInFlight = null;
    }
  })();

  AUTO_GLOBAL.__msBunnyMirrorAutoInFlight = runPromise;
  return runPromise;
}

/**
 * Fire-and-forget priority mirror trigger invoked when a viewer plays a translated movie or episode
 * that isn't hosted on the dedicated Bunny Stream library yet. Never delays viewer playback.
 */
export function triggerAutoBunnyMirrorOnPlay(params: {
  externalId: string;
  mediaType: BunnyMirrorMediaType;
  title: string;
  seriesTitle?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  vjName?: string | null;
  posterUrl?: string | null;
  sourceUrl: string;
}): void {
  if (typeof process !== "undefined" && process.env["VITEST"]) return;
  if (!isBunnyMirrorAutoEnabled()) return;

  const cleanId = params.externalId.trim();
  const safeUrl = validateSafeMirrorFetchUrl(params.sourceUrl);
  if (!cleanId || !safeUrl) return;

  const key = cacheKey(cleanId, params.mediaType);
  const inFlightIds = getInFlightAutoIds();
  if (inFlightIds.has(key)) return;

  // Quick RAM check so already-known ready/processing titles skip immediately with 0 DB work
  const cached = getCache().get(key);
  if (cached && cached.expiresAtMs > Date.now() && cached.record) {
    if (isRowEligibleForAutoSkip(cached.record, Date.now())) return;
  }

  inFlightIds.add(key);
  void (async () => {
    try {
      if (!isDbEnabled()) return;
      await ensureMirrorTable();
      const client = await getMirrorTableClient();
      const { data: existing } = await client
        .from("bunny_stream_mirrors")
        .select("*")
        .eq("external_id", cleanId)
        .eq("media_type", params.mediaType)
        .maybeSingle();

      if (existing && isRowEligibleForAutoSkip(existing, Date.now())) {
        getCache().set(key, { record: existing, expiresAtMs: Date.now() + CACHE_TTL_MS });
        return;
      }

      // Respect bounded concurrency (allow +2 priority headroom for actively watched titles)
      const settings = getBunnyMirrorAutoSettings();
      const { data: activeRows } = await client
        .from("bunny_stream_mirrors")
        .select("id")
        .in("status", ["queued", "processing", "transcoding"])
        .order("updated_at", { ascending: false })
        .limit(settings.maxConcurrent + 3);

      if ((activeRows?.length ?? 0) >= settings.maxConcurrent + 2) {
        return;
      }

      await enqueueRemoteFetchToBunnyMirror({
        externalId: cleanId,
        mediaType: params.mediaType,
        title: params.title.trim() || `Title #${cleanId}`,
        seriesTitle: params.seriesTitle ?? null,
        seasonNumber: params.seasonNumber ?? null,
        episodeNumber: params.episodeNumber ?? null,
        vjName: params.vjName ?? null,
        posterUrl: params.posterUrl ?? null,
        sourceUrl: safeUrl,
      });
      AUTO_GLOBAL.__msBunnyMirrorAutoTotalEnqueued =
        (AUTO_GLOBAL.__msBunnyMirrorAutoTotalEnqueued ?? 0) + 1;
    } catch {
      // Never impact viewer playback on background mirror failure
    } finally {
      inFlightIds.delete(key);
    }
  })();
}

/**
 * Starts the automatic background Bunny Stream upload loop once per server process.
 * Automatically activates as soon as `BUNNY_MIRROR_LIBRARY_ID` and `BUNNY_MIRROR_API_KEY` are set.
 */
export function ensureBunnyMirrorAutoScheduler(): void {
  if (typeof process !== "undefined" && process.env["VITEST"]) return;
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") return;
  if (AUTO_GLOBAL.__msBunnyMirrorAutoSchedulerStarted) return;

  const settings = getBunnyMirrorAutoSettings();
  if (!settings.enabledByEnv) return;

  AUTO_GLOBAL.__msBunnyMirrorAutoSchedulerStarted = true;

  // Initial warm run shortly after server startup
  const bootTimer = setTimeout(() => {
    if (isBunnyMirrorAutoEnabled()) {
      void runBunnyMirrorAutoTick({ trigger: "boot" }).catch(() => {});
    }
  }, 18_000);
  if (typeof bootTimer === "object" && bootTimer && "unref" in bootTimer) {
    bootTimer.unref();
  }

  // Continuous background interval until the entire catalog is mirrored
  const intervalTimer = setInterval(() => {
    if (isBunnyMirrorAutoEnabled()) {
      void runBunnyMirrorAutoTick({ trigger: "scheduled" }).catch(() => {});
    }
  }, settings.intervalSeconds * 1000);
  if (typeof intervalTimer === "object" && intervalTimer && "unref" in intervalTimer) {
    intervalTimer.unref();
  }
}
