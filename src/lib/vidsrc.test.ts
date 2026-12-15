import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildVidSrcEmbedUrl,
  buildVidSrcInfoApiUrl,
  buildVidSrcLatestApiUrl,
  buildVidSrcSubtitlesJson,
  clearVidSrcCaches,
  fetchVidSrcContentInfo,
  fetchVidSrcIdList,
  fetchVidSrcLatestEpisodes,
  fetchVidSrcLatestMovies,
  fetchVidSrcLatestTv,
  isAllowedVidSrcEmbedUrl,
  isCustomVidSrcDomain,
  normalizeVidSrcDsLang,
  parseVidSrcMediaId,
  resolveSafeVidSrcBaseUrl,
  validateVidSrcDomainOrigin,
  validateVidSrcSubtitleUrl,
} from "./vidsrc.server";
import { isAllowedVidSrcClientUrl } from "@/components/ms/RiveStreamEmbedPlayer";
import { buildAvailablePlaybackSources } from "@/components/ms/PlaybackSourceSelector";

describe("VidSrc (vidsrc.sh + custom domain) API integration", () => {
  beforeEach(() => {
    clearVidSrcCaches();
  });

  it("builds vidsrc.sh movie & TV embed URLs in both path and query string formats", () => {
    const movieImdb = buildVidSrcEmbedUrl({ type: "movie", id: "tt1300854" });
    expect(movieImdb.success).toBe(true);
    if (movieImdb.success) {
      expect(movieImdb.embedUrl).toBe("https://vidsrc.sh/embed/movie/tt1300854");
      expect(movieImdb.idKind).toBe("imdb");
    }

    const movieQuery = buildVidSrcEmbedUrl({ type: "movie", id: "tt1300854", format: "query" });
    expect(movieQuery.success).toBe(true);
    if (movieQuery.success) {
      expect(movieQuery.embedUrl).toBe("https://vidsrc.sh/embed/movie?imdb=tt1300854");
    }

    const tvPicker = buildVidSrcEmbedUrl({ type: "tv", id: 1399 });
    expect(tvPicker.success).toBe(true);
    if (tvPicker.success) {
      expect(tvPicker.embedUrl).toBe("https://vidsrc.sh/embed/tv/1399");
    }

    const tvEpPath = buildVidSrcEmbedUrl({ type: "tv", id: 1399, season: 1, episode: 1 });
    expect(tvEpPath.success).toBe(true);
    if (tvEpPath.success) {
      expect(tvEpPath.embedUrl).toBe("https://vidsrc.sh/embed/tv/1399/1/1");
    }

    const tvEpQuery = buildVidSrcEmbedUrl({
      type: "tv",
      id: 1399,
      season: 1,
      episode: 1,
      format: "query",
    });
    expect(tvEpQuery.success).toBe(true);
    if (tvEpQuery.success) {
      expect(tvEpQuery.embedUrl).toBe("https://vidsrc.sh/embed/tv?tmdb=1399&season=1&episode=1");
    }
  });

  it("supports playback & subtitle query parameters (autoplay, autonext, startAt, ds_lang, sub_url)", () => {
    const movieWithParams = buildVidSrcEmbedUrl({
      type: "movie",
      id: "tt1300854",
      autoplay: true,
      startAt: 300,
      dsLang: "en,fr,de",
      subUrl: "https://example.com/subs/en.srt",
      subLabel: "English",
      subLang: "en",
    });
    expect(movieWithParams.success).toBe(true);
    if (movieWithParams.success) {
      const parsed = new URL(movieWithParams.embedUrl);
      expect(parsed.origin).toBe("https://vidsrc.sh");
      expect(parsed.pathname).toBe("/embed/movie/tt1300854");
      expect(parsed.searchParams.get("autoplay")).toBe("1");
      expect(parsed.searchParams.get("startAt")).toBe("300");
      expect(parsed.searchParams.get("ds_lang")).toBe("en,fr,de");
      expect(parsed.searchParams.get("sub_url")).toBe("https://example.com/subs/en.srt");
      expect(parsed.searchParams.get("sub_label")).toBe("English");
      expect(parsed.searchParams.get("sub_lang")).toBe("en");
    }

    const tvAutoNext = buildVidSrcEmbedUrl({
      type: "tv",
      id: "tt0944947",
      autonext: true,
    });
    expect(tvAutoNext.success).toBe(true);
    if (tvAutoNext.success) {
      expect(tvAutoNext.embedUrl).toBe("https://vidsrc.sh/embed/tv/tt0944947?autonext=1");
    }

    // Legacy vidsrc.to compatibility
    const legacy = buildVidSrcEmbedUrl(
      {
        type: "movie",
        id: 927085,
        subFile: "https://cdn.example.com/en.vtt",
        subLabel: "English",
      },
      { baseUrl: "https://vidsrc.to" },
    );
    expect(legacy.success).toBe(true);
    if (legacy.success) {
      const parsed = new URL(legacy.embedUrl);
      expect(parsed.origin).toBe("https://vidsrc.to");
      expect(parsed.searchParams.get("sub.file")).toBe("https://cdn.example.com/en.vtt");
      expect(parsed.searchParams.get("sub.label")).toBe("English");
    }

    expect(normalizeVidSrcDsLang("en,fr,de")).toBe("en,fr,de");
    expect(normalizeVidSrcDsLang("en,fr,de,es")).toBeNull();
    expect(normalizeVidSrcDsLang("en;drop")).toBeNull();
  });

  it("validates custom domains strictly and rejects SSRF / non-HTTPS / invalid IDs", () => {
    expect(validateVidSrcDomainOrigin("player.yoursite.com")).toBe("https://player.yoursite.com");
    expect(validateVidSrcDomainOrigin("https://player.yoursite.com/")).toBe(
      "https://player.yoursite.com",
    );
    expect(isCustomVidSrcDomain("https://player.yoursite.com")).toBe(true);
    expect(isCustomVidSrcDomain("https://vidsrc.sh")).toBe(false);

    // Reject unsafe custom domains
    expect(validateVidSrcDomainOrigin("http://player.yoursite.com")).toBeNull();
    expect(validateVidSrcDomainOrigin("https://127.0.0.1")).toBeNull();
    expect(validateVidSrcDomainOrigin("https://169.254.169.254")).toBeNull();
    expect(validateVidSrcDomainOrigin("https://localhost")).toBeNull();
    expect(validateVidSrcDomainOrigin("https://user:pass@player.yoursite.com")).toBeNull();
    expect(validateVidSrcDomainOrigin("https://player.yoursite.com/evil")).toBeNull();

    expect(resolveSafeVidSrcBaseUrl("http://127.0.0.1")).toBe("https://vidsrc.sh");
    expect(resolveSafeVidSrcBaseUrl("https://player.yoursite.com")).toBe(
      "https://player.yoursite.com",
    );

    expect(parseVidSrcMediaId("javascript:alert(1)")).toBeNull();
    expect(validateVidSrcSubtitleUrl("http://cdn.example.com/en.vtt")).toBeNull();
    expect(validateVidSrcSubtitleUrl("https://127.0.0.1/en.vtt")).toBeNull();

    // Server & client embed origin validation including custom domain & alternate season-episode path
    expect(
      isAllowedVidSrcEmbedUrl(
        "https://player.yoursite.com/embed/movie/tt1300854?autoplay=1",
        "https://player.yoursite.com",
      ),
    ).toBe(true);
    expect(isAllowedVidSrcEmbedUrl("https://vidsrc.sh/embed/tv/1399/1-1")).toBe(true);
    expect(isAllowedVidSrcEmbedUrl("https://vidsrc.sh/embed/movie?imdb=tt1300854")).toBe(true);
    expect(
      isAllowedVidSrcClientUrl(
        "https://player.yoursite.com/embed/tv/1399/1/1",
        "https://player.yoursite.com",
      ),
    ).toBe(true);
    expect(
      isAllowedVidSrcClientUrl(
        "https://evil.com/embed/movie/tt1300854",
        "https://player.yoursite.com",
      ),
    ).toBe(false);

    const tracks = buildVidSrcSubtitlesJson([
      { file: "https://domain.com/file1.vtt", label: "English" },
      { file: "https://domain.com/file2.srt", label: "Japanese" },
      { file: "http://evil.local/bad.vtt", label: "Bad" },
    ]);
    expect(tracks).toEqual([
      { file: "https://domain.com/file1.vtt", label: "English", kind: "captions" },
      { file: "https://domain.com/file2.srt", label: "Japanese", kind: "captions" },
    ]);
  });

  it("queries Content Info (/info/*.json) for movies, shows, episodes, and 404 responses", async () => {
    expect(buildVidSrcInfoApiUrl({ type: "movie", id: "tt1300854" })).toEqual({
      ok: true,
      type: "movie",
      id: "tt1300854",
      url: "https://vidsrc.sh/info/movie/tt1300854.json",
    });
    expect(buildVidSrcInfoApiUrl({ type: "tv", id: 1399, season: 1, episode: 1 })).toEqual({
      ok: true,
      type: "tv",
      id: "1399",
      season: 1,
      episode: 1,
      url: "https://vidsrc.sh/info/tv/1399/1/1.json",
    });

    const mockFetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/info/tv/1399.json")) {
        return new Response(
          JSON.stringify({
            status_code: 200,
            type: "tv",
            imdb_id: "tt0944947",
            tmdb_id: "1399",
            title: "Game of Thrones",
            year: 2011,
            quality: "1080p",
            seasons: [
              { season: 1, episodes: 10, first_episode: 1, last_episode: 10, quality: "1080p" },
            ],
            total_episodes: 73,
            poster: "https://image.tmdb.org/t/p/w500/got.jpg",
            imdb_rating: 9.2,
            embed_url: "https://vidsrc.sh/embed/tv/tt0944947",
            embed_url_tmdb: "https://vidsrc.sh/embed/tv/1399",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          status_code: 404,
          error: "not found",
          message: "This title is not available.",
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const tvInfo = await fetchVidSrcContentInfo({ type: "tv", id: 1399 }, { fetchImpl: mockFetch });
    expect(tvInfo.success).toBe(true);
    if (tvInfo.success && tvInfo.available) {
      expect(tvInfo.title).toBe("Game of Thrones");
      expect(tvInfo.quality).toBe("1080p");
      expect(tvInfo.totalEpisodes).toBe(73);
      expect(tvInfo.seasons?.[0]?.episodes).toBe(10);
    }

    const missing = await fetchVidSrcContentInfo(
      { type: "movie", id: 9999999 },
      { fetchImpl: mockFetch },
    );
    expect(missing.success).toBe(true);
    if (missing.success) {
      expect(missing.available).toBe(false);
    }
  });

  it("fetches vidsrc.sh paginated Latest Content Lists and daily Content ID Lists", async () => {
    expect(buildVidSrcLatestApiUrl({ kind: "movie", page: 1 })).toEqual({
      ok: true,
      kind: "movie",
      feedType: "latest",
      page: 1,
      url: "https://vidsrc.sh/movies/latest/page-1.json",
    });
    expect(buildVidSrcLatestApiUrl({ kind: "tv", page: 2 })).toEqual({
      ok: true,
      kind: "tv",
      feedType: "latest",
      page: 2,
      url: "https://vidsrc.sh/tvshows/latest/page-2.json",
    });
    expect(buildVidSrcLatestApiUrl({ kind: "episode", page: 3 })).toEqual({
      ok: true,
      kind: "episode",
      feedType: "latest",
      page: 3,
      url: "https://vidsrc.sh/episodes/latest/page-3.json",
    });
    // Legacy vidsrc.to vapi path still works when configured
    expect(
      buildVidSrcLatestApiUrl({ kind: "movie", type: "add", page: 15 }, { baseUrl: "https://vidsrc.to" }),
    ).toEqual({
      ok: true,
      kind: "movie",
      feedType: "add",
      page: 15,
      url: "https://vidsrc.to/vapi/movie/add/15",
    });

    const mockFetch = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith("/movies/latest/page-1.json")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                imdb_id: "tt1300854",
                tmdb_id: "68721",
                title: "Iron Man 3 2013",
                quality: "1080p",
                time_added: "2026-08-04 20:50:35",
              },
            ],
            pages: 1833,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.endsWith("/tvshows/latest/page-1.json")) {
        return new Response(
          JSON.stringify({
            result: [{ imdb_id: "tt0944947", tmdb_id: "1399", title: "Game of Thrones 2011" }],
            pages: 420,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.endsWith("/episodes/latest/page-1.json")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                imdb_id: "tt0944947",
                tmdb_id: "1399",
                show_title: "Game of Thrones 2011",
                season: 1,
                episode: 1,
                quality: "1080p",
              },
            ],
            pages: 900,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("tt1300854\ntt0944947\n314541_1x3\n", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }) as unknown as typeof fetch;

    const movies = await fetchVidSrcLatestMovies({ page: 1 }, { fetchImpl: mockFetch });
    expect(movies.success).toBe(true);
    if (movies.success) {
      expect(movies.totalPages).toBe(1833);
      expect(movies.items[0]?.title).toBe("Iron Man 3");
      expect(movies.items[0]?.releaseYear).toBe(2013);
      expect(movies.items[0]?.embedUrlTmdb).toBe("https://vidsrc.sh/embed/movie/68721");
    }

    const tv = await fetchVidSrcLatestTv({ page: 1 }, { fetchImpl: mockFetch });
    expect(tv.success).toBe(true);
    if (tv.success) {
      expect(tv.items[0]?.embedUrlTmdb).toBe("https://vidsrc.sh/embed/tv/1399");
    }

    const episodes = await fetchVidSrcLatestEpisodes({ page: 1 }, { fetchImpl: mockFetch });
    expect(episodes.success).toBe(true);
    if (episodes.success) {
      expect(episodes.items[0]?.embedUrlTmdb).toBe("https://vidsrc.sh/embed/tv/1399/1/1");
    }

    const ids = await fetchVidSrcIdList(
      { file: "eps_tmdb.txt", offset: 0, limit: 10 },
      { fetchImpl: mockFetch },
    );
    expect(ids.success).toBe(true);
    if (ids.success) {
      expect(ids.totalCount).toBe(3);
      expect(ids.items).toEqual(["tt1300854", "tt0944947", "314541_1x3"]);
    }
  });

  it("exposes VidSrc alongside Bunny Stream and RiveStream in PlaybackSourceSelector when enabled", () => {
    const sources = buildAvailablePlaybackSources({
      primaryLabel: "Bunny Stream",
      hasPrimarySource: true,
      contentType: "movie",
      tmdbId: 68721,
      riveConfig: null,
      vidsrcConfig: {
        provider: "vidsrc",
        enabled: true,
        supportedContentTypes: ["movie", "tv"],
        movieEnabled: true,
        tvEnabled: true,
        downloadsEnabled: true,
        urlFormat: "path",
        allowedOrigin: "https://vidsrc.sh",
        isCustomDomain: false,
        supportsImdbId: true,
        supportsTmdbId: true,
        supportsCustomSubtitles: true,
        supportsPlayerEvents: true,
      },
    });
    expect(sources.map((s) => s.id)).toEqual(["primary", "vidsrc"]);
  });

  it("persists admin-selected default URL format (path vs query) in VidSrc config", async () => {
    const { clearVidSrcCaches, getVidSrcConfig, toPublicVidSrcConfig, updateVidSrcConfig } =
      await import("./vidsrc.server");
    const { buildVidSrcEmbedUrl: buildClientEmbedUrl, isApprovedEmbedUrl } =
      await import("./vidsrc-player");

    clearVidSrcCaches();
    const updatedQuery = await updateVidSrcConfig({
      urlFormat: "query",
      updatedBy: "admin-url-format-test",
    });
    expect(updatedQuery.urlFormat).toBe("query");
    expect(toPublicVidSrcConfig(updatedQuery).urlFormat).toBe("query");

    clearVidSrcCaches();
    const reloaded = await getVidSrcConfig({ bypassCache: true });
    expect(reloaded.urlFormat).toBe("query");

    const clientQueryUrl = buildClientEmbedUrl({
      domain: "vidsrc.sh",
      mediaType: "movie",
      imdbId: "tt1300854",
      urlFormat: "query",
    });
    expect(clientQueryUrl).toBe("https://vidsrc.sh/embed/movie?imdb=tt1300854");
    expect(isApprovedEmbedUrl(clientQueryUrl)).toBe(true);

    const restoredPath = await updateVidSrcConfig({
      urlFormat: "path",
      updatedBy: "admin-url-format-test",
    });
    expect(restoredPath.urlFormat).toBe("path");
  });
});
