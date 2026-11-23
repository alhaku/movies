import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDownloadUrl,
  buildEpisodeDownloadUrl,
  buildEpisodePlayUrl,
  buildPlayUrl,
  checkYocinemaConnection,
  createStreamToken,
  extractSafePreconnectOrigin,
  fetchYocinemaAsset,
  getCastDetails,
  getEpisode,
  getEpisodes,
  getEpisodeStream,
  getFacets,
  getMovie,
  getMovieStream,
  getPublicFeed,
  getRelated,
  getYocinemaTelemetry,
  invalidateYocinemaPlayRedirect,
  isAllowedYocinemaImagePath,
  isPermanentPublicImageUrl,
  listMovies,
  normaliseDurationMinutes,
  resolveYocinemaAssetHop1,
  resolveYocinemaPlayRedirect,
  toProxyImageUrl,
  YocinemaApiError,
} from "./yocinema.server";
import { syncYocinemaCatalog, verifyYocinemaDatabaseSchema } from "./yocinema-sync.server";
import { hasPremiumAccess } from "./access.server";
import { isAbortError } from "./error-capture";
import { auditSupabaseEnvConfig } from "./supabase-diagnostics.server";
import { isLovableManagedUrl, normalizeSupabaseUrl } from "./supabase-config";
import { resolveServerSupabaseConfig } from "./supabase-url.server";
import { signPlaybackTicket } from "@/routes/api/yocinema/play";

