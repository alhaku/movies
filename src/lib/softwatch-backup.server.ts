// Server-only temporary backup adapter for SoftWatch (`https://softwatch.ai.studio`)
// plus local snapshot fallback (`/public/assets/aistudio/dashboard_96787ba3.json`).
// Used automatically whenever the primary MunoWatch API (`mumowatch.ai.studio`) is degraded (502/503/504),
// and seamlessly yields back to MunoWatch as soon as the primary API recovers.
// Never import this file into browser bundles.

import fs from "node:fs";
import path from "node:path";
import type {
  MunowatchDashboardItem,
  MunowatchDashboardResponse,
  MunowatchDashboardSection,
  MunowatchMovieDetail,
  MunowatchSearchResponse,
  MunowatchSeriesDetail,
  MunowatchSeriesEpisode,
  MunowatchSeriesSeason,
} from "./munowatch.server";

export const SOFTWATCH_BACKUP_BASE_URL = "https://softwatch.ai.studio";
const LOCAL_SNAPSHOT_REL_PATH = "public/assets/aistudio/dashboard_96787ba3.json";
const BACKUP_DASHBOARD_CACHE_TTL_MS = 5 * 60_000; // 5m fresh cache
const BACKUP_DASHBOARD_STALE_TTL_MS = 30 * 60_000; // 30m SWR window so playback never blocks on /dashboard
const BACKUP_TIMEOUT_MS = 5_000;
const BACKUP_SEARCH_TIMEOUT_MS = 1_500;
const BACKUP_SEARCH_FAIL_COOLDOWN_MS = 25_000;
let lastSearchLiveFailAt = 0;

type SoftwatchMovieItem = {
  id: string | number;
  title?: string;
  description?: string;
  poster?: string;
  backdrop?: string;
  releaseYear?: number | string | null;
  genres?: string[];
  durationMinutes?: number | string | null;
  language?: string;
  translator?: string;
  rating?: number;
  quality?: string;
  videoUrl?: string | null;
  playingurl?: string | null;
  size?: string;
  rawDuration?: string;
};

type SoftwatchEpisodeItem = {
  id: string | number;
  seriesId?: string | number;
  seasonNumber?: number | string;
  episodeNumber?: number | string;
  title?: string;
  description?: string;
  durationMinutes?: number | string | null;
  thumbnail?: string | null;
  videoUrl?: string | null;
  playingurl?: string | null;
};

type SoftwatchSeasonItem = {
  seasonNumber?: number | string;
  title?: string;
  episodeCount?: number;
  episodes?: SoftwatchEpisodeItem[];
};

type SoftwatchSeriesItem = {
  id: string | number;
  title?: string;
  description?: string;
  poster?: string;
  backdrop?: string;
  releaseYear?: number | string | null;
  genres?: string[];
  seasonsCount?: number;
  totalEpisodesCount?: number;
  language?: string;
  translator?: string;
  rating?: number;
  quality?: string;
  seasons?: SoftwatchSeasonItem[];
};

type SoftwatchDashboardPayload = {
  featured?: SoftwatchMovieItem[];
  latestUploads?: SoftwatchMovieItem[];
  popularMovies?: SoftwatchMovieItem[];
  popularSeries?: SoftwatchSeriesItem[];
  actionMovies?: SoftwatchMovieItem[];
  sciFiMovies?: SoftwatchMovieItem[];
  romanceDrama?: SoftwatchMovieItem[];
  horrorThriller?: SoftwatchMovieItem[];
  vjTranslated?: SoftwatchMovieItem[];
};

type SoftwatchIndex = {
  raw: SoftwatchDashboardPayload;
  moviesById: Map<string, SoftwatchMovieItem>;
  seriesById: Map<string, SoftwatchSeriesItem>;
  episodeToSeriesId: Map<string, string>;
  episodeById: Map<string, SoftwatchEpisodeItem & { parentSeries: SoftwatchSeriesItem }>;
  loadedAt: number;
  source: "live" | "snapshot";
};

let cachedIndex: SoftwatchIndex | null = null;
let cachedSnapshotIndex: SoftwatchIndex | null = null;
let inFlightDashboardLoad: Promise<SoftwatchIndex | null> | null = null;

/** Encodes raw spaces/unsafe characters in CDN media URLs while verifying strict public HTTPS. */
export function normalizeBackupMediaUrl(
  raw: string | null | undefined,
  validateUrl: (u: string) => boolean,
): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" && parsed.hostname.toLowerCase().endsWith(".b-cdn.net")) {
      parsed.protocol = "https:";
    }
    const normalized = parsed.toString();
    return validateUrl(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

function readLocalSnapshotPayload(): SoftwatchDashboardPayload | null {
  const candidates = [
    path.resolve(process.cwd(), LOCAL_SNAPSHOT_REL_PATH),
    path.resolve(process.cwd(), ".vercel/output/static/assets/aistudio/dashboard_96787ba3.json"),
  ];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const text = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(text) as SoftwatchDashboardPayload;
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
      // try next path
    }
  }
  return null;
}

