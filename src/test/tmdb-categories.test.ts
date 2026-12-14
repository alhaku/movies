import { describe, expect, it, vi } from "vitest";
import {
  fetchTmdbCategoryCatalog,
  resolveGenreOption,
} from "@/lib/tmdb-catalog.server";
import {
  getGenresForMediaType,
  TMDB_CATEGORY_OPTIONS,
  TMDB_MOVIE_GENRES,
  TMDB_TV_GENRES,
} from "@/lib/tmdb-categories";

describe("TMDB dynamic categories & genre discovery", () => {
  it("exposes Trending, Popular, Top Rated, New Releases and distinct Movie/TV genre lists", () => {
    expect(TMDB_CATEGORY_OPTIONS.map((c) => c.id)).toEqual([
      "trending",
      "popular",
      "top_rated",
      "new_releases",
    ]);
    expect(TMDB_MOVIE_GENRES.length).toBeGreaterThanOrEqual(15);
    expect(TMDB_TV_GENRES.length).toBeGreaterThanOrEqual(12);
    expect(getGenresForMediaType("movie")).toBe(TMDB_MOVIE_GENRES);
    expect(getGenresForMediaType("tv")).toBe(TMDB_TV_GENRES);

    expect(resolveGenreOption("movie", "action")?.id).toBe(28);
    expect(resolveGenreOption("movie", "28")?.slug).toBe("action");
    expect(resolveGenreOption("tv", "sci-fi")?.id).toBe(10765);
    expect(resolveGenreOption("movie", "all")).toBeNull();
  });

  it("queries TMDB v3 API directly for Trending, Top Rated, New Releases, and Genre discover when TMDB_API_KEY is set", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          page: 1,
          total_pages: 10,
          results: [
            {
              id: 68721,
              title: "Iron Man 3",
              overview: "Tony Stark faces the Mandarin.",
              release_date: "2013-04-18",
              poster_path: "/qhPtAc1TKbMPqNvcdXSOn9Bn7hZ.jpg",
              backdrop_path: "/backdrop.jpg",
              vote_average: 7.1,
              genre_ids: [28, 12, 878],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const trending = await fetchTmdbCategoryCatalog({
      mediaType: "movie",
      category: "trending",
      page: 1,
      env: { TMDB_API_KEY: "test-key-123" },
      fetchImpl: mockFetch,
    });
    expect(trending.provider).toBe("tmdb-v3");
    expect(requestedUrls[0]).toContain("/3/trending/movie/week");
    expect(trending.items[0]?.tmdbId).toBe(68721);
    expect(trending.items[0]?.genres).toEqual(["Action", "Adventure", "Sci-Fi"]);
    expect(trending.items[0]?.posterUrl).toBe(
      "https://image.tmdb.org/t/p/w500/qhPtAc1TKbMPqNvcdXSOn9Bn7hZ.jpg",
    );

    await fetchTmdbCategoryCatalog({
      mediaType: "movie",
      category: "top_rated",
      genre: "action",
      page: 2,
      env: { TMDB_API_KEY: "test-key-123" },
      fetchImpl: mockFetch,
    });
    expect(requestedUrls[1]).toContain("/3/discover/movie");
    expect(requestedUrls[1]).toContain("with_genres=28");
    expect(requestedUrls[1]).toContain("sort_by=vote_average.desc");
    expect(requestedUrls[1]).toContain("page=2");
  });

  it("falls back seamlessly to zero-key Cinemeta TMDB catalogs with moviedb_id, genres, and pagination", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          metas: [
            {
              id: "tt33764258",
              moviedb_id: 1368337,
              name: "The Odyssey",
              releaseInfo: "2026",
              genres: ["Action", "Adventure", "Drama"],
              imdbRating: "8.4",
              poster: "https://images.metahub.space/poster/medium/tt33764258/img",
              description: "Epic voyage home.",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const topRatedAction = await fetchTmdbCategoryCatalog({
      mediaType: "movie",
      category: "top_rated",
      genre: "action",
      page: 2,
      env: {},
      fetchImpl: mockFetch,
    });

    expect(topRatedAction.provider).toBe("cinemeta-tmdb");
    expect(requestedUrls[0]).toBe(
      "https://v3-cinemeta.strem.io/catalog/movie/imdbRating/genre=Action&skip=50.json",
    );
    expect(topRatedAction.items[0]?.tmdbId).toBe(1368337);
    expect(topRatedAction.items[0]?.imdbId).toBe("tt33764258");
    expect(topRatedAction.items[0]?.genres).toEqual(["Action", "Adventure", "Drama"]);
    expect(topRatedAction.items[0]?.rating).toBe(8.4);

    // TV Shows with Sci-Fi genre
    await fetchTmdbCategoryCatalog({
      mediaType: "tv",
      category: "trending",
      genre: "sci-fi",
      page: 1,
      env: {},
      fetchImpl: mockFetch,
    });
    expect(requestedUrls[1]).toBe(
      "https://v3-cinemeta.strem.io/catalog/series/top/genre=Sci-Fi.json",
    );
  });
});
