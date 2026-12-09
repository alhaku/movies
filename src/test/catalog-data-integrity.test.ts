import { describe, expect, it } from "vitest";
import {
  assessDirectRecordIntegrity,
  classifyStreamingUrl,
  detectTitleMismatch,
  doesDirectRecordMatchMovie,
  hasConflictingVj,
  type ParsedMovieLinkRecord,
} from "@/lib/direct-cdn";
import { buildPosterFallbackUrl } from "@/lib/cdn";
import {
  getDirectCdnCatalogMovies,
  lookupDirectCdnMovieByIdOrSlug,
  mergeDbMoviesWithDirectCdnCatalog,
} from "@/lib/direct-cdn.server";
import { handlePosterRequest } from "@/routes/api/poster";
import { normaliseMovie, type Movie } from "@/lib/catalog";

function makeRecord(overrides: Partial<ParsedMovieLinkRecord>): ParsedMovieLinkRecord {
  const url = overrides.playbackUrl ?? overrides.rawUrl ?? "https://s6.stream.example/movie.mp4";
  const classification = classifyStreamingUrl(url);
  return {
    lineNumber: 1,
    externalMovieId: "10001",
    title: "Sample Movie",
    vjName: "VJ Junior",
    category: "Action",
    rawUrl: url,
    playbackUrl: classification.normalizedUrl,
    alternativeUrls: [],
    urlKind: classification.kind,
    cdnDomain: classification.cdnDomain,
    isPlayableDirect: classification.isPlayableDirect,
    isDuplicateId: false,
    duplicateLines: [],
    invalidReason: classification.reason,
    ...overrides,
  };
}

