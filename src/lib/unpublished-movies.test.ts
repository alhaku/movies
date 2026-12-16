import { beforeEach, describe, expect, it } from "vitest";
import { isVisiblePublicCatalogRecord } from "./catalog";
import {
  buildUnpublishedMovieKey,
  filterPublishedAxisSubjects,
  filterPublishedLiveMovies,
  getUnpublishedMoviesSnapshot,
  isAxisTitleUnpublished,
  isLiveMovieUnpublished,
  republishExternalMovies,
  resetUnpublishedMoviesForTests,
  unpublishExternalMovies,
} from "./unpublished-movies.server";

describe("unpublished movies moderation", () => {
  beforeEach(() => {
    resetUnpublishedMoviesForTests();
  });

  it("builds deterministic keys for live translated and Axis movies", () => {
    expect(
      buildUnpublishedMovieKey({
        source: "live",
        munowatchId: "58157",
        slug: "brick-mw-58157",
      }),
    ).toBe("live:58157");

    expect(
      buildUnpublishedMovieKey({
        source: "live",
        slug: "brick-mw-58157",
      }),
    ).toBe("live:58157");

    expect(
      buildUnpublishedMovieKey({
        source: "axis",
        detailPath: "Avatar-2009-AbC",
      }),
    ).toBe("axis:avatar-2009-abc");
  });

  it("unpublishes and republishes live translated and Axis movies and filters catalogs", async () => {
    const actor = { userId: "admin-user-1", email: "admin@example.com" };

    const { saved, snapshot } = await unpublishExternalMovies(
      [
        {
          source: "live",
          munowatchId: "58157",
          slug: "brick-mw-58157",
          title: "Brick",
          posterUrl: "https://cdn.example.com/brick.jpg",
          vjName: "Junior",
          releaseYear: 2025,
          reason: "Unwanted movie",
        },
        {
          source: "axis",
          detailPath: "Unwanted-Film-2024",
          title: "Unwanted Film",
          posterUrl: "javascript:alert(1)",
          releaseYear: 2024,
        },
      ],
      actor,
    );

    expect(saved).toHaveLength(2);
    expect(saved[1]?.posterUrl).toBe("");
    expect(snapshot.items).toHaveLength(2);

    const liveMovies = [
      { id: "1", munowatch_id: "58157", slug: "brick-mw-58157", title: "Brick" },
      { id: "2", munowatch_id: "40856", slug: "temptation-mw-40856", title: "Temptation" },
    ];
    expect(isLiveMovieUnpublished({ slug: "brick-mw-58157" }, snapshot)).toBe(true);
    expect(isLiveMovieUnpublished({ munowatch_id: "40856" }, snapshot)).toBe(false);
    expect(filterPublishedLiveMovies(liveMovies, snapshot).map((m) => m.title)).toEqual([
      "Temptation",
    ]);

    const axisItems = [
      { detailPath: "unwanted-film-2024", title: "Unwanted Film" },
      { detailPath: "good-film-2025", title: "Good Film" },
    ];
    expect(isAxisTitleUnpublished("UNWANTED-FILM-2024", snapshot)).toBe(true);
    expect(filterPublishedAxisSubjects(axisItems, snapshot).map((s) => s.title)).toEqual([
      "Good Film",
    ]);

    const rep = await republishExternalMovies(["live:58157"]);
    expect(rep.removedKeys).toEqual(["live:58157"]);
    const afterSnap = await getUnpublishedMoviesSnapshot({ forceRefresh: true });
    expect(isLiveMovieUnpublished({ munowatch_id: "58157" }, afterSnap)).toBe(false);
    expect(isAxisTitleUnpublished("unwanted-film-2024", afterSnap)).toBe(true);
  });

  it("blocks unpublished DB records in isVisiblePublicCatalogRecord", () => {
    expect(isVisiblePublicCatalogRecord({ slug: "some-movie", published: false })).toBe(false);
    expect(isVisiblePublicCatalogRecord({ slug: "some-movie", published: true })).toBe(true);
    expect(isVisiblePublicCatalogRecord({ slug: "some-movie" })).toBe(true);
  });
});
