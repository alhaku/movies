import { describe, expect, it } from "vitest";
import {
  normaliseMovie,
  normaliseSeriesCard,
  normalizeVjLabel,
  parseSeriesGenres,
} from "@/lib/catalog";
import { parseBrowseSearch } from "@/lib/search-params";
import { filterMovies } from "@/components/ms/MovieBrowser";

describe("Unified search & facet helpers", () => {
  it("normalizes VJ labels cleanly and filters generic Luganda placeholders", () => {
    expect(normalizeVjLabel("VJ Junior")).toBe("Junior");
    expect(normalizeVjLabel("vj. Ice P")).toBe("Ice P");
    expect(normalizeVjLabel("Emmy")).toBe("Emmy");
    expect(normalizeVjLabel("Luganda")).toBe("");
    expect(normalizeVjLabel("VJ Luganda")).toBe("");
    expect(normalizeVjLabel("")).toBe("");
  });

  it("parses multi-genre series strings into deduplicated slugs", () => {
    expect(parseSeriesGenres("Action, Drama / Sci-Fi")).toEqual([
      { name: "Action", slug: "action" },
      { name: "Drama", slug: "drama" },
      { name: "Sci-Fi", slug: "sci-fi" },
    ]);
    expect(parseSeriesGenres("Crime | crime")).toEqual([{ name: "Crime", slug: "crime" }]);
    expect(parseSeriesGenres("N/A")).toEqual([]);
  });

  it("normalizes series cards with episode counts, genres, and clean VJ names", () => {
    const card = normaliseSeriesCard({
      id: "s1",
      slug: "queen-of-the-south-mw-4131",
      title: "Queen of the South",
      genre: "Crime, Drama",
      vj_name: "VJ Junior",
      release_year: 2021,
      rating: 8.4,
      episodes: [{ id: "e1" }, { id: "e2" }, { id: "e3" }],
    });
    expect(card.vj_name).toBe("Junior");
    expect(card.episode_count).toBe(3);
    expect(card.genres).toEqual([
      { name: "Crime", slug: "crime" },
      { name: "Drama", slug: "drama" },
    ]);
  });

  it("parses browse search params including media type", () => {
    expect(parseBrowseSearch({ q: "action", type: "series", vj: "Junior", year: 2024 })).toEqual({
      q: "action",
      type: "series",
      genre: undefined,
      category: undefined,
      year: "2024",
      vj: "Junior",
      sort: undefined,
      page: undefined,
    });
    expect(parseBrowseSearch({ type: "invalid" }).type).toBeUndefined();
  });

  it("matches multi-token queries including 'VJ <name>' and genre + year combinations", () => {
    const movies = [
      normaliseMovie({
        id: "m1",
        slug: "pele",
        title: "Pele Birth of a Legend",
        release_year: 2024,
        vj_name: "VJ Junior",
        rating: 8.1,
        movie_genres: [{ genres: { id: "g1", name: "Drama", slug: "drama" } }],
        movie_categories: [{ categories: { id: "c1", name: "Trending", slug: "trending" } }],
      }),
      normaliseMovie({
        id: "m2",
        slug: "come-play",
        title: "Come Play",
        release_year: 2026,
        vj_name: "Emmy",
        rating: 7.4,
        movie_genres: [{ genres: { id: "g2", name: "Horror", slug: "horror" } }],
      }),
    ];

    expect(filterMovies(movies, { q: "VJ Junior" }).map((m) => m.id)).toEqual(["m1"]);
    expect(filterMovies(movies, { q: "drama 2024" }).map((m) => m.id)).toEqual(["m1"]);
    expect(filterMovies(movies, { q: "horror emmy" }).map((m) => m.id)).toEqual(["m2"]);
    expect(filterMovies(movies, { q: "trending" }).map((m) => m.id)).toEqual(["m1"]);
  });
});
