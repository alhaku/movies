import { afterEach, describe, expect, it, vi } from "vitest";
import { toggleWatchlistForUser } from "./watchlist.server";
import * as liveMod from "./munowatch-live.server";
import type { Movie } from "./catalog";

type Row = Record<string, unknown>;

function createFakeAdmin(initialMovies: Row[] = [], initialWatchlist: Row[] = []) {
  const movies = [...initialMovies];
  const watchlist = [...initialWatchlist];

  const matchFilters = (row: Row, filters: Array<[string, unknown]>) =>
    filters.every(([k, v]) => row[k] === v);

  const makeQuery = (table: "movies" | "watchlist") => {
    const store = table === "movies" ? movies : watchlist;
    const filters: Array<[string, unknown]> = [];
    let mode: "select" | "delete" = "select";

    const api = {
      select: () => {
        mode = "select";
        return api;
      },
      delete: () => {
        mode = "delete";
        return api;
      },
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        return api;
      },
      maybeSingle: async () => {
        const hit = store.find((r) => matchFilters(r, filters)) ?? null;
        return { data: hit, error: null };
      },
      upsert: async (payload: Row) => {
        const idx = store.findIndex((r) => r["id"] === payload["id"]);
        if (idx >= 0) store[idx] = { ...store[idx], ...payload };
        else store.push({ ...payload });
        return { data: payload, error: null };
      },
      insert: async (payload: Row) => {
        if (table === "watchlist") {
          // Enforce watchlist_movie_id_fkey just like Postgres
          const hasMovie = movies.some((m) => m["id"] === payload["movie_id"]);
          if (!hasMovie) {
            return {
              data: null,
              error: {
                code: "23503",
                message:
                  'insert or update on table "watchlist" violates foreign key constraint "watchlist_movie_id_fkey"',
              },
            };
          }
        }
        store.push({ id: `wl-${store.length + 1}`, ...payload });
        return { data: payload, error: null };
      },
      then: (resolve: (value: { data: null; error: null }) => void) => {
        if (mode === "delete") {
          for (let i = store.length - 1; i >= 0; i--) {
            if (matchFilters(store[i]!, filters)) {
              store.splice(i, 1);
            }
          }
        }
        resolve({ data: null, error: null });
      },
    };
    return api;
  };

  return {
    movies,
    watchlist,
    admin: {
      from: (table: "movies" | "watchlist") => makeQuery(table),
    } as unknown as Parameters<typeof toggleWatchlistForUser>[0],
  };
}

describe("watchlist.server", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("materializes a live-catalog movie into movies before inserting into watchlist so FK never fails", async () => {
    const liveMovieId = "11111111-1111-4111-8111-111111111111";
    const userId = "22222222-2222-4222-8222-222222222222";
    const fakeMovie: Movie = {
      id: liveMovieId,
      slug: "i-nobody-mw-68054",
      title: "I Nobody",
      description: "Action movie",
      release_year: 2025,
      duration_minutes: 98,
      age_rating: "PG-13",
      rating: 7.8,
      imdb_rating_count: 0,
      country: "",
      vj_name: "VJ Junior",
      director: "",
      cast_members: [],
      cast_details: [],
      crew: {},
      poster_url: "https://apposters.b-cdn.net/poster.jpg",
      backdrop_url: "https://apposters.b-cdn.net/poster.jpg",
      stills_url: "",
      trailer_url: "",
      qualities: ["1080p"],
      is_featured: false,
      view_count: 0,
      published: true,
      yocinema_id: null,
      yocinema_synced_at: null,
      munowatch_id: "68054",
      created_at: new Date().toISOString(),
      genres: [],
      categories: [],
    };

    vi.spyOn(liveMod, "fetchLiveMunowatchMovieBySlugOrId").mockResolvedValue(fakeMovie);
    const { admin, movies, watchlist } = createFakeAdmin();

    // 1. Add to watchlist materializes the movie first, then inserts watchlist row cleanly
    const added = await toggleWatchlistForUser(admin, userId, {
      movieId: liveMovieId,
      movieSlug: "i-nobody-mw-68054",
    });
    expect(added).toEqual({ ok: true, inWatchlist: true, movieId: liveMovieId });
    expect(movies).toHaveLength(1);
    expect(movies[0]?.["id"]).toBe(liveMovieId);
    expect(watchlist).toHaveLength(1);
    expect(watchlist[0]?.["movie_id"]).toBe(liveMovieId);

    // 2. Second toggle removes cleanly
    const removed = await toggleWatchlistForUser(admin, userId, {
      movieId: liveMovieId,
      movieSlug: "i-nobody-mw-68054",
    });
    expect(removed).toEqual({ ok: true, inWatchlist: false, movieId: liveMovieId });
    expect(watchlist).toHaveLength(0);
  });

  it("reuses an existing DB movie row matched by slug when toggling watchlist", async () => {
    const dbMovieId = "33333333-3333-4333-8333-333333333333";
    const liveMovieId = "44444444-4444-4444-8444-444444444444";
    const userId = "22222222-2222-4222-8222-222222222222";
    const { admin, movies, watchlist } = createFakeAdmin([
      { id: dbMovieId, slug: "nobody-mw-59250", title: "Nobody" },
    ]);

    const added = await toggleWatchlistForUser(admin, userId, {
      movieId: liveMovieId,
      movieSlug: "nobody-mw-59250",
    });
    expect(added).toEqual({ ok: true, inWatchlist: true, movieId: dbMovieId });
    expect(movies).toHaveLength(1);
    expect(watchlist).toHaveLength(1);
    expect(watchlist[0]?.["movie_id"]).toBe(dbMovieId);
  });
});