function getLocalSnapshotIndex(): SoftwatchIndex | null {
  if (cachedSnapshotIndex) return cachedSnapshotIndex;
  const snapshot = readLocalSnapshotPayload();
  if (!snapshot) return null;
  cachedSnapshotIndex = buildIndex(snapshot, "snapshot");
  return cachedSnapshotIndex;
}

function buildIndex(raw: SoftwatchDashboardPayload, source: "live" | "snapshot"): SoftwatchIndex {
  const moviesById = new Map<string, SoftwatchMovieItem>();
  const seriesById = new Map<string, SoftwatchSeriesItem>();
  const episodeToSeriesId = new Map<string, string>();
  const episodeById = new Map<string, SoftwatchEpisodeItem & { parentSeries: SoftwatchSeriesItem }>();

  const movieLists: Array<SoftwatchMovieItem[] | undefined> = [
    raw.featured,
    raw.latestUploads,
    raw.popularMovies,
    raw.actionMovies,
    raw.sciFiMovies,
    raw.romanceDrama,
    raw.horrorThriller,
    raw.vjTranslated,
  ];
  for (const list of movieLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const id = String(item.id ?? "").trim();
      if (!id) continue;
      if (!moviesById.has(id)) {
        moviesById.set(id, item);
      }
    }
  }

  if (Array.isArray(raw.popularSeries)) {
    for (const series of raw.popularSeries) {
      if (!series || typeof series !== "object") continue;
      const sid = String(series.id ?? "").trim();
      if (!sid) continue;
      seriesById.set(sid, series);
      for (const season of series.seasons ?? []) {
        for (const ep of season.episodes ?? []) {
          const eid = String(ep.id ?? "").trim();
          if (!eid) continue;
          episodeToSeriesId.set(eid, sid);
          episodeById.set(eid, { ...ep, parentSeries: series });
        }
      }
    }
  }

  return {
    raw,
    moviesById,
    seriesById,
    episodeToSeriesId,
    episodeById,
    loadedAt: Date.now(),
    source,
  };
}

function triggerLiveDashboardRefresh(): Promise<SoftwatchIndex | null> {
  if (inFlightDashboardLoad) return inFlightDashboardLoad;

  inFlightDashboardLoad = (async () => {
    try {
      const res = await fetch(`${SOFTWATCH_BACKUP_BASE_URL}/dashboard`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
        },
        signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
      });
      if (res.ok) {
        const ct = (res.headers.get("content-type") ?? "").toLowerCase();
        if (ct.includes("json")) {
          const payload = (await res.json()) as SoftwatchDashboardPayload;
          if (payload && typeof payload === "object") {
            cachedIndex = buildIndex(payload, "live");
            return cachedIndex;
          }
        }
      }
    } catch {
      // Fall through to cached live index or local snapshot
    }

    if (cachedIndex) return cachedIndex;

    const snapshotIdx = getLocalSnapshotIndex();
    if (snapshotIdx) {
      cachedIndex = snapshotIdx;
      return cachedIndex;
    }
    return null;
  })();

  void inFlightDashboardLoad.finally(() => {
    inFlightDashboardLoad = null;
  });

  return inFlightDashboardLoad;
}

async function loadSoftwatchIndex(
  options: { forceRefresh?: boolean; preferInstantSnapshot?: boolean } = {},
): Promise<SoftwatchIndex | null> {
  const now = Date.now();
  if (!options.forceRefresh && cachedIndex) {
    const age = now - cachedIndex.loadedAt;
    if (cachedIndex.source === "live" && age < BACKUP_DASHBOARD_CACHE_TTL_MS) {
      return cachedIndex;
    }
    if (age < BACKUP_DASHBOARD_STALE_TTL_MS) {
      // Stale-while-revalidate: serve immediately in 0ms and refresh live /dashboard in the background
      void triggerLiveDashboardRefresh().catch(() => {});
      return cachedIndex;
    }
  }

  // On cold starts for playback/detail lookups, serve the local snapshot in <2ms while warming
  // live /dashboard asynchronously so playback never stalls 2–3s on a cold SoftWatch container.
  if (!options.forceRefresh && options.preferInstantSnapshot) {
    const snapshotIdx = getLocalSnapshotIndex();
    if (snapshotIdx) {
      cachedIndex = snapshotIdx;
      void triggerLiveDashboardRefresh().catch(() => {});
      return snapshotIdx;
    }
  }

  return triggerLiveDashboardRefresh();
}

