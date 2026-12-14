// VidSrc metadata/availability service and persistent localStorage helpers
// for PlayerSettings and WatchProgress.

import {
  DEFAULT_PLAYER_SETTINGS,
  parseApprovedVidSrcDomain,
  resolveVidSrcSourceId,
  sanitizeWorkingVidSrcDomain,
  type ApprovedVidSrcDomain,
  type MediaType,
  type PlayerSettings,
} from "./vidsrc-player";

export interface VidSrcSeasonMetadata {
  season: number;
  episodes: number;
}

export interface VidSrcInfoMetadata {
  available: boolean;
  statusCode: number;
  title: string | null;
  year: number | null;
  quality: string | null;
  poster: string | null;
  imdbRating: number | null;
  seasons: VidSrcSeasonMetadata[];
  errorMessage: string | null;
}

export interface WatchProgressEntry {
  key: string;
  mediaType: MediaType;
  sourceId: string;
  title: string;
  season?: number;
  episode?: number;
  progress: number;
  duration: number;
  updatedAt: number;
}

const SETTINGS_STORAGE_KEY = "ms_vidsrc_player_settings_v1";
const PROGRESS_STORAGE_KEY = "ms_vidsrc_watch_progress_v1";

export function getWatchProgressKey(params: {
  mediaType: MediaType;
  sourceId: string;
  season?: number | undefined;
  episode?: number | undefined;
}): string {
  const cleanId = params.sourceId.trim().toLowerCase();
  if (params.mediaType === "tv") {
    const s = params.season && params.season >= 1 ? params.season : 1;
    const e = params.episode && params.episode >= 1 ? params.episode : 1;
    return `tv:${cleanId}:s${s}e${e}`;
  }
  return `movie:${cleanId}`;
}

export function loadPlayerSettings(): PlayerSettings {
  if (typeof window === "undefined") return { ...DEFAULT_PLAYER_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLAYER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PlayerSettings> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PLAYER_SETTINGS };
    return {
      domain: sanitizeWorkingVidSrcDomain(parsed.domain),
      autoplay: Boolean(parsed.autoplay),
      autonext: parsed.autonext !== false,
      useTvPicker: Boolean(parsed.useTvPicker),
      dsLang: typeof parsed.dsLang === "string" ? parsed.dsLang : DEFAULT_PLAYER_SETTINGS.dsLang,
      subUrl: typeof parsed.subUrl === "string" ? parsed.subUrl : "",
      subLabel: typeof parsed.subLabel === "string" ? parsed.subLabel : "",
      subLang: typeof parsed.subLang === "string" ? parsed.subLang : "en",
    };
  } catch {
    return { ...DEFAULT_PLAYER_SETTINGS };
  }
}

