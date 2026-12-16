// Server-only mapper bridging MovieStream's Non-Translated (Original-Language) catalog
// into the unified Mobile/TV API response format (`MovieDto`, `SeriesDto`, `CatalogResponse`, `StreamResponse`).
import {
  browseAxis,
  getAxisDetails,
  getAxisFilters,
  getAxisHome,
  getAxisSeasons,
  getAxisStream,
  pickPlayableQualities,
  searchAxis,
  type AxisSubject,
  type AxisTitleDetails,
} from "./yocinema-axis.server";
import { resolveMobileAssetUrl } from "./mobile-auth.server";
import { slugifyCatalogLabel, type Movie } from "./catalog";

const AXIS_MOVIE_PREFIX = "axis_m_";
const AXIS_SERIES_PREFIX = "axis_s_";
const AXIS_EPISODE_PREFIX = "axis_e_";

function encodeDetailPathToken(detailPath: string): string {
  // Base64url encoding strictly uses [A-Za-z0-9_-], matching StrictSlugOrIdSchema.
  return Buffer.from(detailPath.trim(), "utf8").toString("base64url");
}

function decodeDetailPathToken(token: string): string | null {
  try {
    const decoded = Buffer.from(token.trim(), "base64url").toString("utf8").trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function isAxisMobileMovieId(idOrSlug: string): boolean {
  return idOrSlug.startsWith(AXIS_MOVIE_PREFIX);
}

export function isAxisMobileSeriesId(idOrSlug: string): boolean {
  return idOrSlug.startsWith(AXIS_SERIES_PREFIX);
}

export function isAxisMobileEpisodeId(id: string): boolean {
  return id.startsWith(AXIS_EPISODE_PREFIX);
}

export function toAxisMobileMovieSlug(detailPath: string): string {
  return `${AXIS_MOVIE_PREFIX}${encodeDetailPathToken(detailPath)}`;
}

export function toAxisMobileSeriesSlug(detailPath: string): string {
  return `${AXIS_SERIES_PREFIX}${encodeDetailPathToken(detailPath)}`;
}

export function toAxisMobileEpisodeId(detailPath: string, season: number, episode: number): string {
  return `${AXIS_EPISODE_PREFIX}${season}_${episode}_${encodeDetailPathToken(detailPath)}`;
}

export function parseAxisMobileMovieSlug(slugOrId: string): string | null {
  if (!slugOrId.startsWith(AXIS_MOVIE_PREFIX)) return null;
  return decodeDetailPathToken(slugOrId.slice(AXIS_MOVIE_PREFIX.length));
}

export function parseAxisMobileSeriesSlug(slugOrId: string): string | null {
  if (!slugOrId.startsWith(AXIS_SERIES_PREFIX)) return null;
  return decodeDetailPathToken(slugOrId.slice(AXIS_SERIES_PREFIX.length));
}

export function parseAxisMobileEpisodeId(
  episodeId: string,
): { detailPath: string; season: number; episode: number } | null {
  if (!episodeId.startsWith(AXIS_EPISODE_PREFIX)) return null;
  const rest = episodeId.slice(AXIS_EPISODE_PREFIX.length);
  const firstSep = rest.indexOf("_");
  if (firstSep <= 0) return null;
  const secondSep = rest.indexOf("_", firstSep + 1);
  if (secondSep <= firstSep + 1) return null;
  const season = Number.parseInt(rest.slice(0, firstSep), 10);
  const episode = Number.parseInt(rest.slice(firstSep + 1, secondSep), 10);
  const detailPath = decodeDetailPathToken(rest.slice(secondSep + 1));
  if (!detailPath || !Number.isFinite(season) || !Number.isFinite(episode)) return null;
  return {
    detailPath,
    season: Math.max(1, season),
    episode: Math.max(1, episode),
  };
}

function parseReleaseYear(releaseDate?: string | null): number {
  const m = String(releaseDate ?? "").match(/\b(19|20)\d{2}\b/);
  return m ? Number.parseInt(m[0], 10) : 0;
}

function parseDurationMinutes(duration?: number | null): number {
  const raw = Number(duration ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  // Axis returns seconds for most titles (e.g. 6420) or minutes (< 400)
  return raw > 400 ? Math.round(raw / 60) : Math.round(raw);
}

function splitGenres(raw?: string | null): Array<{ id: string; name: string; slug: string }> {
  const seen = new Set<string>();
  const out: Array<{ id: string; name: string; slug: string }> = [];
  for (const part of String(raw ?? "").split(/[,/|]/)) {
    const name = part.trim();
    if (!name) continue;
    const slug = slugifyCatalogLabel(name);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ id: `genre_${slug}`, name, slug });
  }
  return out;
}

function mapAxisSubjectToMobileMovie(
  item: AxisSubject,
  request: Request,
  isFeatured = false,
): Movie {
  const slug = toAxisMobileMovieSlug(item.detailPath);
  const genres = splitGenres(item.genre);
  const poster = resolveMobileAssetUrl(item.cover || "", request);
  const backdrop = resolveMobileAssetUrl(item.bannerImage || item.cover || "", request);
  return {
    id: slug,
    slug,
    title: item.title,
    description: item.description || "",
    release_year: parseReleaseYear(item.releaseDate),
    duration_minutes: parseDurationMinutes(item.duration),
    age_rating: "PG-13",
    rating: Number.parseFloat(item.imdbRating || "0") || 0,
    vj_name: "",
    cast_members: [],
    director: "",
    country: item.country || "",
    poster_url: poster,
    backdrop_url: backdrop,
    stills_url: backdrop,
    trailer_url: "",
    qualities: ["HD", "SD"],
    is_featured: isFeatured,
    view_count: 0,
    published: true,
    created_at: new Date().toISOString(),
    genres,
    categories: [{ id: "cat_non_translated", name: "Original Language", slug: "non-translated" }],
  };
}

function mapAxisSubjectToMobileSeries(
  item: AxisSubject,
  request: Request,
  isFeatured = false,
): Record<string, unknown> {
  const slug = toAxisMobileSeriesSlug(item.detailPath);
  const poster = resolveMobileAssetUrl(item.cover || "", request);
  const backdrop = resolveMobileAssetUrl(item.bannerImage || item.cover || "", request);
  return {
    id: slug,
    slug,
    title: item.title,
    description: item.description || "",
    release_year: parseReleaseYear(item.releaseDate),
    age_rating: "TV-14",
    rating: Number.parseFloat(item.imdbRating || "0") || 0,
    genre: item.genre || "",
    vj_name: "",
    episode_count: 0,
    cast_members: [],
    poster_url: poster,
    backdrop_url: backdrop,
    trailer_url: "",
    is_featured: isFeatured,
    episodes: [],
  };
}

function mapAxisDetailsToMobileMovie(details: AxisTitleDetails, request: Request): Movie {
  const slug = toAxisMobileMovieSlug(details.detailPath);
  const genres = splitGenres(details.genre);
  const poster = resolveMobileAssetUrl(details.cover || "", request);
  const backdrop = resolveMobileAssetUrl(details.trailer?.cover || details.cover || "", request);
  return {
    id: slug,
    slug,
    title: details.title,
    description: details.description || "",
    release_year: parseReleaseYear(details.releaseDate),
    duration_minutes: parseDurationMinutes(details.duration),
    age_rating: "PG-13",
    rating: Number.parseFloat(details.imdbRating || "0") || 0,
    vj_name: "",
    cast_members: details.cast.map((c) => c.name).filter(Boolean).slice(0, 12),
    director: details.cast.find((c) => /director/i.test(c.role))?.name ?? "",
    country: details.country || "",
    poster_url: poster,
    backdrop_url: backdrop,
    stills_url: backdrop,
    trailer_url: details.trailer?.url ? resolveMobileAssetUrl(details.trailer.url, request) : "",
    qualities: ["1080p", "720p", "480p"],
    is_featured: false,
    view_count: 0,
    published: true,
    created_at: new Date().toISOString(),
    genres,
    categories: [{ id: "cat_non_translated", name: "Original Language", slug: "non-translated" }],
  };
}

export async function loadAxisMobileMovieDetail(
  slugOrId: string,
  request: Request,
): Promise<Movie | null> {
  const detailPath = parseAxisMobileMovieSlug(slugOrId);
  if (!detailPath) return null;
  try {
    const details = await getAxisDetails(detailPath);
    return mapAxisDetailsToMobileMovie(details, request);
  } catch {
    return null;
  }
}

export async function loadAxisMobileSeriesDetail(
  slugOrId: string,
  request: Request,
): Promise<Record<string, unknown> | null> {
  const detailPath = parseAxisMobileSeriesSlug(slugOrId);
  if (!detailPath) return null;
  try {
    const [details, seasonsRes] = await Promise.all([
      getAxisDetails(detailPath),
      getAxisSeasons(detailPath).catch(() => ({
        seasonCount: 1,
        totalEpisodes: 1,
        globalResolutions: [],
        seasons: [{ season: 1, maxEp: 1, availableResolutions: [] }],
      })),
    ]);

    const poster = resolveMobileAssetUrl(details.cover || "", request);
    const backdrop = resolveMobileAssetUrl(details.trailer?.cover || details.cover || "", request);
    const episodes: Array<Record<string, unknown>> = [];
    for (const s of seasonsRes.seasons) {
      const maxEp = Math.min(Math.max(1, s.maxEp), 60);
      for (let epNum = 1; epNum <= maxEp; epNum += 1) {
        episodes.push({
          id: toAxisMobileEpisodeId(details.detailPath, s.season, epNum),
          series_id: toAxisMobileSeriesSlug(details.detailPath),
          season_number: s.season,
          episode_number: epNum,
          title: `Episode ${epNum}`,
          description: "",
          duration_minutes: 0,
          thumbnail_url: backdrop,
        });
      }
    }

    return {
      id: toAxisMobileSeriesSlug(details.detailPath),
      slug: toAxisMobileSeriesSlug(details.detailPath),
      title: details.title,
      description: details.description || "",
      release_year: parseReleaseYear(details.releaseDate),
      age_rating: "TV-14",
      rating: Number.parseFloat(details.imdbRating || "0") || 0,
      genre: details.genre || "",
      vj_name: "",
      episode_count: episodes.length,
      cast_members: details.cast.map((c) => c.name).filter(Boolean).slice(0, 12),
      poster_url: poster,
      backdrop_url: backdrop,
      trailer_url: details.trailer?.url ? resolveMobileAssetUrl(details.trailer.url, request) : "",
      is_featured: false,
      episodes,
    };
  } catch {
    return null;
  }
}

export async function loadAxisMobileCatalog(params: {
  type: string;
  q: string;
  genreSlug: string;
  yearFilter: number | null;
  sort: string;
  page: number;
  limit: number;
  plans: unknown[];
  request: Request;
}): Promise<Record<string, unknown>> {
  const { type, q, genreSlug, yearFilter, sort, page, limit, plans, request } = params;

  const axisSort =
    sort === "rating"
      ? "rating"
      : sort === "popular"
        ? "trending"
        : sort === "newest" || sort === "latest"
          ? "latest"
          : undefined;

  if (q) {
    const res = await searchAxis({
      q,
      type: type === "movies" ? "movie" : type === "series" ? "tv" : undefined,
      page,
    }).catch(() => ({ page, count: 0, hasMore: false, results: [] as AxisSubject[] }));

    const movies = res.results
      .filter((r) => r.type !== "tv")
      .map((r) => mapAxisSubjectToMobileMovie(r, request));
    const series = res.results
      .filter((r) => r.type === "tv")
      .map((r) => mapAxisSubjectToMobileSeries(r, request));

    return {
      movies,
      series,
      genres: [],
      categories: [],
      vjs: [],
      years: [],
      genreSections: [],
      plans: [],
      totalMovies: movies.length,
      totalSeries: series.length,
      page,
      limit,
      hasMoreMovies: res.hasMore && movies.length > 0,
      hasMoreSeries: res.hasMore && series.length > 0,
    };
  }

  if (type === "movies" || type === "series") {
    const browseRes = await browseAxis({
      type: type === "series" ? "tv" : "movie",
      genre: genreSlug || undefined,
      year: yearFilter ? String(yearFilter) : undefined,
      sort: axisSort,
      page,
    }).catch(() => ({ page, count: 0, hasMore: false, results: [] as AxisSubject[] }));

    const movies =
      type === "movies"
        ? browseRes.results.map((r) => mapAxisSubjectToMobileMovie(r, request))
        : [];
    const series =
      type === "series"
        ? browseRes.results.map((r) => mapAxisSubjectToMobileSeries(r, request))
        : [];

    return {
      movies,
      series,
      genres: [],
      categories: [],
      vjs: [],
      years: [],
      genreSections: [],
      plans: [],
      totalMovies: browseRes.hasMore ? page * limit + limit : movies.length,
      totalSeries: browseRes.hasMore ? page * limit + limit : series.length,
      page,
      limit,
      hasMoreMovies: type === "movies" && browseRes.hasMore && movies.length > 0,
      hasMoreSeries: type === "series" && browseRes.hasMore && series.length > 0,
    };
  }

  // Home / Facets: combine Axis home banners + sections + filters
  const [homeRes, filtersRes, browseMoviesRes, browseSeriesRes] = await Promise.all([
    getAxisHome().catch(() => ({ bannerCount: 0, banners: [], sections: [], hasSportLive: false })),
    getAxisFilters().catch(() => ({ genres: [], countries: [], years: [], sortOptions: [] })),
    browseAxis({ type: "movie", page: 1 }).catch(() => ({
      page: 1,
      count: 0,
      hasMore: false,
      results: [] as AxisSubject[],
    })),
    browseAxis({ type: "tv", page: 1 }).catch(() => ({
      page: 1,
      count: 0,
      hasMore: false,
      results: [] as AxisSubject[],
    })),
  ]);

  const seenMovies = new Set<string>();
  const seenSeries = new Set<string>();
  const movies: Movie[] = [];
  const series: Array<Record<string, unknown>> = [];

  const addSubject = (item: AxisSubject, featured = false) => {
    if (!item.detailPath) return;
    if (item.type === "tv") {
      if (seenSeries.has(item.detailPath)) return;
      seenSeries.add(item.detailPath);
      series.push(mapAxisSubjectToMobileSeries(item, request, featured));
    } else {
      if (seenMovies.has(item.detailPath)) return;
      seenMovies.add(item.detailPath);
      movies.push(mapAxisSubjectToMobileMovie(item, request, featured));
    }
  };

  for (const b of homeRes.banners) addSubject(b, true);
  for (const sec of homeRes.sections) {
    if (sec.type === "subjects" && Array.isArray(sec.items)) {
      for (const item of sec.items) addSubject(item, false);
    }
  }
  for (const m of browseMoviesRes.results) addSubject(m, false);
  for (const s of browseSeriesRes.results) addSubject(s, false);

  const genreSections = homeRes.sections
    .filter((sec) => sec.type === "subjects" && sec.items.length > 0)
    .slice(0, 8)
    .map((sec) => {
      const slug = slugifyCatalogLabel(sec.title);
      const secMovies = sec.items
        .filter((i) => i.type !== "tv")
        .slice(0, 15)
        .map((i) => mapAxisSubjectToMobileMovie(i, request));
      return {
        id: `axis_sec_${slug}`,
        name: sec.title,
        slug,
        count: secMovies.length,
        movies: secMovies,
      };
    })
    .filter((s) => s.movies.length > 0);

  const genres = filtersRes.genres
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => {
      const slug = slugifyCatalogLabel(name);
      return { id: `genre_${slug}`, name, slug, count: 0 };
    });

  const years = filtersRes.years
    .map((y) => Number.parseInt(y, 10))
    .filter((y) => Number.isFinite(y) && y >= 1900 && y <= 2100)
    .map((year) => ({ year, movieCount: 0, seriesCount: 0, totalCount: 0 }));

  return {
    movies: movies.slice(0, limit),
    series: series.slice(0, Math.min(limit, 24)),
    genres,
    categories: [
      {
        id: "cat_non_translated",
        name: "Original Language",
        slug: "non-translated",
        description: "Original-language international movies and series",
        count: movies.length,
      },
    ],
    vjs: [],
    years,
    genreSections,
    plans,
    totalMovies: Math.max(movies.length, browseMoviesRes.hasMore ? movies.length + 24 : movies.length),
    totalSeries: Math.max(series.length, browseSeriesRes.hasMore ? series.length + 24 : series.length),
    page,
    limit,
    hasMoreMovies: browseMoviesRes.hasMore || movies.length > limit,
    hasMoreSeries: browseSeriesRes.hasMore || series.length > 24,
  };
}