function mapSoftwatchMovieToDashboardItem(
  item: SoftwatchMovieItem,
  sectionName: string,
  validateUrl: (u: string) => boolean,
): MunowatchDashboardItem {
  const rawUrl = item.playingurl ?? item.videoUrl ?? null;
  const normalizedUrl = normalizeBackupMediaUrl(rawUrl, validateUrl);
  const genreLabel =
    Array.isArray(item.genres) && item.genres[0] && item.genres[0] !== "Featured"
      ? item.genres[0]
      : sectionName;
  const durationStr =
    typeof item.durationMinutes === "number" && item.durationMinutes > 0
      ? `${item.durationMinutes} min`
      : item.rawDuration || undefined;

  const image = item.poster || item.backdrop;
  const vj = item.translator;

  return {
    id: String(item.id),
    title: (item.title ?? "").trim(),
    ...(image ? { image } : {}),
    ...(vj ? { vj } : {}),
    quality: item.quality || "1080p",
    ...(durationStr ? { duration: durationStr } : {}),
    media_type: "MOVIE",
    type: "MOVIE",
    is_series: false,
    section: sectionName,
    category_name: genreLabel,
    ...(item.description ? { description: item.description } : {}),
    ...(item.size ? { size: item.size } : {}),
    playingurl: normalizedUrl,
    release_year: item.releaseYear ?? null,
    ...(typeof item.rating === "number" ? { rating: item.rating } : {}),
  };
}

function mapSoftwatchSeriesToDashboardItem(
  series: SoftwatchSeriesItem,
  validateUrl: (u: string) => boolean,
): MunowatchDashboardItem {
  const firstEp = series.seasons?.[0]?.episodes?.[0];
  const rawUrl = firstEp?.playingurl ?? firstEp?.videoUrl ?? null;
  const normalizedUrl = normalizeBackupMediaUrl(rawUrl, validateUrl);
  const durationMin = firstEp?.durationMinutes;
  const image = series.poster || series.backdrop;
  const vj = series.translator;
  const durationStr =
    typeof durationMin === "number" && durationMin > 0 ? `${durationMin} min` : undefined;

  return {
    id: String(series.id),
    title: (series.title ?? "").trim(),
    ...(image ? { image } : {}),
    ...(vj ? { vj } : {}),
    quality: series.quality || "1080p",
    ...(durationStr ? { duration: durationStr } : {}),
    media_type: "SERIES",
    type: "SERIES",
    is_series: true,
    series_code: String(series.id),
    section: "TV Series",
    category_name: "TV Series",
    ...(series.description ? { description: series.description } : {}),
    playingurl: normalizedUrl,
    release_year: series.releaseYear ?? null,
    ...(typeof series.rating === "number" ? { rating: series.rating } : {}),
  };
}

function mapSoftwatchSeriesToDetail(
  series: SoftwatchSeriesItem,
  validateUrl: (u: string) => boolean,
): MunowatchSeriesDetail {
  const seasons: MunowatchSeriesSeason[] = [];
  const allEpisodes: MunowatchSeriesEpisode[] = [];

  for (const s of series.seasons ?? []) {
    const sNum = Number(s.seasonNumber ?? 1) || 1;
    const mappedEps: MunowatchSeriesEpisode[] = [];
    for (const ep of s.episodes ?? []) {
      const epId = String(ep.id ?? "").trim();
      if (!epId) continue;
      const playUrl = normalizeBackupMediaUrl(ep.playingurl ?? ep.videoUrl, validateUrl);
      const mappedEp: MunowatchSeriesEpisode = {
        id: epId,
        title: (ep.title ?? series.title ?? `Episode ${ep.episodeNumber ?? 1}`).trim(),
        season: sNum,
        season_number: sNum,
        episode: Number(ep.episodeNumber ?? mappedEps.length + 1) || mappedEps.length + 1,
        episode_number: Number(ep.episodeNumber ?? mappedEps.length + 1) || mappedEps.length + 1,
        series_code: String(series.id),
        image: ep.thumbnail || series.poster || null,
        vj: series.translator || null,
        duration: ep.durationMinutes ?? null,
        playingurl: playUrl,
        description: ep.description || series.description || null,
      };
      mappedEps.push(mappedEp);
      allEpisodes.push(mappedEp);
    }
    seasons.push({
      season: sNum,
      season_number: sNum,
      title: s.title || `Season ${sNum}`,
      series_code: String(series.id),
      image: series.poster || null,
      vj: series.translator || null,
      count: mappedEps.length,
      episodes: mappedEps,
    });
  }

  return {
    title: (series.title ?? "").trim(),
    series_code: String(series.id),
    season_count: series.seasonsCount ?? seasons.length,
    episode_count: series.totalEpisodesCount ?? allEpisodes.length,
    count: allEpisodes.length,
    image: series.poster || series.backdrop || null,
    vj: series.translator || null,
    description: series.description || null,
    seasons,
    episodes: allEpisodes,
    seed_id: String(series.id),
    base_name: (series.title ?? "").trim(),
    release_year: series.releaseYear ?? null,
  };
}