const DB_FILE = path.join("/tmp", "moviestream-test-db.json");

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("YOCINEMA API client", () => {
  const originalKey = process.env["YOCINEMA_API_KEY"];
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env["YOCINEMA_API_KEY"] = "test-yocinema-secret-key";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env["YOCINEMA_API_KEY"];
    else process.env["YOCINEMA_API_KEY"] = originalKey;
    vi.restoreAllMocks();
  });

  it("throws 401 YocinemaApiError without exposing key when YOCINEMA_API_KEY is missing", async () => {
    delete process.env["YOCINEMA_API_KEY"];
    globalThis.fetch = vi.fn(async () =>
      jsonRes({ success: true, data: { stats: { totalMovies: 10 } } }),
    ) as unknown as typeof fetch;
    await expect(listMovies()).rejects.toMatchObject({
      name: "YocinemaApiError",
      status: 401,
    });
    const status = await checkYocinemaConnection();
    expect(status.configured).toBe(false);
    expect(status.authenticated).toBe(false);
  });

  it("attaches X-API-Key to authenticated endpoints and tracks rate limits", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("X-API-Key")).toBe("test-yocinema-secret-key");
      return jsonRes(
        {
          success: true,
          data: {
            movies: [{ _id: "yo1", title: "Savannah Fury", type: "movie" }],
            pagination: { page: 1, limit: 24, total: 1, totalPages: 1 },
          },
        },
        200,
        { "X-RateLimit-Limit": "100", "X-RateLimit-Remaining": "98" },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await listMovies({ page: 1, limit: 24, genre: "Action", vj: "VJ Junior", sort: "latest" });
    expect(res.movies).toHaveLength(1);
    expect(res.movies[0]?.title).toBe("Savannah Fury");

    const telemetry = getYocinemaTelemetry();
    expect(telemetry.rateLimit.limit).toBe(100);
    expect(telemetry.rateLimit.remaining).toBe(98);
  });

  it("omits X-API-Key on public endpoints and unwraps double-nested envelope", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.has("X-API-Key")).toBe(false);
      return jsonRes({
        success: true,
        data: {
          success: true,
          data: {
            movies: [{ _id: "pub1", title: "Public Film" }],
          },
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const feed = await getPublicFeed({ limit: 5, sort: "popular" });
    expect(feed.movies[0]?._id).toBe("pub1");
  });

  it("covers movie detail, facets, related, cast, episodes, stream, stream-token, and URL builders", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/movies/facets")) {
        return jsonRes({ success: true, data: { genres: ["Action", "Drama"], vjs: ["VJ Junior"], types: ["movie", "series"] } });
      }
      if (u.endsWith("/movies/m1/related?limit=6")) {
        return jsonRes({ success: true, data: { movies: [{ _id: "m2", title: "Related Film" }] } });
      }
      if (u.endsWith("/movies/cast/c99")) {
        return jsonRes({ success: true, data: { name: "Actor One", bio: "Ugandan actor" } });
      }
      if (u.endsWith("/movies/s1/episodes")) {
        return jsonRes({ success: true, data: { episodes: [{ _id: "e1", season: 1, episode: 1, title: "Pilot" }] } });
      }
      if (u.endsWith("/movies/s1/episodes/1/1")) {
        return jsonRes({ success: true, data: { _id: "e1", season: 1, episode: 1, title: "Pilot" } });
      }
      if (u.endsWith("/movies/m1/stream") && init?.method === "POST") {
        return jsonRes({ success: true, data: { streamUrl: "https://api.yocinema.cc.cd/api/v1/movies/m1/play?type=translated" } });
      }
      if (u.endsWith("/movies/s1/episodes/1/2/stream") && init?.method === "POST") {
        return jsonRes({ success: true, data: { streamUrl: "https://api.yocinema.cc.cd/api/v1/movies/s1/episodes/1/2/play?type=translated" } });
      }
      if (u.endsWith("/movies/m1/stream-token") && init?.method === "POST") {
        return jsonRes({ success: true, data: { streamToken: "tok_abc123", expiresIn: 300 } });
      }
      if (u.endsWith("/movies/m1")) {
        return jsonRes({ success: true, data: { _id: "m1", title: "Movie One", type: "movie" } });
      }
      return jsonRes({ error: "Not mocked" }, 404);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    expect((await getFacets()).vjs).toEqual(["VJ Junior"]);
    expect((await getRelated("m1", 6))[0]?._id).toBe("m2");
    expect((await getCastDetails("c99")).name).toBe("Actor One");
    expect((await getEpisodes("s1")).episodes).toHaveLength(1);
    expect((await getEpisode("s1", 1, 1)).title).toBe("Pilot");
    expect((await getMovieStream("m1", "translated")).streamUrl).toContain("type=translated");
    expect((await getEpisodeStream("s1", 1, 2, "translated")).streamUrl).toContain("/episodes/1/2/play");
    expect((await createStreamToken("m1", 180)).streamToken).toBe("tok_abc123");
    expect((await getMovie("m1")).title).toBe("Movie One");

    expect(buildPlayUrl("m1", "translated", "tok_1")).toContain("/movies/m1/play?type=translated&streamToken=tok_1");
    expect(buildEpisodePlayUrl("s1", 2, 3, "translated", "tok_2")).toContain("/movies/s1/episodes/2/3/play?type=translated&streamToken=tok_2");
    expect(buildDownloadUrl("m1", "translated")).toContain("/movies/m1/download.mp4?type=translated");
    expect(buildEpisodeDownloadUrl("s1", 2, 3, "translated")).toContain("/movies/s1/episodes/2/3/download.mp4?type=translated");
  });

  it("strips X-API-Key when following CDN 302 redirects on asset fetches", async () => {
    const calls: Array<{ url: string; hasApiKey: boolean; range: string | null }> = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({ url: String(url), hasApiKey: headers.has("X-API-Key"), range: headers.get("Range") });
      if (String(url).includes("api.yocinema.cc.cd")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example.com/signed-video.mp4" },
        });
      }
      return new Response("video-bytes", { status: 206, headers: { "content-range": "bytes 0-10/100" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await fetchYocinemaAsset("/api/v1/movies/m1/cover", { Range: "bytes=0-10" });
    expect(res.status).toBe(206);
    expect(calls[0]?.hasApiKey).toBe(true);
    expect(calls[1]?.url).toBe("https://cdn.example.com/signed-video.mp4");
    expect(calls[1]?.hasApiKey).toBe(false);
    expect(calls[1]?.range).toBe("bytes=0-10");
  });

  it("resolves safe public HTTPS image redirects on Hop 1 without fetching image bytes", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const u = String(url);
      if (u.includes("api.yocinema.cc.cd")) {
        expect(headers.get("X-API-Key")).toBe("test-yocinema-secret-key");
        expect(init?.redirect).toBe("manual");
      } else {
        expect(headers.has("X-API-Key")).toBe(false);
      }
      if (u.includes("/safe/cover")) {
        return new Response(null, {
          status: 307,
          headers: { location: "https://image.tmdb.org/t/p/w500/poster.jpg" },
        });
      }
      if (u.includes("/leaky/cover")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example.com/poster.jpg?api_key=secret" },
        });
      }
      return new Response("img-bytes", { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const safe = await resolveYocinemaAssetHop1("/api/v1/movies/safe/cover");
    expect(safe).toEqual({
      kind: "redirect",
      location: "https://image.tmdb.org/t/p/w500/poster.jpg",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Leaky query param must NOT be redirected directly to client
    const leaky = await resolveYocinemaAssetHop1("/api/v1/movies/leaky/cover");
    expect(leaky.kind).toBe("response");
  });

  it("normalises image proxy URLs and validates allowed YOCINEMA image paths", () => {
    expect(toProxyImageUrl("/api/v1/movies/abc123/cover")).toBe(
      "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2Fabc123%2Fcover",
    );
    expect(toProxyImageUrl("https://api.yocinema.cc.cd/api/v1/movies/abc123/stills")).toBe(
      "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2Fabc123%2Fstills",
    );
    expect(isAllowedYocinemaImagePath("/api/v1/movies/abc123/cover")).toBe(true);
    expect(isAllowedYocinemaImagePath("/api/v1/movies/abc123/cast/0/avatar")).toBe(true);
    expect(isAllowedYocinemaImagePath("/api/v1/movies/abc123/episodes/1/2/still")).toBe(true);
    expect(isAllowedYocinemaImagePath("/api/v1/movies/../../etc/passwd")).toBe(false);
    expect(isAllowedYocinemaImagePath("/api/v1/movies/abc123/download.mp4")).toBe(false);

    expect(normaliseDurationMinutes(7200)).toBe(120);
    expect(normaliseDurationMinutes(99)).toBe(99);
    expect(normaliseDurationMinutes(undefined)).toBe(0);
  });

  it("handles API errors gracefully and surfaces YocinemaApiError", async () => {
    const fetchMock = vi.fn(async () => jsonRes({ error: "Unauthorized key" }, 403));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(getMovie("bad")).rejects.toBeInstanceOf(YocinemaApiError);
  });

  it("identifies permanent unsigned public image CDN URLs safely", () => {
    expect(isPermanentPublicImageUrl("https://image.tmdb.org/t/p/w780/poster.jpg")).toBe(true);
    expect(isPermanentPublicImageUrl("https://pbcdnw.aoneroom.com/image/2025/01/cover.jpg")).toBe(true);
    // Reject signed/query URLs, non-HTTPS, and unapproved hosts
    expect(isPermanentPublicImageUrl("https://image.tmdb.org/t/p/w780/poster.jpg?token=abc")).toBe(false);
    expect(isPermanentPublicImageUrl("http://image.tmdb.org/t/p/w780/poster.jpg")).toBe(false);
    expect(isPermanentPublicImageUrl("https://cdn.example.com/poster.jpg")).toBe(false);
  });

  it("tries fast public cover endpoint first when preferPublicCover is set and falls back on failure", async () => {
    const urlsCalled: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const headers = new Headers(init?.headers);
      urlsCalled.push(u);
      if (u.includes("/movies/public/cover/fast1")) {
        expect(headers.has("X-API-Key")).toBe(false);
        return new Response(null, {
          status: 302,
          headers: { location: "https://image.tmdb.org/t/p/w780/fast1.jpg" },
        });
      }
      if (u.includes("/movies/public/cover/fb1")) {
        return new Response("not found", { status: 404 });
      }
      if (u.includes("/movies/fb1/cover")) {
        expect(headers.get("X-API-Key")).toBe("test-yocinema-secret-key");
        return new Response(null, {
          status: 302,
          headers: { location: "https://pbcdnw.aoneroom.com/image/fb1.jpg" },
        });
      }
      return new Response("error", { status: 500 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const fast = await resolveYocinemaAssetHop1(
      "/api/v1/movies/fast1/cover",
      {},
      undefined,
      { preferPublicCover: true, retries: 0 },
    );
    expect(fast).toEqual({ kind: "redirect", location: "https://image.tmdb.org/t/p/w780/fast1.jpg" });
    expect(urlsCalled).toHaveLength(1);
    expect(urlsCalled[0]).toContain("/api/v1/movies/public/cover/fast1");

    urlsCalled.length = 0;
    const fallback = await resolveYocinemaAssetHop1(
      "/api/v1/movies/fb1/cover",
      {},
      undefined,
      { preferPublicCover: true, retries: 0 },
    );
    expect(fallback).toEqual({ kind: "redirect", location: "https://pbcdnw.aoneroom.com/image/fb1.jpg" });
    expect(urlsCalled).toHaveLength(2);
    expect(urlsCalled[0]).toContain("/api/v1/movies/public/cover/fb1");
    expect(urlsCalled[1]).toContain("/api/v1/movies/fb1/cover");
  });

  it("caches Hop-1 video CDN redirects, falls back to original audio, and supports invalidation", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      calls++;
      const u = String(url);
      if (u.includes("play?type=translated")) {
        return new Response("no translated track", { status: 404 });
      }
      if (u.includes("play?type=original")) {
        return new Response(null, {
          status: 307,
          headers: { location: `https://cdn.example.com/m/stream-${calls}.mp4` },
        });
      }
      return new Response("unexpected", { status: 500 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await invalidateYocinemaPlayRedirect({ yocinemaId: "play_test_1", audioType: "translated" });

    const first = await resolveYocinemaPlayRedirect({
      yocinemaId: "play_test_1",
      audioType: "translated",
    });
    expect(first).toEqual({
      cdnUrl: "https://cdn.example.com/m/stream-2.mp4",
      audioType: "original",
    });
    expect(calls).toBe(2);

    // Second call should hit the 4-minute playUrlCache with zero additional upstream fetches
    const cached = await resolveYocinemaPlayRedirect({
      yocinemaId: "play_test_1",
      audioType: "translated",
    });
    expect(cached).toEqual(first);
    expect(calls).toBe(2);

    // After invalidation, a fresh Hop-1 lookup is performed
    await invalidateYocinemaPlayRedirect({ yocinemaId: "play_test_1", audioType: "translated" });
    const refreshed = await resolveYocinemaPlayRedirect({
      yocinemaId: "play_test_1",
      audioType: "translated",
    });
    expect(refreshed?.cdnUrl).toBe("https://cdn.example.com/m/stream-4.mp4");
    expect(calls).toBe(4);
  });

  it("extracts safe public HTTPS origins for CDN preconnect without exposing tokens or private hosts", () => {
    expect(
      extractSafePreconnectOrigin("https://cdn.example.com/m/video.mp4?token=secret&exp=12345"),
    ).toBe("https://cdn.example.com");
    expect(extractSafePreconnectOrigin("http://cdn.example.com/m/video.mp4")).toBeNull();
    expect(extractSafePreconnectOrigin("https://localhost/video.mp4")).toBeNull();
    expect(extractSafePreconnectOrigin("https://127.0.0.1/video.mp4")).toBeNull();
    expect(extractSafePreconnectOrigin("https://169.254.169.254/latest/meta-data")).toBeNull();
    expect(extractSafePreconnectOrigin("https://192.168.1.10/video.mp4")).toBeNull();
    expect(extractSafePreconnectOrigin("https://10.0.0.5/video.mp4")).toBeNull();
    expect(extractSafePreconnectOrigin("not-a-url")).toBeNull();
  });
});

describe("YOCINEMA catalog synchronization & subscription access rules", () => {
  const originalKey = process.env["YOCINEMA_API_KEY"];
  const originalFetch = globalThis.fetch;

  const originalDbFile = process.env["MOVIESTREAM_LOCAL_DB_FILE"];

  beforeEach(() => {
    process.env["MOVIESTREAM_LOCAL_DB_FILE"] = DB_FILE;
    if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
    process.env["YOCINEMA_API_KEY"] = "sync-test-key";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env["YOCINEMA_API_KEY"];
    else process.env["YOCINEMA_API_KEY"] = originalKey;
    if (originalDbFile === undefined) delete process.env["MOVIESTREAM_LOCAL_DB_FILE"];
    else process.env["MOVIESTREAM_LOCAL_DB_FILE"] = originalDbFile;
    if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
  });

  it("verifies database schema and syncs movies, seasons, episodes, and config idempotently", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/movies/facets")) {
        return jsonRes({ success: true, data: { genres: ["Action", "Thriller"], vjs: ["VJ Junior"], types: ["movie", "series"] } });
      }
      if (u.includes("/movies?") && u.includes("page=1")) {
        return jsonRes({
          success: true,
          data: {
            movies: [{ _id: "yo_mov_1", title: "Kampala Nights", type: "movie" }],
            pagination: { page: 1, limit: 100, total: 2, totalPages: 2 },
          },
        });
      }
      if (u.includes("/movies?") && u.includes("page=2")) {
        return jsonRes({
          success: true,
          data: {
            movies: [{ _id: "yo_ser_1", title: "Nile Shadows", type: "series" }],
            pagination: { page: 2, limit: 100, total: 2, totalPages: 2 },
          },
        });
      }
      if (u.endsWith("/movies/yo_mov_1")) {
        return jsonRes({
          success: true,
          data: {
            _id: "yo_mov_1",
            title: "Kampala Nights",
            description: "Thriller set in Kampala",
            releaseDate: "2025-04-01",
            duration: 6600,
            genre: "Action, Thriller",
            cover: "/api/v1/movies/yo_mov_1/cover",
            heroImage: "/api/v1/movies/yo_mov_1/hero",
            stills: "/api/v1/movies/yo_mov_1/stills",
            imdbRating: 8.1,
            imdbRatingCount: 420,
            country: "Uganda",
            type: "movie",
            vjName: "VJ Junior",
            cast: [{ name: "Star One", character: "Lead", castId: "c1", avatarUrl: "/api/v1/movies/yo_mov_1/cast/0/avatar" }],
          },
        });
      }
      if (u.endsWith("/movies/yo_ser_1")) {
        return jsonRes({
          success: true,
          data: {
            _id: "yo_ser_1",
            title: "Nile Shadows",
            description: "Series drama",
            releaseDate: "2024-09-12",
            genre: ["Drama"],
            cover: "/api/v1/movies/yo_ser_1/cover",
            imdbRating: 8.5,
            country: "Uganda",
            type: "series",
            vjName: "VJ Ice P",
            seasons: [
              {
                seasonNumber: 1,
                episodes: [
                  { _id: "yo_ep_1", season: 1, episode: 1, title: "Origin", duration: 48, still: "/api/v1/movies/yo_ser_1/episodes/1/1/still" },
                ],
              },
            ],
          },
        });
      }
      return jsonRes({ error: "Unmocked" }, 404);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const schema = await verifyYocinemaDatabaseSchema(supabaseAdmin);
    expect(schema.ready).toBe(true);
    expect(schema.checkedTables).toContain("seasons");
    expect(schema.checkedTables).toContain("yocinema_error_logs");
    expect(schema.checkedTables).toContain("yocinema_api_config");

    const first = await syncYocinemaCatalog({ triggerType: "manual" });
    expect(first.status).toBe("success");
    expect(first.moviesSynced).toBe(1);
    expect(first.seriesSynced).toBe(1);
    expect(first.seasonsSynced).toBe(1);
    expect(first.episodesSynced).toBe(1);
    expect(first.newlyAdded).toBe(2);

    const { data: syncedMovie } = await supabaseAdmin
      .from("movies")
      .select("id, title, poster_url, vj_name, country, duration_minutes")
      .eq("yocinema_id", "yo_mov_1")
      .single();
    expect(syncedMovie?.title).toBe("Kampala Nights");
    expect(syncedMovie?.poster_url).toContain("/api/yocinema/image?path=");
    expect(syncedMovie?.vj_name).toBe("VJ Junior");
    expect(syncedMovie?.duration_minutes).toBe(110);

    const { data: syncedSeason } = await supabaseAdmin
      .from("seasons")
      .select("id, season_number, yocinema_season_id")
      .eq("yocinema_season_id", "yo_ser_1:s1")
      .single();
    expect(syncedSeason?.season_number).toBe(1);

    const { data: syncedEp } = await supabaseAdmin
      .from("episodes")
      .select("id, season_id")
      .eq("yocinema_episode_id", "yo_ep_1")
      .single();
    expect(syncedEp?.season_id).toBe(syncedSeason?.id);

    const { data: cfg } = await supabaseAdmin
      .from("yocinema_api_config")
      .select("last_sync_status, last_sync_at")
      .eq("id", "default")
      .single();
    expect(cfg?.last_sync_status).toBe("success");
    expect(cfg?.last_sync_at).toBeTruthy();

    // Seed watch history & watchlist referencing synced movie, then run sync a second time
    const testUserId = "00000000-0000-4000-8000-000000000099";
    await supabaseAdmin.from("watch_history").insert({
      user_id: testUserId,
      movie_id: syncedMovie!.id,
      position_seconds: 345,
      duration_seconds: 6600,
    });
    await supabaseAdmin.from("watchlist").insert({
      user_id: testUserId,
      movie_id: syncedMovie!.id,
    });

    const second = await syncYocinemaCatalog({ triggerType: "scheduled" });
    expect(second.status).toBe("success");
    expect(second.newlyAdded).toBe(0);

    const { data: allYoMovies } = await supabaseAdmin
      .from("movies")
      .select("id")
      .eq("yocinema_id", "yo_mov_1");
    expect(allYoMovies).toHaveLength(1);

    const { data: preservedHistory } = await supabaseAdmin
      .from("watch_history")
      .select("position_seconds")
      .eq("user_id", testUserId)
      .eq("movie_id", syncedMovie!.id)
      .single();
    expect(preservedHistory?.position_seconds).toBe(345);

    const { data: preservedWatchlist } = await supabaseAdmin
      .from("watchlist")
      .select("id")
      .eq("user_id", testUserId)
      .eq("movie_id", syncedMovie!.id);
    expect(preservedWatchlist).toHaveLength(1);
  });

  it("aborts sync safely before contacting YOCINEMA if required tables are missing", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const fakeMissingClient = {
      from: (table: string) => ({
        select: async () =>
          table === "seasons"
            ? { data: null, error: { message: 'relation "public.seasons" does not exist' } }
            : { data: null, error: null },
      }),
    } as unknown as Parameters<typeof verifyYocinemaDatabaseSchema>[0];

    const check = await verifyYocinemaDatabaseSchema(fakeMissingClient);
    expect(check.ready).toBe(false);
    expect(check.missingTables[0]?.table).toBe("seasons");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces active, cancelled-unexpired, and expired subscription access rules", async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const future = new Date(Date.now() + 3 * 86400_000).toISOString();
    const past = new Date(Date.now() - 86400_000).toISOString();

    const activeUser = "00000000-0000-4000-8000-000000000101";
    const cancelledButValidUser = "00000000-0000-4000-8000-000000000102";
    const expiredUser = "00000000-0000-4000-8000-000000000103";

    await supabaseAdmin.from("subscriptions").insert([
      { user_id: activeUser, plan_id: "p1", plan_name: "Weekly", expires_at: future },
      { user_id: cancelledButValidUser, plan_id: "p1", plan_name: "Weekly", cancelled_at: new Date().toISOString(), expires_at: future },
      { user_id: expiredUser, plan_id: "p1", plan_name: "Weekly", expires_at: past },
    ]);

    expect(await hasPremiumAccess(supabaseAdmin, activeUser)).toBe(true);
    expect(await hasPremiumAccess(supabaseAdmin, cancelledButValidUser)).toBe(true);
    expect(await hasPremiumAccess(supabaseAdmin, expiredUser)).toBe(false);

    const ticket = signPlaybackTicket({
      yocinemaId: "yo_mov_1",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    expect(ticket.split(".")).toHaveLength(2);
  });

  it("identifies aborted requests and nested abort error chains without masking genuine errors", () => {
    const abortedWithCause = new Error("aborted", { cause: new Error("aborted") });
    expect(isAbortError(abortedWithCause)).toBe(true);

    const domAbort = new Error("The operation was aborted");
    domAbort.name = "AbortError";
    expect(isAbortError(domAbort)).toBe(true);

    const connReset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    expect(isAbortError(new Error("stream failed", { cause: connReset }))).toBe(true);

    const controller = new AbortController();
    controller.abort();
    const abortedRequest = new Request("https://example.com/", { signal: controller.signal });
    expect(isAbortError(new Error("anything"), abortedRequest)).toBe(true);

    expect(isAbortError(new TypeError("Cannot read properties of undefined"))).toBe(false);
  });

  it("detects Supabase project mismatches, misused keys, and invalid Drizzle DB URLs", () => {
    const fakeJwt = (payload: Record<string, string>) =>
      `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

    const mismatch = auditSupabaseEnvConfig({
      SUPABASE_PROJECT_ID: "proj_new",
      VITE_SUPABASE_PROJECT_ID: "proj_new",
      SUPABASE_URL: "https://proj_new.supabase.co",
      VITE_SUPABASE_URL: "https://proj_new.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_demo_key",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_demo_key",
      SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ role: "service_role", ref: "proj_old" }),
      DATABASE_URL: "https://proj_new.supabase.co",
    });

    expect(mismatch.mode).toBe("supabase");
    expect(mismatch.serviceRoleKey.projectRef).toBe("proj_old");
    expect(mismatch.drizzleDbValidProtocol).toBe(false);
    expect(mismatch.issues.some((i) => i.includes('belongs to project "proj_old"'))).toBe(true);
    expect(mismatch.issues.some((i) => i.includes("postgres://"))).toBe(true);

    const aligned = auditSupabaseEnvConfig({
      SUPABASE_PROJECT_ID: "proj_new",
      VITE_SUPABASE_PROJECT_ID: "proj_new",
      SUPABASE_URL: "https://proj_new.supabase.co",
      VITE_SUPABASE_URL: "https://proj_new.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: fakeJwt({ role: "anon", ref: "proj_new" }),
      VITE_SUPABASE_PUBLISHABLE_KEY: fakeJwt({ role: "anon", ref: "proj_new" }),
      SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ role: "service_role", ref: "proj_new" }),
      DATABASE_URL: "postgresql://postgres:pass@db.proj_new.supabase.co:5432/postgres",
    });
    expect(aligned.issues).toEqual([]);
    expect(aligned.drizzleDbValidProtocol).toBe(true);
  });

  it("normalizes Supabase URLs with accidental /rest/v1 paths and bypasses legacy Lovable proxy URLs", () => {
    const fakeJwt = (payload: Record<string, string>) =>
      `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

    expect(normalizeSupabaseUrl("https://cbeqcxecafbuzupjoppj.supabase.co/rest/v1/")).toBe(
      "https://cbeqcxecafbuzupjoppj.supabase.co",
    );
    expect(normalizeSupabaseUrl("Copy https://cbeqcxecafbuzupjoppj.supabase.co/auth/v1")).toBe(
      "https://cbeqcxecafbuzupjoppj.supabase.co",
    );
    expect(isLovableManagedUrl("https://c--1234-prod.lovable.cloud")).toBe(true);
    expect(isLovableManagedUrl("https://cbeqcxecafbuzupjoppj.supabase.co")).toBe(false);

    const resolved = resolveServerSupabaseConfig({
      SUPABASE_URL: "https://c--1234-prod.lovable.cloud",
      VITE_SUPABASE_URL: "https://cbeqcxecafbuzupjoppj.supabase.co/rest/v1/",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_user_key",
      SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ role: "service_role", ref: "cbeqcxecafbuzupjoppj" }),
    });
    expect(resolved.url).toBe("https://cbeqcxecafbuzupjoppj.supabase.co");
    expect(resolved.projectRef).toBe("cbeqcxecafbuzupjoppj");
    expect(resolved.staleLovableUrlIgnored).toBe(true);
    expect(resolved.normalizedUrlPathStripped).toBe(true);

    const audit = auditSupabaseEnvConfig({
      SUPABASE_PROJECT_ID: "ivnpzjjbwbwcelvavjbl",
      SUPABASE_URL: "https://c--1234-prod.lovable.cloud",
      VITE_SUPABASE_URL: "https://cbeqcxecafbuzupjoppj.supabase.co/rest/v1/",
      VITE_SUPABASE_PROJECT_ID: "https://cbeqcxecafbuzupjoppj.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_user_key",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_old_lovable_key",
      SUPABASE_SERVICE_ROLE_KEY: fakeJwt({ role: "service_role", ref: "cbeqcxecafbuzupjoppj" }),
    });
    expect(audit.resolvedUrl).toBe("https://cbeqcxecafbuzupjoppj.supabase.co");
    expect(audit.issues.some((i) => i.includes("legacy Lovable Cloud proxy"))).toBe(true);
    expect(audit.issues.some((i) => i.includes("/rest/v1/"))).toBe(true);
    expect(audit.issues.some((i) => i.includes("VITE_SUPABASE_PUBLISHABLE_KEY"))).toBe(true);
  });
});