describe("Movie catalogue data integrity & matching", () => {
  it("rejects cross-namespace numeric ID collisions with mismatched titles", () => {
    const collisions: Array<{
      dbMovie: { title: string; vj_name: string; slug: string; munowatch_id: string };
      txtRecord: ParsedMovieLinkRecord;
    }> = [
      {
        dbMovie: {
          title: "Saw X",
          vj_name: "Emmy",
          slug: "saw-x-mw-43166",
          munowatch_id: "43166",
        },
        txtRecord: makeRecord({
          externalMovieId: "43166",
          title: "The Master's Sun 11",
          vjName: "VJ Eddy",
          playbackUrl: "https://s6.example/The%20Masters%20Sun%2011%20VJ%20Eddy.mp4",
        }),
      },
      {
        dbMovie: {
          title: "Tommy Boy",
          vj_name: "Kevo",
          slug: "tommy-boy-mw-37727",
          munowatch_id: "37727",
        },
        txtRecord: makeRecord({
          externalMovieId: "37727",
          title: "Love 020 3-4",
          vjName: "VJ Mox",
          playbackUrl: "https://s6.example/LOVE%20O20%203-4.mp4",
        }),
      },
      {
        dbMovie: {
          title: "Kill Will",
          vj_name: "Muba",
          slug: "kill-will-mw-67467",
          munowatch_id: "67467",
        },
        txtRecord: makeRecord({
          externalMovieId: "67467",
          title: "My Girlfriend Is An Alien 15",
          vjName: "VJ Ivo",
          playbackUrl: "https://s6.example/MY%20GIRLFRIEND%20IS%20AN%20ALIEN%2015.mp4",
        }),
      },
      {
        dbMovie: {
          title: "Hidden Figures",
          vj_name: "Ulio",
          slug: "hidden-figures-mw-59209",
          munowatch_id: "59209",
        },
        txtRecord: makeRecord({
          externalMovieId: "59209",
          title: "The Oval 59",
          vjName: "VJ Pauleta",
          playbackUrl: "https://s6.example/The%20Oval%2059.mp4",
        }),
      },
      {
        dbMovie: {
          title: "Mafia Wars",
          vj_name: "Ice P",
          slug: "mafia-wars-mw-55335",
          munowatch_id: "55335",
        },
        txtRecord: makeRecord({
          externalMovieId: "55335",
          title: "Homeland 69",
          vjName: "VJ Tom",
          playbackUrl: "https://s6.example/Homeland%2069.mp4",
        }),
      },
    ];

    for (const { dbMovie, txtRecord } of collisions) {
      expect(detectTitleMismatch(dbMovie.title, txtRecord.title).mismatch).toBe(true);
      expect(doesDirectRecordMatchMovie(dbMovie, txtRecord)).toBe(false);
    }
  });

  it("prevents short titles from falsely matching unrelated longer titles", () => {
    expect(detectTitleMismatch("It", "Spirit").mismatch).toBe(true);
    expect(detectTitleMismatch("Up", "Backup Plan").mismatch).toBe(true);
    expect(detectTitleMismatch("Saw", "Chainsaw Massacre").mismatch).toBe(true);
    expect(detectTitleMismatch("Cell", "Cell (2016)").mismatch).toBe(false);
    expect(
      detectTitleMismatch("Insidious: Out of the Further", "Insidious Out Of The Further").mismatch,
    ).toBe(false);
  });

  it("accepts genuine same-movie ID + title + VJ matches and rejects conflicting VJs", () => {
    const validRecord = makeRecord({
      externalMovieId: "67926",
      title: "Caddo Lake",
      vjName: "VJ Junior",
      playbackUrl: "https://s6.example/Caddo.Lake.2024.VJ.Junior.mp4",
    });

    expect(
      doesDirectRecordMatchMovie(
        {
          title: "Caddo Lake",
          vj_name: "Junior",
          slug: "caddo-lake-mw-67926",
          munowatch_id: "67926",
        },
        validRecord,
      ),
    ).toBe(true);

    expect(hasConflictingVj("Junior", "VJ Emmy")).toBe(true);
    expect(
      doesDirectRecordMatchMovie(
        {
          title: "Caddo Lake",
          vj_name: "Emmy",
          slug: "caddo-lake-mw-67926",
          munowatch_id: "67926",
        },
        validRecord,
      ),
    ).toBe(false);
  });

  it("flags self-contradicting corrupted movieslinks.txt records while preserving opaque CDN filenames", () => {
    const corruptedBogusSuffix = makeRecord({
      externalMovieId: "83189",
      title: "Are You The One 51717",
      vjName: "VJ Little T",
      playbackUrl: "https://s6.example/LOGAN%20LUCKY%20HD%202024%20VJ-ULIO.mp4",
    });
    expect(assessDirectRecordIntegrity(corruptedBogusSuffix).ok).toBe(false);

    const corruptedTitleVsFile = makeRecord({
      externalMovieId: "83177",
      title: "Lovers Of The Red Sky 33493",
      vjName: "VJ Ivo",
      playbackUrl: "https://s6.example/Ballerina.2025%20VJ%20EMMY.mp4",
    });
    expect(assessDirectRecordIntegrity(corruptedTitleVsFile).ok).toBe(false);

    const corruptedVjVsFile = makeRecord({
      externalMovieId: "80097",
      title: "Antboy",
      vjName: "VJ Uncle T",
      playbackUrl: "https://s6.example/Antboy%201%20VJ%20SOUL%20MUKANO.mp4",
    });
    expect(assessDirectRecordIntegrity(corruptedVjVsFile).ok).toBe(false);

    // Valid record with opaque hash filename must NOT be rejected
    const opaqueHashValid = makeRecord({
      externalMovieId: "7495",
      title: "Strike",
      vjName: "VJ Junior",
      playbackUrl: "https://cdn.example/0ff44~16.mp4",
    });
    expect(assessDirectRecordIntegrity(opaqueHashValid).ok).toBe(true);

    // Valid record with /download endpoint must NOT be rejected
    const downloadPathValid = makeRecord({
      externalMovieId: "82278",
      title: "Kill Will",
      vjName: "VJ Muba",
      playbackUrl: "https://storage.example/files/82278/download",
    });
    expect(assessDirectRecordIntegrity(downloadPathValid).ok).toBe(true);
  });

  it("never resolves a mismatched -mw-<id> slug suffix to a different movie", () => {
    // 43166 in movieslinks.txt is "The Master's Sun 11", NOT "Saw X"
    expect(lookupDirectCdnMovieByIdOrSlug("saw-x-mw-43166")).toBeNull();
    // 83189 is a corrupted "Are You The One 51717" record and must not be exposed
    expect(lookupDirectCdnMovieByIdOrSlug("83189")).toBeNull();
  });

  it("keeps merged catalog free of duplicate IDs and duplicate slugs", () => {
    const dbMovie: Movie = normaliseMovie({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Caddo Lake",
      slug: "caddo-lake-mw-67926",
      description: "A verified DB movie.",
      poster_url: "https://apposters.b-cdn.net/caddo-lake.jpg",
      backdrop_url: "https://apposters.b-cdn.net/caddo-lake.jpg",
      release_year: 2024,
      vj_name: "Junior",
      munowatch_id: "67926",
      external_movie_id: "67926",
      published: true,
    });

    const merged = mergeDbMoviesWithDirectCdnCatalog([dbMovie]);
    const ids = new Set<string>();
    const slugs = new Set<string>();
    for (const m of merged) {
      expect(m.id.length).toBeGreaterThan(0);
      expect(m.slug.length).toBeGreaterThan(0);
      expect(ids.has(m.id)).toBe(false);
      expect(slugs.has(m.slug)).toBe(false);
      ids.add(m.id);
      slugs.add(m.slug);
    }
  });

  it("isolates fallback posters strictly by canonical movie ID and VJ without fuzzy external redirects", async () => {
    const urlA = buildPosterFallbackUrl({
      id: "aaaa0000-0000-4000-8000-000000000001",
      title: "Shadow Force",
      vj: "Junior",
      year: 2025,
      kind: "movie",
    });
    const urlB = buildPosterFallbackUrl({
      id: "bbbb0000-0000-4000-8000-000000000002",
      title: "Shadow Force",
      vj: "Emmy",
      year: 2025,
      kind: "movie",
    });

    expect(urlA).toContain("id=aaaa0000-0000-4000-8000-000000000001");
    expect(urlA).toContain("vj=Junior");
    expect(urlA).toContain("v=2");
    expect(urlB).toContain("id=bbbb0000-0000-4000-8000-000000000002");
    expect(urlB).toContain("vj=Emmy");

    const resA = await handlePosterRequest(new Request(`http://localhost:3000${urlA}`), false);
    const resB = await handlePosterRequest(new Request(`http://localhost:3000${urlB}`), false);

    // Never redirect to a fuzzy third-party IMDb/TVMaze poster
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(resA.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(resB.headers.get("Content-Type")).toContain("image/svg+xml");

    const etagA = resA.headers.get("ETag");
    const etagB = resB.headers.get("ETag");
    expect(etagA).toBeTruthy();
    expect(etagB).toBeTruthy();
    expect(etagA).not.toBe(etagB);

    const svgA = await resA.text();
    const svgB = await resB.text();
    expect(svgA).toContain("Shadow Force");
    expect(svgA).toContain("VJ Junior");
    expect(svgB).toContain("Shadow Force");
    expect(svgB).toContain("VJ Emmy");

    // Verify 304 conditional cache hit with exact ETag
    const res304 = await handlePosterRequest(
      new Request(`http://localhost:3000${urlA}`, {
        headers: { "If-None-Match": etagA! },
      }),
      false,
    );
    expect(res304.status).toBe(304);
  });

  it("verifies 25+ distinct real movies across 10+ VJs have consistent ID, title, VJ, poster, and playback URL", () => {
    const movies = getDirectCdnCatalogMovies();
    expect(movies.length).toBeGreaterThan(1000);

    // Pick at least 25 distinct movies covering at least 10 different VJs
    const selected: Movie[] = [];
    const perVjCount = new Map<string, number>();

    for (const movie of movies) {
      const vj = (movie.vj_name ?? "").trim();
      if (!vj) continue;
      const count = perVjCount.get(vj) ?? 0;
      if (count >= 3) continue;
      perVjCount.set(vj, count + 1);
      selected.push(movie);
      if (selected.length >= 28 && perVjCount.size >= 10) break;
    }

    expect(selected.length).toBeGreaterThanOrEqual(25);
    expect(perVjCount.size).toBeGreaterThanOrEqual(10);

    const seenIds = new Set<string>();
    const seenSlugs = new Set<string>();
    const seenPlaybackUrls = new Set<string>();

    for (const movie of selected) {
      // 1. Unique stable ID and slug
      expect(movie.id).toMatch(/^[0-9a-f-]{36}$/i);
      expect(seenIds.has(movie.id)).toBe(false);
      expect(seenSlugs.has(movie.slug)).toBe(false);
      seenIds.add(movie.id);
      seenSlugs.add(movie.slug);

      // 2. Lookup by slug and by UUID return the exact same canonical movie
      const bySlug = lookupDirectCdnMovieByIdOrSlug(movie.slug);
      const byId = lookupDirectCdnMovieByIdOrSlug(movie.id);
      expect(bySlug).not.toBeNull();
      expect(byId).not.toBeNull();
      expect(bySlug!.movie.id).toBe(movie.id);
      expect(byId!.movie.id).toBe(movie.id);
      expect(bySlug!.movie.title).toBe(movie.title);
      expect(bySlug!.movie.vj_name).toBe(movie.vj_name);
      expect(bySlug!.playbackUrl).toBe(byId!.playbackUrl);

      // 3. Poster URL is bound to the exact canonical movie ID, title, and VJ
      const posterUrl = new URL(`http://localhost:3000${movie.poster_url}`);
      expect(posterUrl.pathname).toBe("/api/poster");
      expect(posterUrl.searchParams.get("id")).toBe(movie.id);
      expect(posterUrl.searchParams.get("title")).toBe(movie.title);
      expect(posterUrl.searchParams.get("vj")).toBe(movie.vj_name);
      expect(posterUrl.searchParams.get("v")).toBe("2");

      // 4. Playback URL is direct, unique in the public index, and matches title + VJ
      expect(classifyStreamingUrl(bySlug!.playbackUrl).isPlayableDirect).toBe(true);
      expect(seenPlaybackUrls.has(bySlug!.playbackUrl)).toBe(false);
      seenPlaybackUrls.add(bySlug!.playbackUrl);
      expect(assessDirectRecordIntegrity(bySlug!.record).ok).toBe(true);
      expect(doesDirectRecordMatchMovie(movie, bySlug!.record)).toBe(true);
    }
  });
});