/** Fetches dashboard catalog from SoftWatch live backup (falling back to local snapshot JSON). */
export async function fetchSoftwatchBackupDashboard(
  validateUrl: (u: string) => boolean,
): Promise<MunowatchDashboardResponse | null> {
  const index = await loadSoftwatchIndex();
  if (!index) return null;

  const { raw } = index;
  const sections: MunowatchDashboardSection[] = [];
  const pushSection = (title: string, items: SoftwatchMovieItem[] | undefined) => {
    if (!Array.isArray(items) || items.length === 0) return;
    sections.push({
      title,
      name: title,
      category: title,
      count: items.length,
      items: items.map((it) => mapSoftwatchMovieToDashboardItem(it, title, validateUrl)),
    });
  };

  pushSection("Latest on Munowatch", raw.featured);
  pushSection("Latest Uploads", raw.latestUploads);
  pushSection("Most Liked", raw.popularMovies);
  pushSection("Action", raw.actionMovies);
  pushSection("Sci Fi", raw.sciFiMovies);
  pushSection("Drama", raw.romanceDrama);
  pushSection("Horror", raw.horrorThriller);
  pushSection("VJ Translated", raw.vjTranslated);

  if (Array.isArray(raw.popularSeries) && raw.popularSeries.length > 0) {
    sections.push({
      title: "TV Series",
      name: "TV Series",
      category: "TV Series",
      count: raw.popularSeries.length,
      items: raw.popularSeries.map((s) => mapSoftwatchSeriesToDashboardItem(s, validateUrl)),
    });
  }

  return {
    sections,
    unique_movies: index.moviesById.size,
    timestamp: new Date(index.loadedAt).toISOString(),
  };
}

