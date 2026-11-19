// Server-only YOCINEMA catalogue synchronization service.
import {
  getEpisodes,
  getFacets,
  getMovie,
  listMovies,
  normaliseDurationMinutes,
  toProxyImageUrl,
  yocinemaBaseUrl,
  yocinemaConfigured,
  type YocinemaCastItem,
  type YocinemaEpisode,
  type YocinemaMovie,
} from "./yocinema.server";

export type SyncResult = {
  logId: string;
  status: "success" | "partial" | "failed";
  moviesSynced: number;
  seriesSynced: number;
  episodesSynced: number;
  newlyAdded: number;
  errors: string[];
};

let activeSync: Promise<SyncResult> | null = null;
let schedulerStarted = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "title"
  );
}

function parseYear(releaseDate?: string): number {
  if (!releaseDate) return new Date().getFullYear();
  const y = new Date(releaseDate).getUTCFullYear();
  return Number.isFinite(y) && y > 1900 ? y : new Date().getFullYear();
}

function parseGenres(raw?: string | string[]): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : raw.split(",");
  return list.map((g) => g.trim()).filter(Boolean);
}

function normaliseCast(cast?: YocinemaCastItem[]) {
  return (cast ?? []).map((c, idx) => ({
    name: c.name,
    role: c.role ?? "cast",
    character: c.character ?? "",
    castId: c.castId ?? "",
    avatarUrl: c.avatarUrl ? toProxyImageUrl(c.avatarUrl) : "",
    index: idx,
  }));
}

function normaliseCrew(crew?: YocinemaMovie["crew"]) {
  const mapList = (list?: YocinemaCastItem[]) =>
    (list ?? []).map((c) => ({
      name: c.name,
      role: c.role ?? "",
      castId: c.castId ?? "",
      avatarUrl: c.avatarUrl ? toProxyImageUrl(c.avatarUrl) : "",
    }));
  return {
    directors: mapList(crew?.directors),
    writers: mapList(crew?.writers),
    producers: mapList(crew?.producers),
  };
}

function collectEpisodes(detail: YocinemaMovie, fallbackList?: YocinemaEpisode[]): YocinemaEpisode[] {
  const out: YocinemaEpisode[] = [];
  if (Array.isArray(detail.seasons) && detail.seasons.length > 0) {
    for (const s of detail.seasons) {
      for (const ep of s.episodes ?? []) {
        out.push({ ...ep, season: ep.season ?? ep.seasonNumber ?? s.seasonNumber });
      }
    }
  } else if (Array.isArray(detail.episodes) && detail.episodes.length > 0) {
    out.push(...detail.episodes);
  } else if (fallbackList && fallbackList.length > 0) {
    out.push(...fallbackList);
  }
  return out;
}