export function savePlayerSettings(settings: PlayerSettings): void {
  if (typeof window === "undefined") return;
  try {
    const normalized: PlayerSettings = {
      ...settings,
      domain: sanitizeWorkingVidSrcDomain(settings.domain),
    };
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function readAllWatchProgress(): Record<string, WatchProgressEntry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, WatchProgressEntry> | null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadWatchProgress(params: {
  mediaType: MediaType;
  sourceId: string;
  season?: number | undefined;
  episode?: number | undefined;
}): WatchProgressEntry | null {
  const key = getWatchProgressKey(params);
  const all = readAllWatchProgress();
  const entry = all[key];
  if (!entry || typeof entry.progress !== "number" || !Number.isFinite(entry.progress)) {
    return null;
  }
  return entry;
}

export function saveWatchProgress(entry: Omit<WatchProgressEntry, "key" | "updatedAt">): WatchProgressEntry {
  const key = getWatchProgressKey({
    mediaType: entry.mediaType,
    sourceId: entry.sourceId,
    season: entry.season,
    episode: entry.episode,
  });
  const record: WatchProgressEntry = {
    ...entry,
    key,
    progress: Math.max(0, Math.floor(entry.progress)),
    duration: Math.max(0, Math.floor(entry.duration)),
    updatedAt: Date.now(),
  };

  if (typeof window !== "undefined") {
    try {
      const all = readAllWatchProgress();
      all[key] = record;
      // Keep the newest 150 watch progress entries
      const keys = Object.keys(all);
      if (keys.length > 150) {
        keys
          .sort((a, b) => (all[a]?.updatedAt ?? 0) - (all[b]?.updatedAt ?? 0))
          .slice(0, keys.length - 150)
          .forEach((oldKey) => {
            delete all[oldKey];
          });
      }
      window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(all));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  return record;
}

function parseSeasonsArray(raw: unknown): VidSrcSeasonMetadata[] {
  if (!Array.isArray(raw)) return [];
  const parsed: VidSrcSeasonMetadata[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const season = Number(rec["season"] ?? rec["season_number"]);
    const episodes = Number(rec["episodes"] ?? rec["episode_count"] ?? rec["last_episode"]);
    if (Number.isInteger(season) && season >= 1 && Number.isInteger(episodes) && episodes >= 1) {
      parsed.push({ season, episodes });
    }
  }
  parsed.sort((a, b) => a.season - b.season);
  return parsed;
}

function parseInfoJson(json: unknown): Omit<VidSrcInfoMetadata, "available" | "statusCode" | "errorMessage"> {
  if (!json || typeof json !== "object") {
    return {
      title: null,
      year: null,
      quality: null,
      poster: null,
      imdbRating: null,
      seasons: [],
    };
  }
  const obj = json as Record<string, unknown>;
  const rawTitle = typeof obj["title"] === "string" ? obj["title"].trim() : "";
  const rawYear = Number(obj["year"]);
  const rawQuality = typeof obj["quality"] === "string" ? obj["quality"].trim() : "";
  const rawPoster = typeof obj["poster"] === "string" ? obj["poster"].trim() : "";
  const rawRating = Number(obj["imdb_rating"] ?? obj["rating"]);

  return {
    title: rawTitle || null,
    year: Number.isInteger(rawYear) && rawYear >= 1900 && rawYear <= 2100 ? rawYear : null,
    quality: rawQuality || null,
    poster: rawPoster.startsWith("https://") ? rawPoster : null,
    imdbRating: Number.isFinite(rawRating) && rawRating > 0 && rawRating <= 10 ? rawRating : null,
    seasons: parseSeasonsArray(obj["seasons"]),
  };
}

export function buildVidSrcInfoUrl(params: {
  domain?: ApprovedVidSrcDomain | string;
  mediaType: MediaType;
  id: string;
  season?: number | undefined;
  episode?: number | undefined;
  useTvPicker?: boolean | undefined;
}): string | null {
  const safeId = resolveVidSrcSourceId({ id: params.id });
  if (!safeId) return null;
  const domain = parseApprovedVidSrcDomain(params.domain);
  if (params.mediaType === "tv" && !params.useTvPicker && params.season && params.episode) {
    return `https://${domain}/info/tv/${safeId}/${params.season}/${params.episode}.json`;
  }
  return `https://${domain}/info/${params.mediaType}/${safeId}.json`;
}

const tvSeasonsCache = new Map<string, VidSrcSeasonMetadata[]>();

/**
 * Fetches live availability & episode metadata from VidSrc's `/info/...json` endpoint.
 * For TV episode mode, also hydrates the series `seasons` list from `/info/tv/${id}.json`
 * so Season and Episode dropdowns reflect exact episode counts.
 */
export async function fetchVidSrcInfo(params: {
  domain?: ApprovedVidSrcDomain | string;
  mediaType: MediaType;
  id: string;
  season?: number | undefined;
  episode?: number | undefined;
  useTvPicker?: boolean | undefined;
  signal?: AbortSignal | undefined;
  fetchImpl?: typeof fetch | undefined;
}): Promise<VidSrcInfoMetadata> {
  const fetchFn = params.fetchImpl ?? fetch;
  const safeId = resolveVidSrcSourceId({ id: params.id });
  if (!safeId) {
    return {
      available: false,
      statusCode: 400,
      title: null,
      year: null,
      quality: null,
      poster: null,
      imdbRating: null,
      seasons: [],
      errorMessage: "Invalid IMDb or TMDB ID.",
    };
  }

  const domain = parseApprovedVidSrcDomain(params.domain);
  const infoUrl = buildVidSrcInfoUrl({
    domain,
    mediaType: params.mediaType,
    id: safeId,
    season: params.season,
    episode: params.episode,
    useTvPicker: params.useTvPicker,
  });

  if (!infoUrl) {
    return {
      available: false,
      statusCode: 400,
      title: null,
      year: null,
      quality: null,
      poster: null,
      imdbRating: null,
      seasons: [],
      errorMessage: "Could not build a valid VidSrc metadata URL.",
    };
  }

  const seriesCacheKey = `${domain}|tv|${safeId}`;
  const needsSeriesSeasons =
    params.mediaType === "tv" && !params.useTvPicker && !tvSeasonsCache.has(seriesCacheKey);

  try {
    const primaryPromise = fetchFn(infoUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      ...(params.signal ? { signal: params.signal } : {}),
    });

    const seriesPromise = needsSeriesSeasons
      ? fetchFn(`https://${domain}/info/tv/${safeId}.json`, {
          method: "GET",
          headers: { Accept: "application/json" },
          ...(params.signal ? { signal: params.signal } : {}),
        }).catch(() => null)
      : Promise.resolve(null);

    const [res, seriesRes] = await Promise.all([primaryPromise, seriesPromise]);

    let cachedSeasons = tvSeasonsCache.get(seriesCacheKey) ?? [];
    if (seriesRes && seriesRes.ok) {
      const seriesJson = (await seriesRes.json().catch(() => null)) as unknown;
      const parsedSeries = parseInfoJson(seriesJson);
      if (parsedSeries.seasons.length > 0) {
        cachedSeasons = parsedSeries.seasons;
        tvSeasonsCache.set(seriesCacheKey, cachedSeasons);
      }
    }

    if (res.status === 404) {
      return {
        available: false,
        statusCode: 404,
        title: null,
        year: null,
        quality: null,
        poster: null,
        imdbRating: null,
        seasons: cachedSeasons,
        errorMessage: `This title is not currently listed on ${domain} (HTTP 404). Try switching mirror domains in Player Options.`,
      };
    }

    if (!res.ok) {
      return {
        available: false,
        statusCode: res.status,
        title: null,
        year: null,
        quality: null,
        poster: null,
        imdbRating: null,
        seasons: cachedSeasons,
        errorMessage: `Could not verify availability on ${domain} (HTTP ${res.status}). Playback may still work.`,
      };
    }

    const json = (await res.json().catch(() => null)) as unknown;
    const parsed = parseInfoJson(json);
    const seasons = parsed.seasons.length > 0 ? parsed.seasons : cachedSeasons;
    if (params.mediaType === "tv" && seasons.length > 0) {
      tvSeasonsCache.set(seriesCacheKey, seasons);
    }

    return {
      available: true,
      statusCode: 200,
      ...parsed,
      seasons,
      errorMessage: null,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    return {
      available: false,
      statusCode: 0,
      title: null,
      year: null,
      quality: null,
      poster: null,
      imdbRating: null,
      seasons: tvSeasonsCache.get(seriesCacheKey) ?? [],
      errorMessage: `Live metadata check on ${domain} could not be reached. The embedded player may still load.`,
    };
  }
}