/** Searches SoftWatch live `/search?q=...` (bounded tightly, falling back to filtering the loaded backup dashboard). */
export async function searchSoftwatchBackup(
  query: string,
  type: "all" | "movie" | "series",
  validateUrl: (u: string) => boolean,
  options: { timeoutMs?: number } = {},
): Promise<MunowatchSearchResponse | null> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return { query: "", movies: [], series: [] };

  const timeoutMs = Math.max(400, Math.min(options.timeoutMs ?? BACKUP_SEARCH_TIMEOUT_MS, BACKUP_TIMEOUT_MS));
  const now = Date.now();
  const skipLiveSearch = lastSearchLiveFailAt > 0 && now - lastSearchLiveFailAt < BACKUP_SEARCH_FAIL_COOLDOWN_MS;

  if (!skipLiveSearch) {
    try {
      const res = await fetch(
        `${SOFTWATCH_BACKUP_BASE_URL}/search?q=${encodeURIComponent(cleanQuery)}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
          },
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (res.ok && (res.headers.get("content-type") ?? "").toLowerCase().includes("json")) {
        lastSearchLiveFailAt = 0;
        const data = (await res.json()) as {
          movies?: SoftwatchMovieItem[];
          series?: SoftwatchSeriesItem[];
        };
        const movies =
          type === "series"
            ? []
            : (data.movies ?? []).map((m) =>
                mapSoftwatchMovieToDashboardItem(m, m.genres?.[0] || "Movies", validateUrl),
              );
        const series =
          type === "movie"
            ? []
            : (data.series ?? []).map((s) => mapSoftwatchSeriesToDetail(s, validateUrl));
        return {
          query: cleanQuery,
          type_filter: type,
          total: movies.length + series.length,
          movies,
          series,
        };
      }
      if (res.status >= 500) {
        lastSearchLiveFailAt = Date.now();
      }
    } catch {
      lastSearchLiveFailAt = Date.now();
      // Fall back to local backup index filtering below
    }
  }

  const index = await loadSoftwatchIndex();
  if (!index) return null;
  const qLower = cleanQuery.toLowerCase();
  const movies: MunowatchDashboardItem[] = [];
  const series: MunowatchSeriesDetail[] = [];

  if (type !== "series") {
    for (const m of index.moviesById.values()) {
      const hay = `${m.title ?? ""} ${m.translator ?? ""} ${m.description ?? ""}`.toLowerCase();
      if (hay.includes(qLower)) {
        movies.push(mapSoftwatchMovieToDashboardItem(m, m.genres?.[0] || "Movies", validateUrl));
      }
    }
  }
  if (type !== "movie") {
    for (const s of index.seriesById.values()) {
      const hay = `${s.title ?? ""} ${s.translator ?? ""} ${s.description ?? ""}`.toLowerCase();
      if (hay.includes(qLower)) {
        series.push(mapSoftwatchSeriesToDetail(s, validateUrl));
      }
    }
  }

  return {
    query: cleanQuery,
    type_filter: type,
    total: movies.length + series.length,
    movies,
    series,
  };
}

/** Fetches movie detail from SoftWatch index (0ms when warm) or live `/movie/:id`. */
export async function fetchSoftwatchBackupMovie(
  id: string,
  validateUrl: (u: string) => boolean,
): Promise<MunowatchMovieDetail | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;

  const lookupInIndex = (index: SoftwatchIndex | null): SoftwatchMovieItem | null => {
    if (!index) return null;
    const directMovie = index.moviesById.get(cleanId);
    if (directMovie) return directMovie;
    const ep = index.episodeById.get(cleanId);
    if (!ep) return null;
    const epTitle = ep.title || ep.parentSeries.title;
    const epDesc = ep.description || ep.parentSeries.description;
    const epPoster = ep.thumbnail || ep.parentSeries.poster;
    const epUrl = ep.playingurl ?? ep.videoUrl ?? null;
    return {
      id: ep.id,
      ...(epTitle ? { title: epTitle } : {}),
      ...(epDesc ? { description: epDesc } : {}),
      ...(epPoster ? { poster: epPoster } : {}),
      ...(ep.parentSeries.backdrop ? { backdrop: ep.parentSeries.backdrop } : {}),
      releaseYear: ep.parentSeries.releaseYear ?? null,
      ...(ep.parentSeries.genres ? { genres: ep.parentSeries.genres } : {}),
      durationMinutes: ep.durationMinutes ?? null,
      ...(ep.parentSeries.translator ? { translator: ep.parentSeries.translator } : {}),
      ...(ep.parentSeries.quality ? { quality: ep.parentSeries.quality } : {}),
      videoUrl: epUrl,
      playingurl: epUrl,
    };
  };

  // 1. Instant 0ms lookup from already-warmed index (avoids extra network hop on every movie detail/watch load)
  let item: SoftwatchMovieItem | null = lookupInIndex(cachedIndex);
  if (item && normalizeBackupMediaUrl(item.playingurl ?? item.videoUrl, validateUrl)) {
    const playUrl = normalizeBackupMediaUrl(item.playingurl ?? item.videoUrl, validateUrl);
    return {
      id: String(item.id),
      title: (item.title ?? "").trim(),
      description: item.description ?? null,
      image: item.poster || item.backdrop || null,
      vj: item.translator ?? null,
      quality: item.quality ?? "1080p",
      duration: item.durationMinutes ?? item.rawDuration ?? null,
      ...(item.size ? { size: item.size } : {}),
      playingurl: playUrl,
      category_name: item.genres?.[0] ?? null,
      release_year: item.releaseYear ?? null,
      type: "MOVIE",
      media_type: "MOVIE",
    };
  }

  // 2. If index is cold, check local snapshot immediately (<2ms) while refreshing live dashboard in background
  if (!item) {
    const fastIdx = await loadSoftwatchIndex({ preferInstantSnapshot: true });
    item = lookupInIndex(fastIdx);
  }

  // 3. Only hit live `/movie/:id` when item wasn't in the index or lacked a playable URL
  if (!item || !normalizeBackupMediaUrl(item.playingurl ?? item.videoUrl, validateUrl)) {
    try {
      const res = await fetch(
        `${SOFTWATCH_BACKUP_BASE_URL}/movie/${encodeURIComponent(cleanId)}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
          },
          signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
        },
      );
      if (res.ok && (res.headers.get("content-type") ?? "").toLowerCase().includes("json")) {
        const parsed = (await res.json()) as SoftwatchMovieItem;
        if (parsed && typeof parsed === "object" && parsed.id) {
          item = parsed;
        }
      }
    } catch {
      // Keep any index item found above
    }
  }

  if (!item) return null;

  const playUrl = normalizeBackupMediaUrl(item.playingurl ?? item.videoUrl, validateUrl);
  return {
    id: String(item.id),
    title: (item.title ?? "").trim(),
    description: item.description ?? null,
    image: item.poster || item.backdrop || null,
    vj: item.translator ?? null,
    quality: item.quality ?? "1080p",
    duration: item.durationMinutes ?? item.rawDuration ?? null,
    ...(item.size ? { size: item.size } : {}),
    playingurl: playUrl,
    category_name: item.genres?.[0] ?? null,
    release_year: item.releaseYear ?? null,
    type: "MOVIE",
    media_type: "MOVIE",
  };
}

