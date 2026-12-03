import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  movies: [] as Array<{ id: string; yocinema_id?: string | null; slug?: string; title?: string }>,
  series: [] as Array<{ id: string; yocinema_id?: string | null }>,
  deletedBatches: [] as Array<{ table: string; ids: string[] }>,
  insertedMovies: [] as Array<Record<string, unknown>>,
  cacheCleared: 0,
  playCacheCleared: 0,
  listMoviesImpl: vi.fn(),
  getMovieImpl: vi.fn(),
  getFacetsImpl: vi.fn(),
  yocinemaConfigured: true,
}));

function makeTableQuery(table: string) {
  let limitCount: number | null = null;
  let rangeBounds: [number, number] | null = null;
  let isNotNullFilter = false;
  let isDelete = false;
  let inIds: string[] | null = null;

  const resolveRows = () => {
    const source = table === "movies" ? state.movies : table === "series" ? state.series : [];
    let rows = [...source];
    if (isNotNullFilter) {
      rows = rows.filter((r) => Boolean((r as { yocinema_id?: string | null }).yocinema_id));
    }
    if (rangeBounds) {
      rows = rows.slice(rangeBounds[0], rangeBounds[1] + 1);
    }
    if (limitCount !== null) {
      rows = rows.slice(0, limitCount);
    }
    return rows;
  };

  const builder = {
    select: (_cols?: string, opts?: { head?: boolean; count?: string }) => {
      if (opts?.head) {
        return Promise.resolve({ data: null, count: 0, error: null });
      }
      return builder;
    },
    limit: (n: number) => {
      limitCount = n;
      return builder;
    },
    range: (from: number, to: number) => {
      rangeBounds = [from, to];
      return builder;
    },
    not: () => {
      isNotNullFilter = true;
      return builder;
    },
    eq: () => builder,
    in: (_col: string, ids: string[]) => {
      inIds = ids;
      if (isDelete) {
        state.deletedBatches.push({ table, ids: [...ids] });
        const idSet = new Set(ids);
        if (table === "movies") {
          state.movies = state.movies.filter((m) => !idSet.has(m.id));
        } else if (table === "series") {
          state.series = state.series.filter((s) => !idSet.has(s.id));
        }
      }
      return Promise.resolve({ data: null, error: null });
    },
    delete: () => {
      isDelete = true;
      return builder;
    },
    insert: (payload: unknown) => {
      if (table === "movies" && payload && typeof payload === "object") {
        const rec = payload as Record<string, unknown>;
        const id = `new-movie-${state.insertedMovies.length + 1}`;
        state.insertedMovies.push(rec);
        state.movies.push({
          id,
          yocinema_id: String(rec["yocinema_id"] ?? ""),
          title: String(rec["title"] ?? ""),
        });
        return {
          select: () => ({
            single: () => Promise.resolve({ data: { id }, error: null }),
          }),
          then: (resolve: (v: unknown) => void) => resolve({ data: { id }, error: null }),
        };
      }
      if (table === "yocinema_sync_logs") {
        return {
          select: () => ({
            single: () => Promise.resolve({ data: { id: "sync-log-1" }, error: null }),
          }),
        };
      }
      return Promise.resolve({ data: null, error: null });
    },
    update: () => ({
      eq: () => Promise.resolve({ data: null, error: null }),
    }),
    upsert: () => ({
      select: () => ({
        single: () => Promise.resolve({ data: { id: "genre-1" }, error: null }),
      }),
      then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
    }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    single: () => Promise.resolve({ data: { id: "row-1" }, error: null }),
    then: (resolve: (v: unknown) => void) => {
      if (isDelete && inIds) {
        resolve({ data: null, error: null });
        return;
      }
      resolve({ data: resolveRows(), error: null });
    },
  };

  return builder;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => makeTableQuery(table),
  },
}));

vi.mock("./supabase-url.server", () => ({
  resolveServerSupabaseConfig: () => ({
    url: "https://example.supabase.co",
    projectRef: "example",
    publishableKey: "pub",
    serviceRoleKey: "srv",
    staleLovableUrlIgnored: false,
    normalizedUrlPathStripped: false,
    source: "SUPABASE_URL",
  }),
}));

vi.mock("./supabase-diagnostics.server", () => ({
  auditSupabaseEnvConfig: () => ({
    mode: "supabase",
    issues: [],
    resolvedProjectRef: "example",
    projectId: "example",
  }),
}));

vi.mock("./cache.server", () => ({
  invalidateCatalogCache: () => {
    state.cacheCleared++;
  },
  playUrlCache: {
    clear: () => {
      state.playCacheCleared++;
    },
  },
}));