export async function syncYocinemaCatalog(opts: {
  triggerType?: "manual" | "scheduled";
  maxPages?: number;
} = {}): Promise<SyncResult> {
  if (activeSync) return activeSync;

  const run = (async (): Promise<SyncResult> => {
    const triggerType = opts.triggerType ?? "manual";
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: logRow } = await supabaseAdmin
      .from("yocinema_sync_logs")
      .insert({
        status: "running",
        trigger_type: triggerType,
        movies_synced: 0,
        series_synced: 0,
        episodes_synced: 0,
        newly_added: 0,
        errors: [],
      })
      .select("id")
      .single();
    const logId = logRow?.id ?? crypto.randomUUID();

    if (!yocinemaConfigured()) {
      const msg = "YOCINEMA_API_KEY is not configured in server environment secrets.";
      await supabaseAdmin
        .from("yocinema_sync_logs")
        .update({
          finished_at: new Date().toISOString(),
          status: "failed",
          errors: [msg],
          last_error: msg,
        })
        .eq("id", logId);
      return {
        logId,
        status: "failed",
        moviesSynced: 0,
        seriesSynced: 0,
        episodesSynced: 0,
        newlyAdded: 0,
        errors: [msg],
      };
    }

    const errors: string[] = [];
    let moviesSynced = 0;
    let seriesSynced = 0;
    let episodesSynced = 0;
    let newlyAdded = 0;

    try {
      // 1. Ensure genres from YOCINEMA facets exist
      const genreMap = new Map<string, string>();
      const { data: existingGenres } = await supabaseAdmin.from("genres").select("id, name, slug");
      for (const g of existingGenres ?? []) genreMap.set(g.slug, g.id);

      const ensureGenre = async (name: string): Promise<string | null> => {
        const slug = slugify(name);
        if (genreMap.has(slug)) return genreMap.get(slug)!;
        const { data: inserted } = await supabaseAdmin
          .from("genres")
          .upsert({ name, slug }, { onConflict: "slug" })
          .select("id")
          .single();
        if (inserted?.id) {
          genreMap.set(slug, inserted.id);
          return inserted.id;
        }
        return null;
      };

      try {
        const facets = await getFacets();
        for (const g of facets.genres ?? []) await ensureGenre(g);
      } catch (e) {
        errors.push(`Facets fetch warning: ${e instanceof Error ? e.message : String(e)}`);
      }

      const categoryMap = new Map<string, string>();
      const { data: existingCats } = await supabaseAdmin.from("categories").select("id, slug");
      for (const c of existingCats ?? []) categoryMap.set(c.slug, c.id);

      const africanCountries = new Set([
        "uganda",
        "nigeria",
        "kenya",
        "south africa",
        "ghana",
        "tanzania",
        "rwanda",
        "egypt",
        "ethiopia",
        "morocco",
      ]);

      // 2. Walk catalogue pages
      let page = 1;
      let totalPages = 1;
      const maxPages = opts.maxPages ?? 50;

      while (page <= totalPages && page <= maxPages) {
        const list = await listMovies({ page, limit: 100, sort: "latest" });
        const items = list.movies ?? [];
        totalPages = list.pagination?.totalPages ?? 1;

        for (const summary of items) {
          try {
            // Respect rate limits gently
            await sleep(25);
            const detail = await getMovie(summary._id).catch(() => summary);
            const isSeries = (detail.type ?? summary.type) === "series";
            const nowIso = new Date().toISOString();
            const genresList = parseGenres(detail.genre ?? summary.genre);
            const castList = normaliseCast(detail.cast);
            const crewObj = normaliseCrew(detail.crew);
            const directorName =
              crewObj.directors[0]?.name ||
              castList.find((c) => c.role === "director")?.name ||
              "";
            const coverProxy = toProxyImageUrl(
              detail.cover || summary.cover || `${yocinemaBaseUrl()}/movies/${summary._id}/cover`,
            );
            const heroProxy = toProxyImageUrl(
              detail.heroImage || detail.stills || detail.cover || summary.cover,
            );
            const stillsProxy = toProxyImageUrl(detail.stills);

            if (!isSeries) {
              const { data: existingMovie } = await supabaseAdmin
                .from("movies")
                .select("id, slug, view_count, is_featured")
                .eq("yocinema_id", summary._id)
                .maybeSingle();

              const isFeatured =
                (Number(detail.trendingRank ?? 0) || 0) > 0 ||
                (moviesSynced < 3 && (Number(detail.imdbRating ?? summary.imdbRating ?? 0) || 0) >= 7.5);
              const movieFields = {
                title: detail.title || summary.title,
                description: detail.description ?? "",
                release_year: parseYear(detail.releaseDate ?? summary.releaseDate),
                duration_minutes: normaliseDurationMinutes(detail.duration ?? summary.duration),
                rating: Number(detail.imdbRating ?? summary.imdbRating ?? 7.0) || 7.0,
                imdb_rating_count: Number(detail.imdbRatingCount ?? 0) || 0,
                country: detail.country ?? summary.country ?? "",
                vj_name: detail.vjName ?? summary.vjName ?? "",
                cast_members: castList.filter((c) => c.role === "cast" || !c.role).map((c) => c.name),
                cast_details: castList,
                crew: crewObj,
                director: directorName,
                poster_url: coverProxy,
                backdrop_url: heroProxy || coverProxy,
                stills_url: stillsProxy,
                trailer_url: detail.trailerUrl ?? "",
                qualities: ["720p", "1080p"],
                is_featured: isFeatured,
                published: true,
                yocinema_id: summary._id,
                yocinema_synced_at: nowIso,
                updated_at: nowIso,
              };

              let movieId = existingMovie?.id;
              if (movieId) {
                await supabaseAdmin.from("movies").update(movieFields).eq("id", movieId);
              } else {
                const slug = `${slugify(movieFields.title)}-${summary._id.slice(-6)}`;
                const { data: inserted, error: insErr } = await supabaseAdmin
                  .from("movies")
                  .insert({ ...movieFields, slug, view_count: 0 })
                  .select("id")
                  .single();
                if (insErr) throw insErr;
                movieId = inserted.id;
                newlyAdded++;
              }

              // Sync genres
              if (movieId && genresList.length > 0) {
                const genreIds: string[] = [];
                for (const gName of genresList) {
                  const gid = await ensureGenre(gName);
                  if (gid) genreIds.push(gid);
                }
                if (genreIds.length > 0) {
                  await supabaseAdmin.from("movie_genres").delete().eq("movie_id", movieId);
                  await supabaseAdmin
                    .from("movie_genres")
                    .insert(genreIds.map((genre_id) => ({ movie_id: movieId!, genre_id })));
                }
              }

              // Sync categories
              if (movieId) {
                const catIds: string[] = [];
                const countryLower = movieFields.country.toLowerCase();
                if (
                  ((Number(detail.trendingRank ?? 0) || 0) > 0 || moviesSynced < 12) &&
                  categoryMap.has("trending")
                ) {
                  catIds.push(categoryMap.get("trending")!);
                }
                if (
                  Array.from(africanCountries).some((c) => countryLower.includes(c)) &&
                  categoryMap.has("african")
                ) {
                  catIds.push(categoryMap.get("african")!);
                }
                if (movieFields.rating >= 7.8 && categoryMap.has("staff-picks")) {
                  catIds.push(categoryMap.get("staff-picks")!);
                }
                if (catIds.length > 0) {
                  await supabaseAdmin.from("movie_categories").delete().eq("movie_id", movieId);
                  await supabaseAdmin
                    .from("movie_categories")
                    .insert(catIds.map((category_id) => ({ movie_id: movieId!, category_id })));
                }
              }

              // Sync media_source reference
              if (movieId) {
                const { data: existingSrc } = await supabaseAdmin
                  .from("media_sources")
                  .select("id")
                  .eq("movie_id", movieId)
                  .maybeSingle();
                const srcPayload = {
                  yocinema_movie_id: summary._id,
                  video_url: detail.streamUrl ?? `${yocinemaBaseUrl()}/movies/${summary._id}/play?type=translated`,
                };
                if (existingSrc) {
                  await supabaseAdmin.from("media_sources").update(srcPayload).eq("id", existingSrc.id);
                } else {
                  await supabaseAdmin
                    .from("media_sources")
                    .insert({ movie_id: movieId, ...srcPayload });
                }
              }
              moviesSynced++;
            } else {
              // Series
              const { data: existingSeries } = await supabaseAdmin
                .from("series")
                .select("id, slug, is_featured")
                .eq("yocinema_id", summary._id)
                .maybeSingle();

              const seriesFields = {
                title: detail.title || summary.title,
                description: detail.description ?? "",
                release_year: parseYear(detail.releaseDate ?? summary.releaseDate),
                rating: Number(detail.imdbRating ?? summary.imdbRating ?? 7.0) || 7.0,
                imdb_rating_count: Number(detail.imdbRatingCount ?? 0) || 0,
                country: detail.country ?? "",
                vj_name: detail.vjName ?? summary.vjName ?? "",
                genre: genresList[0] ?? "Drama",
                cast_members: castList.filter((c) => c.role === "cast" || !c.role).map((c) => c.name),
                cast_details: castList,
                crew: crewObj,
                poster_url: coverProxy,
                backdrop_url: heroProxy || coverProxy,
                published: true,
                yocinema_id: summary._id,
                yocinema_synced_at: nowIso,
              };

              let seriesId = existingSeries?.id;
              if (seriesId) {
                await supabaseAdmin.from("series").update(seriesFields).eq("id", seriesId);
              } else {
                const slug = `${slugify(seriesFields.title)}-${summary._id.slice(-6)}`;
                const { data: inserted, error: insErr } = await supabaseAdmin
                  .from("series")
                  .insert({ ...seriesFields, slug, is_featured: false })
                  .select("id")
                  .single();
                if (insErr) throw insErr;
                seriesId = inserted.id;
                newlyAdded++;
              }

              // Fetch/sync episodes
              let rawEps = collectEpisodes(detail);
              if (rawEps.length === 0) {
                const epRes = await getEpisodes(summary._id).catch(() => ({ episodes: [] }));
                rawEps = epRes.episodes ?? [];
              }

              if (seriesId) {
                for (const ep of rawEps) {
                  const seasonNum = Number(ep.season ?? ep.seasonNumber ?? 1) || 1;
                  const epNum = Number(ep.episode ?? ep.episodeNumber ?? 1) || 1;
                  const { data: existingEp } = await supabaseAdmin
                    .from("episodes")
                    .select("id")
                    .eq("series_id", seriesId)
                    .eq("season_number", seasonNum)
                    .eq("episode_number", epNum)
                    .maybeSingle();

                  const epFields = {
                    series_id: seriesId,
                    season_number: seasonNum,
                    episode_number: epNum,
                    title: ep.title?.trim() || `Season ${seasonNum} Episode ${epNum}`,
                    description: ep.description ?? "",
                    duration_minutes: normaliseDurationMinutes(ep.duration),
                    thumbnail_url: toProxyImageUrl(ep.still) || coverProxy,
                    yocinema_episode_id: ep._id ?? null,
                  };

                  let epId = existingEp?.id;
                  if (epId) {
                    await supabaseAdmin.from("episodes").update(epFields).eq("id", epId);
                  } else {
                    const { data: insertedEp } = await supabaseAdmin
                      .from("episodes")
                      .insert(epFields)
                      .select("id")
                      .single();
                    epId = insertedEp?.id;
                  }

                  if (epId) {
                    const { data: existingSrc } = await supabaseAdmin
                      .from("media_sources")
                      .select("id")
                      .eq("episode_id", epId)
                      .maybeSingle();
                    const srcPayload = {
                      yocinema_movie_id: summary._id,
                      yocinema_season: seasonNum,
                      yocinema_episode: epNum,
                      video_url:
                        ep.streamUrl ??
                        `${yocinemaBaseUrl()}/movies/${summary._id}/episodes/${seasonNum}/${epNum}/play?type=translated`,
                    };
                    if (existingSrc) {
                      await supabaseAdmin
                        .from("media_sources")
                        .update(srcPayload)
                        .eq("id", existingSrc.id);
                    } else {
                      await supabaseAdmin
                        .from("media_sources")
                        .insert({ episode_id: epId, ...srcPayload });
                    }
                    episodesSynced++;
                  }
                }
              }
              seriesSynced++;
            }
          } catch (itemErr) {
            const msg = `${summary.title} (${summary._id}): ${itemErr instanceof Error ? itemErr.message : String(itemErr)}`;
            errors.push(msg);
          }
        }

        page++;
        if (page <= totalPages && page <= maxPages) await sleep(200);
      }

      const status: SyncResult["status"] =
        errors.length === 0 ? "success" : moviesSynced + seriesSynced > 0 ? "partial" : "failed";

      await supabaseAdmin
        .from("yocinema_sync_logs")
        .update({
          finished_at: new Date().toISOString(),
          status,
          movies_synced: moviesSynced,
          series_synced: seriesSynced,
          episodes_synced: episodesSynced,
          newly_added: newlyAdded,
          errors: errors.slice(0, 50),
          last_error: errors[0] ?? null,
        })
        .eq("id", logId);

      return { logId, status, moviesSynced, seriesSynced, episodesSynced, newlyAdded, errors };
    } catch (fatalErr) {
      const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
      errors.push(msg);
      await supabaseAdmin
        .from("yocinema_sync_logs")
        .update({
          finished_at: new Date().toISOString(),
          status: "failed",
          movies_synced: moviesSynced,
          series_synced: seriesSynced,
          episodes_synced: episodesSynced,
          newly_added: newlyAdded,
          errors: errors.slice(0, 50),
          last_error: msg,
        })
        .eq("id", logId);
      return { logId, status: "failed", moviesSynced, seriesSynced, episodesSynced, newlyAdded, errors };
    }
  })().finally(() => {
    activeSync = null;
  });

  activeSync = run;
  return run;
}

/** Starts a lightweight 6-hour background sync timer in long-lived Node runtime when YOCINEMA_API_KEY is configured. */
export function ensureYocinemaScheduler() {
  if (schedulerStarted) return;
  if (typeof process === "undefined" || process.env["VITEST"] || !yocinemaConfigured()) return;
  schedulerStarted = true;
  const SIX_HOURS = 6 * 60 * 60 * 1000;
  const timer = setInterval(() => {
    syncYocinemaCatalog({ triggerType: "scheduled" }).catch((err) => {
      console.error("[YOCINEMA Scheduled Sync] failed:", err);
    });
  }, SIX_HOURS);
  if (typeof timer === "object" && "unref" in timer) timer.unref();
}