/** Fetches series detail & all episodes from SoftWatch index (instant when complete) or live `/series/:id`. */
export async function fetchSoftwatchBackupSeries(
  codeOrId: string,
  validateUrl: (u: string) => boolean,
): Promise<MunowatchSeriesDetail | null> {
  const cleanId = codeOrId.trim();
  if (!cleanId) return null;

  const index = await loadSoftwatchIndex({ preferInstantSnapshot: true });
  // Support both SoftWatch series IDs (e.g. "12639") and episode anchor IDs (e.g. "68025")
  const mappedSeriesId = index?.episodeToSeriesId.get(cleanId) ?? cleanId;
  const cachedSeries = index?.seriesById.get(mappedSeriesId) ?? null;

  // If the loaded index already contains the full episode list (all episodes present with playable URLs),
  // return immediately in <1ms without blocking on an extra `/series/:id` network call.
  if (cachedSeries) {
    const cachedEpCount = (cachedSeries.seasons ?? []).reduce(
      (sum, s) => sum + (s.episodes?.length ?? 0),
      0,
    );
    const expectedCount = cachedSeries.totalEpisodesCount ?? 0;
    if (cachedEpCount > 1 && (expectedCount === 0 || cachedEpCount >= expectedCount)) {
      return mapSoftwatchSeriesToDetail(cachedSeries, validateUrl);
    }
  }

  try {
    const res = await fetch(
      `${SOFTWATCH_BACKUP_BASE_URL}/series/${encodeURIComponent(mappedSeriesId)}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
        },
        signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
      },
    );
    if (res.ok && (res.headers.get("content-type") ?? "").toLowerCase().includes("json")) {
      const parsed = (await res.json()) as SoftwatchSeriesItem;
      if (parsed && typeof parsed === "object" && (parsed.id || parsed.title)) {
        return mapSoftwatchSeriesToDetail(parsed, validateUrl);
      }
    }
  } catch {
    // Fall back to dashboard index / snapshot
  }

  if (!cachedSeries) return null;
  return mapSoftwatchSeriesToDetail(cachedSeries, validateUrl);
}

/** Resolves a playable CDN URL for a movie or episode ID via SoftWatch backup (instant index/snapshot, then `/movie/:id/play`). */
export async function resolveSoftwatchBackupPlayUrl(
  contentId: string,
  validateUrl: (u: string) => boolean,
): Promise<{
  resolvedUrl: string;
  quality?: string | null;
  sourceEndpoint: string;
} | null> {
  const cleanId = contentId.trim();
  if (!cleanId) return null;

  const findInIndex = (index: SoftwatchIndex | null) => {
    if (!index) return null;
    const cachedMovie = index.moviesById.get(cleanId);
    const cachedMovieUrl = normalizeBackupMediaUrl(
      cachedMovie?.playingurl ?? cachedMovie?.videoUrl,
      validateUrl,
    );
    if (cachedMovieUrl) {
      return {
        resolvedUrl: cachedMovieUrl,
        quality: cachedMovie?.quality ?? "1080p",
        sourceEndpoint: "/softwatch/dashboard",
      };
    }
    const cachedEp = index.episodeById.get(cleanId);
    const cachedEpUrl = normalizeBackupMediaUrl(
      cachedEp?.playingurl ?? cachedEp?.videoUrl,
      validateUrl,
    );
    if (cachedEpUrl) {
      return {
        resolvedUrl: cachedEpUrl,
        quality: cachedEp?.parentSeries.quality ?? "1080p",
        sourceEndpoint: "/softwatch/dashboard",
      };
    }
    return null;
  };

  // 1. Instant 0–2ms lookup from warm index or local snapshot (never blocks on a 2–3s cold /dashboard fetch)
  const warmHit = findInIndex(cachedIndex);
  if (warmHit) {
    if (cachedIndex && Date.now() - cachedIndex.loadedAt >= BACKUP_DASHBOARD_CACHE_TTL_MS) {
      void triggerLiveDashboardRefresh().catch(() => {});
    }
    return warmHit;
  }

  const snapshotHit = findInIndex(getLocalSnapshotIndex());
  if (snapshotHit) {
    void triggerLiveDashboardRefresh().catch(() => {});
    return snapshotHit;
  }

  // 2. Hit live SoftWatch `/movie/:id/play` directly (fast ~40ms 302 redirect to BunnyCDN MP4)
  try {
    const res = await fetch(
      `${SOFTWATCH_BACKUP_BASE_URL}/movie/${encodeURIComponent(cleanId)}/play`,
      {
        method: "GET",
        headers: {
          Accept: "application/json,video/*,*/*",
          "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
      },
    );
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      const normalized = normalizeBackupMediaUrl(loc, validateUrl);
      if (normalized) {
        return {
          resolvedUrl: normalized,
          quality: "1080p",
          sourceEndpoint: "/softwatch/movie/{id}/play",
        };
      }
    } else if (res.ok && (res.headers.get("content-type") ?? "").toLowerCase().includes("json")) {
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const raw =
        (typeof body?.["playingurl"] === "string" && body["playingurl"]) ||
        (typeof body?.["videoUrl"] === "string" && body["videoUrl"]) ||
        (typeof body?.["url"] === "string" && body["url"]) ||
        null;
      const normalized = normalizeBackupMediaUrl(raw, validateUrl);
      if (normalized) {
        return {
          resolvedUrl: normalized,
          quality: typeof body?.["quality"] === "string" ? body["quality"] : "1080p",
          sourceEndpoint: "/softwatch/movie/{id}/play",
        };
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }
  } catch {
    // Fall through to /movie/:id
  }

  // 3. Fallback to SoftWatch `/movie/:id` metadata
  const detail = await fetchSoftwatchBackupMovie(cleanId, validateUrl);
  if (detail?.playingurl) {
    return {
      resolvedUrl: detail.playingurl,
      quality: detail.quality ?? "1080p",
      sourceEndpoint: "/softwatch/movie/{id}",
    };
  }

  return null;
}

function normalizeTitleForBackupMatch(raw: string | null | undefined): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/\s*[([]\s*(?:19|20)\d{2}\s*[)\]]\s*/g, " ")
    .replace(/\b(?:vj|deejay|dj)\s+[a-z0-9._-]+\b/gi, " ")
    .replace(/\b(?:luganda\s+translated|translated\s+movie|full\s+movie)\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeVjForBackupMatch(raw: string | null | undefined): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/\b(?:vj|deejay|dj)\b/gi, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

/**
 * Strict title-based rescue against SoftWatch when a database movie/episode holds a legacy MunoWatch ID
 * that is absent on SoftWatch by numeric ID. Requires an exact normalized title match to avoid mismatches.
 */
export async function resolveSoftwatchBackupPlayUrlByTitle(params: {
  title: string;
  vjName?: string | null;
  mediaType?: "movie" | "episode" | "series";
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  validateUrl: (u: string) => boolean;
}): Promise<{
  resolvedUrl: string;
  quality?: string | null;
  sourceEndpoint: string;
  matchedId: string;
} | null> {
  const cleanTitle = params.title.trim();
  const searchQuery = cleanTitle
    .replace(/\s*[([]\s*(?:19|20)\d{2}\s*[)\]]\s*/g, " ")
    .replace(/\b(?:vj|deejay|dj)\s+[a-z0-9._-]+\b/gi, " ")
    .replace(/\b(?:luganda\s+translated|translated\s+movie|full\s+movie)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const normTarget = normalizeTitleForBackupMatch(cleanTitle);
  if (!normTarget || normTarget.length < 2) return null;

  const normTargetVj = normalizeVjForBackupMatch(params.vjName);
  const mediaType = params.mediaType ?? "movie";

  const pickBestMovie = (candidates: Array<{ id: string; title: string; vj?: string | null; playingurl?: string | null; quality?: string | null }>) => {
    const exact = candidates.filter((c) => normalizeTitleForBackupMatch(c.title) === normTarget);
    if (exact.length === 0) return null;
    if (normTargetVj) {
      const vjMatch = exact.find((c) => normalizeVjForBackupMatch(c.vj) === normTargetVj);
      if (vjMatch) return vjMatch;
    }
    return exact.find((c) => Boolean(normalizeBackupMediaUrl(c.playingurl, params.validateUrl))) ?? exact[0]!;
  };

  if (mediaType === "movie") {
    // 1. Check warm index + local snapshot instantly
    const idxCandidates: Array<{ id: string; title: string; vj?: string | null; playingurl?: string | null; quality?: string | null }> = [];
    for (const idx of [cachedIndex, getLocalSnapshotIndex()]) {
      if (!idx) continue;
      for (const m of idx.moviesById.values()) {
        idxCandidates.push({
          id: String(m.id),
          title: m.title ?? "",
          vj: m.translator ?? null,
          playingurl: m.playingurl ?? m.videoUrl ?? null,
          quality: m.quality ?? null,
        });
      }
    }
    const localMatch = pickBestMovie(idxCandidates);
    if (localMatch) {
      const directUrl = normalizeBackupMediaUrl(localMatch.playingurl, params.validateUrl);
      if (directUrl) {
        return {
          resolvedUrl: directUrl,
          quality: localMatch.quality ?? "1080p",
          sourceEndpoint: "/softwatch/title-match",
          matchedId: localMatch.id,
        };
      }
      const viaId = await resolveSoftwatchBackupPlayUrl(localMatch.id, params.validateUrl);
      if (viaId) {
        return { ...viaId, sourceEndpoint: "/softwatch/title-match", matchedId: localMatch.id };
      }
    }

    // 2. Query live SoftWatch search for the exact title
    const searchRes = await searchSoftwatchBackup(searchQuery || cleanTitle, "movie", params.validateUrl, {
      timeoutMs: 2_500,
    }).catch(() => null);
    const searchCandidates = (searchRes?.movies ?? []).map((m) => ({
      id: String(m.id ?? ""),
      title: m.title ?? "",
      vj: m.vj ?? null,
      playingurl: m.playingurl ?? null,
      quality: m.quality ?? null,
    }));
    const liveMatch = pickBestMovie(searchCandidates);
    if (!liveMatch?.id) return null;
    const directUrl = normalizeBackupMediaUrl(liveMatch.playingurl, params.validateUrl);
    if (directUrl) {
      return {
        resolvedUrl: directUrl,
        quality: liveMatch.quality ?? "1080p",
        sourceEndpoint: "/softwatch/search-match",
        matchedId: liveMatch.id,
      };
    }
    const viaId = await resolveSoftwatchBackupPlayUrl(liveMatch.id, params.validateUrl);
    if (viaId) {
      return { ...viaId, sourceEndpoint: "/softwatch/search-match", matchedId: liveMatch.id };
    }
    return null;
  }

  // Series / Episode title-based rescue
  const targetSeason = Math.max(1, Number(params.seasonNumber ?? 1) || 1);
  const targetEpisode = Math.max(1, Number(params.episodeNumber ?? 1) || 1);

  const pickBestSeriesId = (
    candidates: Array<{ id: string; title: string; vj?: string | null }>,
  ): string | null => {
    const exact = candidates.filter((c) => normalizeTitleForBackupMatch(c.title) === normTarget);
    if (exact.length === 0) return null;
    if (normTargetVj) {
      const vjMatch = exact.find((c) => normalizeVjForBackupMatch(c.vj) === normTargetVj);
      if (vjMatch) return vjMatch.id;
    }
    return exact[0]!.id;
  };

  let matchedSeriesId: string | null = null;
  const localSeries: Array<{ id: string; title: string; vj?: string | null }> = [];
  for (const idx of [cachedIndex, getLocalSnapshotIndex()]) {
    if (!idx) continue;
    for (const s of idx.seriesById.values()) {
      localSeries.push({ id: String(s.id), title: s.title ?? "", vj: s.translator ?? null });
    }
  }
  matchedSeriesId = pickBestSeriesId(localSeries);

  if (!matchedSeriesId) {
    const searchRes = await searchSoftwatchBackup(searchQuery || cleanTitle, "series", params.validateUrl, {
      timeoutMs: 2_500,
    }).catch(() => null);
    const liveSeries = (searchRes?.series ?? []).map((s) => ({
      id: String(s.series_code ?? s.seed_id ?? ""),
      title: s.title ?? "",
      vj: s.vj ?? null,
    }));
    matchedSeriesId = pickBestSeriesId(liveSeries);
  }
  if (!matchedSeriesId) return null;

  const detail = await fetchSoftwatchBackupSeries(matchedSeriesId, params.validateUrl);
  if (!detail) return null;
  const episodes: Array<{ id: string; season: number; episode: number; playingurl?: string | null }> = [];
  for (const season of detail.seasons ?? []) {
    const sNum = Number(season.season ?? season.season_number ?? 1) || 1;
    for (const ep of season.episodes ?? []) {
      const epId = String(ep.id ?? "").trim();
      if (!epId) continue;
      episodes.push({
        id: epId,
        season: Number(ep.season ?? ep.season_number ?? sNum) || sNum,
        episode: Number(ep.episode ?? ep.episode_number ?? 1) || 1,
        playingurl: ep.playingurl ?? ep.streamurl ?? null,
      });
    }
  }
  const targetEp = episodes.find(
    (e) => e.season === targetSeason && e.episode === targetEpisode,
  );
  if (!targetEp) return null;

  const directEpUrl = normalizeBackupMediaUrl(targetEp.playingurl, params.validateUrl);
  if (directEpUrl) {
    return {
      resolvedUrl: directEpUrl,
      quality: "1080p",
      sourceEndpoint: "/softwatch/series-title-match",
      matchedId: targetEp.id,
    };
  }
  const viaId = await resolveSoftwatchBackupPlayUrl(targetEp.id, params.validateUrl);
  if (viaId) {
    return { ...viaId, sourceEndpoint: "/softwatch/series-title-match", matchedId: targetEp.id };
  }
  return null;
}

/** Test-only reset helper. */
export function resetSoftwatchBackupForTests(): void {
  cachedIndex = null;
  cachedSnapshotIndex = null;
  inFlightDashboardLoad = null;
  lastSearchLiveFailAt = 0;
}