vi.mock("./yocinema.server", () => ({
  getEpisodes: vi.fn().mockResolvedValue({ episodes: [] }),
  getFacets: (...args: unknown[]) => state.getFacetsImpl(...args),
  getMovie: (...args: unknown[]) => state.getMovieImpl(...args),
  getYocinemaTelemetry: () => ({
    rateLimit: { limit: 1000, remaining: 995, updatedAt: new Date().toISOString() },
    errors: [],
    lastConnectionCheck: null,
  }),
  listMovies: (...args: unknown[]) => state.listMoviesImpl(...args),
  normaliseDurationMinutes: (v?: number | null) => v ?? 100,
  toProxyImageUrl: (u?: string | null) => u ?? "",
  YocinemaApiError: class YocinemaApiError extends Error {
    constructor(
      message: string,
      public readonly status: number,
      public readonly endpoint: string,
    ) {
      super(message);
    }
  },
  yocinemaBaseUrl: () => "https://api.yocinema.cc.cd/api/v1",
  yocinemaConfigured: () => state.yocinemaConfigured,
}));

import { purgeAllMoviesAndResync } from "./yocinema-sync.server";

describe("purgeAllMoviesAndResync", () => {
  beforeEach(() => {
    state.movies = [
      { id: "m-1", yocinema_id: "yo-old-1", title: "Old Movie 1" },
      { id: "m-2", yocinema_id: null, title: "Legacy Movie 2" },
    ];
    state.series = [{ id: "s-1", yocinema_id: "yo-s-1" }];
    state.deletedBatches = [];
    state.insertedMovies = [];
    state.cacheCleared = 0;
    state.playCacheCleared = 0;
    state.yocinemaConfigured = true;
    state.getFacetsImpl = vi.fn().mockResolvedValue({ genres: ["Action"] });
    state.listMoviesImpl = vi.fn().mockResolvedValue({
      movies: [
        {
          _id: "yo-fresh-1",
          title: "Fresh Movie",
          type: "movie",
          genre: "Action",
          releaseDate: "2026-01-01",
          duration: 112,
          imdbRating: 8.1,
          vjName: "VJ Junior",
        },
      ],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
    });
    state.getMovieImpl = vi.fn().mockResolvedValue({
      _id: "yo-fresh-1",
      title: "Fresh Movie",
      description: "Clean fresh synopsis.",
      type: "movie",
      genre: "Action",
      releaseDate: "2026-01-01",
      duration: 112,
      imdbRating: 8.1,
      vjName: "VJ Junior",
    });
  });

  it("aborts WITHOUT deleting any movies if YoCinema preflight fails", async () => {
    state.listMoviesImpl = vi.fn().mockRejectedValue(new Error("HTTP 403 API_ACCESS_CLOSED"));

    const res = await purgeAllMoviesAndResync({ background: false });

    expect(res.ok).toBe(false);
    expect(res.deletedMovies).toBe(0);
    expect(state.movies).toHaveLength(2);
    expect(state.deletedBatches).toHaveLength(0);
  });

  it("aborts WITHOUT deleting any movies if YoCinema returns 0 titles", async () => {
    state.listMoviesImpl = vi.fn().mockResolvedValue({
      movies: [],
      pagination: { page: 1, limit: 1, total: 0, totalPages: 0 },
    });

    const res = await purgeAllMoviesAndResync({ background: false });

    expect(res.ok).toBe(false);
    expect(res.deletedMovies).toBe(0);
    expect(state.movies).toHaveLength(2);
    expect(state.deletedBatches).toHaveLength(0);
  });

  it("deletes all movies in batches (>500 rows), clears caches, preserves series by default, and re-syncs fresh movies", async () => {
    state.movies = Array.from({ length: 620 }, (_, i) => ({
      id: `m-${i + 1}`,
      yocinema_id: i < 300 ? `yo-${i}` : null,
      title: `Movie ${i + 1}`,
    }));

    const res = await purgeAllMoviesAndResync({ background: false, includeSeries: false });

    expect(res.ok).toBe(true);
    expect(res.status).toBe("success");
    expect(res.deletedMovies).toBe(620);
    expect(res.deletedSeries).toBe(0);
    expect(state.series).toHaveLength(1);
    expect(state.cacheCleared).toBeGreaterThanOrEqual(1);
    expect(state.playCacheCleared).toBe(1);
    expect(state.insertedMovies).toHaveLength(1);
    expect(state.insertedMovies[0]?.["yocinema_id"]).toBe("yo-fresh-1");
    expect(res.syncResult?.moviesSynced).toBe(1);
    expect(res.syncResult?.newlyAdded).toBe(1);
  });

  it("also deletes series when includeSeries is true", async () => {
    const res = await purgeAllMoviesAndResync({ background: false, includeSeries: true });

    expect(res.ok).toBe(true);
    expect(res.deletedMovies).toBe(2);
    expect(res.deletedSeries).toBe(1);
    expect(state.series).toHaveLength(0);
  });
});