export async function resolveAxisMobileStream(params: {
  movieId?: string | null;
  episodeId?: string | null;
  premium: boolean;
}): Promise<{ ok: boolean; url?: string; fallbackUrl?: string; message?: string }> {
  let detailPath: string | null = null;
  let type: "movie" | "tv" = "movie";
  let season: number | undefined;
  let episode: number | undefined;

  if (params.episodeId && isAxisMobileEpisodeId(params.episodeId)) {
    const parsed = parseAxisMobileEpisodeId(params.episodeId);
    if (!parsed) return { ok: false, message: "Episode not found." };
    detailPath = parsed.detailPath;
    type = "tv";
    season = parsed.season;
    episode = parsed.episode;
  } else if (params.movieId && isAxisMobileMovieId(params.movieId)) {
    detailPath = parseAxisMobileMovieSlug(params.movieId);
    type = "movie";
  }

  if (!detailPath) {
    return { ok: false, message: "Title not found." };
  }

  try {
    const streamRes = await getAxisStream({ detailPath, type, season, episode });
    const playable = pickPlayableQualities(streamRes);
    const primary = playable.recommended?.url ?? playable.qualities[0]?.url ?? streamRes.best_free?.url;
    const fallback = playable.qualities.find((q) => q.url !== primary)?.url;
    if (!primary) {
      return { ok: false, message: "No playable stream is currently available for this title." };
    }
    return {
      ok: true,
      url: primary,
      fallbackUrl: fallback,
    };
  } catch {
    return {
      ok: false,
      message: "Stream is temporarily unavailable. Please try again in a moment.",
    };
  }
}
