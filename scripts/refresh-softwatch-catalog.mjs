#!/usr/bin/env node
// Harvests the complete SoftWatch backup catalog (dashboard + /api/movies + /api/series + A-Z/0-9 search index)
// into public/assets/aistudio/softwatch_catalog_index.json so the site instantly surfaces all movies
// and multi-episode series with playable MP4 URLs.

import fs from "node:fs";
import path from "node:path";

const BASE = "https://softwatch.ai.studio";
const OUT_PATH = path.resolve(process.cwd(), "public/assets/aistudio/softwatch_catalog_index.json");
const SNAPSHOT_PATH = path.resolve(process.cwd(), "public/assets/aistudio/dashboard_96787ba3.json");

async function fetchJson(endpoint, timeoutMs = 12_000) {
  const res = await fetch(`${BASE}${endpoint}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "MovieStream/1.0 (+https://moviestream.app)",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("json")) return null;
  return res.json();
}

function episodeCountOf(series) {
  const inline = (series.seasons || []).reduce((sum, s) => sum + (s.episodes?.length || 0), 0);
  return Math.max(inline, Number(series.totalEpisodesCount || 0));
}

function mergeSeries(prev, next) {
  if (!prev) return next;
  const prevEps = episodeCountOf(prev);
  const nextEps = episodeCountOf(next);
  // Keep whichever record has the richer seasons/episodes list
  if (nextEps > prevEps) {
    return { ...prev, ...next };
  }
  const prevInline = (prev.seasons || []).reduce((sum, s) => sum + (s.episodes?.length || 0), 0);
  const nextInline = (next.seasons || []).reduce((sum, s) => sum + (s.episodes?.length || 0), 0);
  if (nextInline > prevInline) {
    return { ...prev, ...next };
  }
  return { ...next, ...prev, seasons: prev.seasons?.length ? prev.seasons : next.seasons };
}

function mergeMovie(prev, next) {
  if (!prev) return next;
  return {
    ...prev,
    ...next,
    playingurl: next.playingurl || prev.playingurl || next.videoUrl || prev.videoUrl || null,
    videoUrl: next.videoUrl || prev.videoUrl || next.playingurl || prev.playingurl || null,
    poster: next.poster || prev.poster,
    backdrop: next.backdrop || prev.backdrop,
    translator: next.translator || prev.translator,
    description: next.description || prev.description,
    genres: Array.from(new Set([...(prev.genres || []), ...(next.genres || [])])),
  };
}

async function main() {
  console.log("Fetching SoftWatch dashboard, movies, and series...");
  const [dashboard, moviesApi, seriesApi] = await Promise.all([
    fetchJson("/api/dashboard"),
    fetchJson("/api/movies?limit=1000"),
    fetchJson("/api/series?limit=1000"),
  ]);

  const moviesById = new Map();
  const seriesById = new Map();

  // Seed from existing bundled snapshot first so previously indexed titles aren't lost
  if (fs.existsSync(SNAPSHOT_PATH)) {
    try {
      const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8"));
      for (const k of [
        "featured",
        "latestUploads",
        "popularMovies",
        "actionMovies",
        "sciFiMovies",
        "romanceDrama",
        "horrorThriller",
        "vjTranslated",
      ]) {
        for (const m of snap[k] || []) {
          if (m && m.id != null) moviesById.set(String(m.id), mergeMovie(moviesById.get(String(m.id)), m));
        }
      }
      for (const s of snap.popularSeries || []) {
        if (s && s.id != null) seriesById.set(String(s.id), mergeSeries(seriesById.get(String(s.id)), s));
      }
    } catch {
      // ignore invalid snapshot
    }
  }

  if (dashboard && typeof dashboard === "object") {
    for (const k of [
      "featured",
      "latestUploads",
      "popularMovies",
      "actionMovies",
      "sciFiMovies",
      "romanceDrama",
      "horrorThriller",
      "vjTranslated",
    ]) {
      for (const m of dashboard[k] || []) {
        if (m && m.id != null) moviesById.set(String(m.id), mergeMovie(moviesById.get(String(m.id)), m));
      }
    }
    for (const s of dashboard.popularSeries || []) {
      if (s && s.id != null) seriesById.set(String(s.id), mergeSeries(seriesById.get(String(s.id)), s));
    }
  }

  for (const m of moviesApi?.movies || []) {
    if (m && m.id != null) moviesById.set(String(m.id), mergeMovie(moviesById.get(String(m.id)), m));
  }
  for (const s of seriesApi?.series || []) {
    if (s && s.id != null) seriesById.set(String(s.id), mergeSeries(seriesById.get(String(s.id)), s));
  }

  // Sweep A-Z and 0-9 through /api/search in polite batches of 6
  const queries = "abcdefghijklmnopqrstuvwxyz0123456789".split("");
  console.log(`Sweeping ${queries.length} search buckets on SoftWatch...`);
  for (let i = 0; i < queries.length; i += 6) {
    const batch = queries.slice(i, i + 6);
    const results = await Promise.all(
      batch.map((q) => fetchJson(`/api/search?q=${encodeURIComponent(q)}`, 10_000).catch(() => null)),
    );
    for (const res of results) {
      if (!res || typeof res !== "object") continue;
      for (const m of res.movies || []) {
        if (m && m.id != null) moviesById.set(String(m.id), mergeMovie(moviesById.get(String(m.id)), m));
      }
      for (const s of res.series || []) {
        if (s && s.id != null) seriesById.set(String(s.id), mergeSeries(seriesById.get(String(s.id)), s));
      }
    }
  }

  // Hydrate any series whose inline episode list is shorter than its totalEpisodesCount
  const seriesNeedingDetail = [...seriesById.values()].filter((s) => {
    const inline = (s.seasons || []).reduce((sum, sec) => sum + (sec.episodes?.length || 0), 0);
    const total = Number(s.totalEpisodesCount || 0);
    return inline === 0 || (total > 0 && inline < total);
  });
  if (seriesNeedingDetail.length > 0) {
    console.log(`Hydrating full episode lists for ${seriesNeedingDetail.length} series...`);
    for (let i = 0; i < seriesNeedingDetail.length; i += 6) {
      const batch = seriesNeedingDetail.slice(i, i + 6);
      const details = await Promise.all(
        batch.map((s) => fetchJson(`/api/series/${encodeURIComponent(String(s.id))}`, 10_000).catch(() => null)),
      );
      for (const det of details) {
        if (det && det.id != null) {
          seriesById.set(String(det.id), mergeSeries(seriesById.get(String(det.id)), det));
        }
      }
    }
  }

  // Sort series so multi-episode series appear first, then by title
  const allSeries = [...seriesById.values()].sort((a, b) => {
    const diff = episodeCountOf(b) - episodeCountOf(a);
    if (diff !== 0) return diff;
    return String(a.title || "").localeCompare(String(b.title || ""));
  });

  // Collect all episode IDs belonging to indexed series so episodes are never duplicated as standalone movies
  const seriesEpisodeIds = new Set();
  for (const s of allSeries) {
    for (const sec of s.seasons || []) {
      for (const ep of sec.episodes || []) {
        if (ep?.id != null) seriesEpisodeIds.add(String(ep.id).trim());
      }
    }
  }

  const allMovies = [...moviesById.values()].filter((m) => {
    const id = String(m?.id ?? "").trim();
    if (!id || seriesEpisodeIds.has(id)) return false;
    return !(m.genres || []).some((g) => /^series$/i.test(String(g).trim()));
  });

  const totalEpisodes = allSeries.reduce(
    (sum, s) => sum + (s.seasons || []).reduce((acc, sec) => acc + (sec.episodes?.length || 0), 0),
    0,
  );
  const multiEpCount = allSeries.filter((s) => episodeCountOf(s) > 1).length;

  const payload = {
    harvestedAt: new Date().toISOString(),
    source: BASE,
    stats: {
      movies: allMovies.length,
      series: allSeries.length,
      multiEpisodeSeries: multiEpCount,
      episodes: totalEpisodes,
    },
    movies: allMovies,
    series: allSeries,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload), "utf8");
  const sizeKb = Math.round(fs.statSync(OUT_PATH).size / 1024);
  console.log(
    `Wrote ${OUT_PATH} (${sizeKb} KB): ${allMovies.length} movies, ${allSeries.length} series (${multiEpCount} multi-episode), ${totalEpisodes} episodes.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
