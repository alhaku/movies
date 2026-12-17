import { describe, expect, it } from "vitest";
import {
  mergeMobileCatalogPayloads,
  mergeUniqueCatalogItems,
  type MobileCatalogPayloadLike,
} from "./mobile-catalog-merge.server";
import { MobileCatalogQuerySchema } from "./validation.server";

function makePayload(overrides: Partial<MobileCatalogPayloadLike> = {}): MobileCatalogPayloadLike {
  return {
    movies: [],
    series: [],
    genres: [],
    categories: [],
    vjs: [],
    years: [],
    genreSections: [],
    plans: [],
    totalMovies: 0,
    totalSeries: 0,
    page: 1,
    limit: 24,
    hasMoreMovies: false,
    hasMoreSeries: false,
    ...overrides,
  };
}

describe("mobile-catalog-merge", () => {
  it("interleaves SoftWatch and YoCinema Axis items while preserving same-title translated vs non-translated versions", () => {
    const softwatch = [
      { id: "sw-1", slug: "avatar-vj-junior", title: "Avatar", release_year: 2022, vj_name: "VJ Junior" },
      { id: "sw-2", slug: "john-wick-vj-jingo", title: "John Wick", release_year: 2023, vj_name: "VJ Jingo" },
    ];
    const axis = [
      { id: "axis_m_101", slug: "axis_m_101", title: "Avatar", release_year: 2022, vj_name: "" },
      { id: "axis_m_102", slug: "axis_m_102", title: "Osuofia in London", release_year: 2024, vj_name: "" },
    ];

    const merged = mergeUniqueCatalogItems(softwatch, axis, "interleave");
    expect(merged.map((m) => m["id"])).toEqual(["sw-1", "axis_m_101", "sw-2", "axis_m_102"]);
  });

  it("deduplicates identical IDs while preserving primary-first ordering in append mode for cross-catalog search", () => {
    const primary = [
      { id: "sw-1", slug: "sw-1", title: "Extraction" },
      { id: "axis_m_1", slug: "axis_m_1", title: "Extraction" },
    ];
    const secondary = [
      { id: "axis_m_1", slug: "axis_m_1", title: "Extraction" },
      { id: "axis_m_2", slug: "axis_m_2", title: "Extraction 2" },
    ];

    const merged = mergeUniqueCatalogItems(primary, secondary, "append");
    expect(merged.map((m) => m["id"])).toEqual(["sw-1", "axis_m_1", "axis_m_2"]);
  });

  it("merges facets, genreSections, totals, and hasMore flags across both providers", () => {
    const sw = makePayload({
      movies: [{ id: "sw-1", title: "SW Action" }],
      series: [{ id: "sw-s-1", title: "SW Drama" }],
      genres: [{ id: "g1", name: "Action", slug: "action", count: 120 }],
      categories: [{ id: "c1", name: "Luganda", slug: "luganda", count: 120 }],
      vjs: [{ name: "VJ Junior", movieCount: 80, seriesCount: 10, totalCount: 90 }],
      years: [{ year: 2025, movieCount: 40, seriesCount: 5, totalCount: 45 }],
      genreSections: [
        { id: "sec-sw-1", name: "Action", slug: "action", count: 120, movies: [{ id: "sw-1" }] },
      ],
      plans: [{ code: "monthly" }],
      totalMovies: 500,
      totalSeries: 80,
      hasMoreMovies: true,
      hasMoreSeries: false,
    });

    const axis = makePayload({
      movies: [{ id: "axis_m_1", title: "Axis Action" }],
      series: [{ id: "axis_s_1", title: "Axis Sci-Fi" }],
      genres: [
        { id: "genre_action", name: "Action", slug: "action", count: 90 },
        { id: "genre_anime", name: "Anime", slug: "anime", count: 60 },
      ],
      categories: [{ id: "cat_nigeria", name: "Nigerian Cinema", slug: "nigeria", count: 55 }],
      vjs: [],
      years: [
        { year: 2025, movieCount: 25, seriesCount: 8, totalCount: 33 },
        { year: 2026, movieCount: 10, seriesCount: 2, totalCount: 12 },
      ],
      genreSections: [
        { id: "axis_sec_1", name: "Trending Originals", slug: "trending", count: 30, movies: [{ id: "axis_m_1" }] },
      ],
      plans: [],
      totalMovies: 300,
      totalSeries: 150,
      hasMoreMovies: false,
      hasMoreSeries: true,
    });

    const unified = mergeMobileCatalogPayloads(sw, axis, { mode: "interleave" });

    expect(unified.movies.map((m) => m["id"])).toEqual(["sw-1", "axis_m_1"]);
    expect(unified.series.map((s) => s["id"])).toEqual(["sw-s-1", "axis_s_1"]);
    expect(unified.genres).toEqual([
      { id: "g1", name: "Action", slug: "action", count: 210 },
      { id: "genre_anime", name: "Anime", slug: "anime", count: 60 },
    ]);
    expect(unified.categories.map((c) => c.slug)).toEqual(["luganda", "nigeria"]);
    expect(unified.vjs).toHaveLength(1);
    expect(unified.years[0]).toEqual({ year: 2026, movieCount: 10, seriesCount: 2, totalCount: 12 });
    expect(unified.years[1]).toEqual({ year: 2025, movieCount: 65, seriesCount: 13, totalCount: 78 });
    expect(unified.genreSections.map((s) => s.id)).toEqual(["sec-sw-1", "axis_sec_1"]);
    expect(unified.plans).toEqual([{ code: "monthly" }]);
    expect(unified.totalMovies).toBe(800);
    expect(unified.totalSeries).toBe(230);
    expect(unified.hasMoreMovies).toBe(true);
    expect(unified.hasMoreSeries).toBe(true);
  });

  it("accepts catalogue=all, catalogue=nigeria, and legacy sort=az in MobileCatalogQuerySchema", () => {
    const parsedAll = MobileCatalogQuerySchema.parse({ catalogue: "all", sort: "az", type: "movies" });
    expect(parsedAll.catalogue).toBe("all");
    expect(parsedAll.sort).toBe("az");

    const parsedNg = MobileCatalogQuerySchema.parse({ catalogue: "nigeria", type: "home" });
    expect(parsedNg.catalogue).toBe("nigeria");
  });
});
