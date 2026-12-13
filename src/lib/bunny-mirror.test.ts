import { afterEach, describe, expect, it, vi } from "vitest";
import { getBunnyMirrorServerConfig } from "./bunny-stream.server";
import {
  buildBunnyMirrorDedupeKey,
  buildBunnyMirrorDisplayTitle,
  buildBunnyMirrorPlayback,
  buildBunnyMirrorPosterObjectKey,
  buildBunnyMirrorSourceUrlHash,
  buildBunnyStreamVideoMetaTags,
  deduplicateMirrorCatalogEntries,
  fetchValidatedPosterImage,
  getBunnyMirrorAutoSettings,
  isBunnyMirrorAutoEnabled,
  isBunnyMirrorPlaybackEnabled,
  isR2PosterMirrorEnabled,
  mapBunnyNumericStatus,
  normalizeBunnyTitleForMatch,
  setBunnyStreamVideoThumbnail,
  syncBunnyStreamVideoMetadata,
  syncFullMirrorAssetsAndMetadata,
  syncMirrorPosterAndBunnyThumbnail,
  validateSafeMirrorFetchUrl,
} from "./bunny-mirror.server";

describe("dedicated Bunny Stream mirror isolation, deduplication & security", () => {
  it("never falls back to primary BUNNY_STREAM_* variables", () => {
    const cfg = getBunnyMirrorServerConfig({
      BUNNY_STREAM_LIBRARY_ID: "111111",
      BUNNY_STREAM_API_KEY: "primary-secret",
      BUNNY_STREAM_CDN_HOSTNAME: "vz-primary.b-cdn.net",
      BUNNY_STREAM_TOKEN_AUTH_KEY: "primary-token",
    });

    expect(cfg.configured).toBe(false);
    expect(cfg.libraryId).toBeNull();
    expect(cfg.apiKey).toBeNull();
    expect(cfg.cdnHostname).toBeNull();
    expect(cfg.tokenAuthKey).toBeNull();
  });

  it("reads dedicated BUNNY_MIRROR_* variables independently", () => {
    const cfg = getBunnyMirrorServerConfig({
      BUNNY_STREAM_LIBRARY_ID: "111111",
      BUNNY_STREAM_API_KEY: "primary-secret",
      BUNNY_MIRROR_LIBRARY_ID: "999888",
      BUNNY_MIRROR_API_KEY: "mirror-secret",
      BUNNY_MIRROR_CDN_HOSTNAME: "https://vz-mirror-123.b-cdn.net/",
      BUNNY_MIRROR_TOKEN_AUTH_KEY: "mirror-token",
    });

    expect(cfg.configured).toBe(true);
    expect(cfg.libraryId).toBe("999888");
    expect(cfg.apiKey).toBe("mirror-secret");
    expect(cfg.cdnHostname).toBe("vz-mirror-123.b-cdn.net");
    expect(cfg.tokenAuthKey).toBe("mirror-token");
  });

  it("blocks non-https, loopback, private, and link-local URLs in validateSafeMirrorFetchUrl", () => {
    expect(validateSafeMirrorFetchUrl("https://cdn.example.com/movies/film.mp4")).toBe(
      "https://cdn.example.com/movies/film.mp4",
    );
    expect(validateSafeMirrorFetchUrl("http://cdn.example.com/movies/film.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://localhost/video.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://127.0.0.1/video.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://169.254.169.254/latest/meta-data/")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://10.0.0.5/internal.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://192.168.1.10/internal.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://172.16.0.2/internal.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://[::1]/internal.mp4")).toBeNull();
    expect(validateSafeMirrorFetchUrl("https://user:pass@cdn.example.com/movie.mp4")).toBeNull();
  });

  it("builds direct adaptive HLS playlist URL with embedUrl=null when CDN hostname is configured", () => {
    const playback = buildBunnyMirrorPlayback(
      {
        bunny_library_id: "999888",
        bunny_video_id: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
        bunny_cdn_hostname: "vz-mirror-123.b-cdn.net",
      },
      {
        expiresUnixSec: 1800000000,
        env: {
          BUNNY_MIRROR_LIBRARY_ID: "999888",
          BUNNY_MIRROR_CDN_HOSTNAME: "vz-mirror-123.b-cdn.net",
          BUNNY_MIRROR_TOKEN_AUTH_KEY: "test-mirror-token",
        },
      },
    );

    expect(playback).not.toBeNull();
    expect(playback?.provider).toBe("bunny");
    expect(playback?.isHls).toBe(true);
    expect(playback?.videoFormat).toBe("hls");
    expect(playback?.embedUrl).toBeNull();
    expect(playback?.url).toContain("https://vz-mirror-123.b-cdn.net/bcdn_token=");
    expect(playback?.url).toContain("/a1b2c3d4-e5f6-4789-abcd-1234567890ab/playlist.m3u8");
    expect(playback?.preconnectOrigin).toBe("https://vz-mirror-123.b-cdn.net");
  });

  it("rejects pending claim placeholder IDs from playback URL building", () => {
    const playback = buildBunnyMirrorPlayback(
      {
        bunny_library_id: "999888",
        bunny_video_id: "pending:12345678-1234-1234-1234-1234567890ab",
        bunny_cdn_hostname: "vz-mirror-123.b-cdn.net",
      },
      { expiresUnixSec: 1800000000 },
    );
    expect(playback).toBeNull();
  });

  it("falls back to Bunny embed URL when CDN hostname is not set", () => {
    const playback = buildBunnyMirrorPlayback(
      {
        bunny_library_id: "999888",
        bunny_video_id: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
        bunny_cdn_hostname: null,
      },
      {
        expiresUnixSec: 1800000000,
        env: {
          BUNNY_MIRROR_LIBRARY_ID: "999888",
        },
      },
    );

    expect(playback).not.toBeNull();
    expect(playback?.isHls).toBe(false);
    expect(playback?.embedUrl).toContain(
      "https://player.mediadelivery.net/embed/999888/a1b2c3d4-e5f6-4789-abcd-1234567890ab",
    );
  });

  it("maps Bunny Stream numeric status codes accurately", () => {
    expect(mapBunnyNumericStatus(0)).toBe("queued");
    expect(mapBunnyNumericStatus(1)).toBe("processing");
    expect(mapBunnyNumericStatus(2)).toBe("processing");
    expect(mapBunnyNumericStatus(3, "")).toBe("transcoding");
    expect(mapBunnyNumericStatus(3, "360p,480p,720p")).toBe("ready");
    expect(mapBunnyNumericStatus(4, "")).toBe("ready");
    expect(mapBunnyNumericStatus(5)).toBe("failed");
    expect(mapBunnyNumericStatus(6)).toBe("failed");
  });

  it("produces stable dedupe keys and source URL hashes ignoring expiring tokens", () => {
    expect(
      buildBunnyMirrorDedupeKey({
        mediaType: "movie",
        title: "John Wick: Chapter 4!",
        vjName: "VJ Junior",
      }),
    ).toBe("movie:john-wick-chapter-4:vj-junior");

    expect(
      buildBunnyMirrorDedupeKey({
        mediaType: "episode",
        title: "Episode 2",
        seriesTitle: "Squid Game",
        seasonNumber: 1,
        episodeNumber: 2,
        vjName: "VJ Ice P",
      }),
    ).toBe("episode:squid-game:s01e02:vj-ice-p");

    const h1 = buildBunnyMirrorSourceUrlHash(
      "https://cdn.example.com/movies/John%20Wick.mp4?token=aaa&expires=100",
    );
    const h2 = buildBunnyMirrorSourceUrlHash(
      "https://CDN.EXAMPLE.COM/movies/John%20Wick.mp4?token=bbb&expires=999",
    );
    expect(h1).not.toBeNull();
    expect(h1).toBe(h2);

    const disp = buildBunnyMirrorDisplayTitle({
      mediaType: "episode",
      title: "Red Light",
      seriesTitle: "Squid Game",
      seasonNumber: 1,
      episodeNumber: 1,
    });
    expect(normalizeBunnyTitleForMatch(disp)).toBe("squid-game-s01e01-red-light");
  });

  it("deduplicates repeated catalog entries by ID, normalized title+VJ, and identical source URL", () => {
    const entries = [
      {
        externalId: "1001",
        mediaType: "movie" as const,
        title: "Extraction 2",
        seriesTitle: null,
        seasonNumber: null,
        episodeNumber: null,
        vjName: "VJ Junior",
        sourceUrl: "https://cdn.example.com/v/extraction2.mp4?sig=1",
      },
      // Repeated movie with different ID & punctuation
      {
        externalId: "1002",
        mediaType: "movie" as const,
        title: "Extraction 2!",
        seriesTitle: null,
        seasonNumber: null,
        episodeNumber: null,
        vjName: "VJ Junior",
        sourceUrl: "https://cdn.example.com/v/extraction2-alt.mp4",
      },
      // Repeated video file under different title
      {
        externalId: "1003",
        mediaType: "movie" as const,
        title: "Extraction Two",
        seriesTitle: null,
        seasonNumber: null,
        episodeNumber: null,
        vjName: "VJ Junior",
        sourceUrl: "https://cdn.example.com/v/extraction2.mp4?sig=2",
      },
      // Distinct movie
      {
        externalId: "1004",
        mediaType: "movie" as const,
        title: "Dune Part Two",
        seriesTitle: null,
        seasonNumber: null,
        episodeNumber: null,
        vjName: "VJ Ice P",
        sourceUrl: "https://cdn.example.com/v/dune2.mp4",
      },
    ];

    const { unique, duplicateCount } = deduplicateMirrorCatalogEntries(entries);
    expect(unique).toHaveLength(2);
    expect(duplicateCount).toBe(2);
    expect(unique.map((u) => u.title)).toEqual(["Dune Part Two", "Extraction Two"]);
  });

  it("enables automatic mirroring by default once dedicated BUNNY_MIRROR_* secrets are configured", () => {
    const env = {
      BUNNY_MIRROR_LIBRARY_ID: "999888",
      BUNNY_MIRROR_API_KEY: "mirror-secret",
    };

    expect(isBunnyMirrorAutoEnabled({})).toBe(false);
    expect(isBunnyMirrorAutoEnabled(env)).toBe(true);
    expect(isBunnyMirrorAutoEnabled({ ...env, BUNNY_MIRROR_AUTO_ENABLED: "false" })).toBe(false);

    const defaults = getBunnyMirrorAutoSettings({});
    expect(defaults.enabledByEnv).toBe(true);
    expect(defaults.maxConcurrent).toBe(6);
    expect(defaults.intervalSeconds).toBe(60);

    const clampedHigh = getBunnyMirrorAutoSettings({
      BUNNY_MIRROR_MAX_CONCURRENT: "999",
      BUNNY_MIRROR_INTERVAL_SECONDS: "5",
    });
    expect(clampedHigh.maxConcurrent).toBe(15);
    expect(clampedHigh.intervalSeconds).toBe(60);
  });

  it("keeps live Bunny mirror playback disabled by default until BUNNY_MIRROR_PLAYBACK_ENABLED=true", () => {
    expect(isBunnyMirrorPlaybackEnabled({})).toBe(false);
    expect(isBunnyMirrorPlaybackEnabled({ BUNNY_MIRROR_PLAYBACK_ENABLED: "false" })).toBe(false);
    expect(isBunnyMirrorPlaybackEnabled({ BUNNY_MIRROR_PLAYBACK_ENABLED: "0" })).toBe(false);
    expect(isBunnyMirrorPlaybackEnabled({ BUNNY_MIRROR_PLAYBACK_ENABLED: "true" })).toBe(true);
    expect(isBunnyMirrorPlaybackEnabled({ BUNNY_MIRROR_PLAYBACK_ENABLED: "1" })).toBe(true);
  });
});

describe("automatic Bunny Stream poster thumbnails & R2 poster CDN mirroring", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds deterministic R2 poster keys and detects when R2 public CDN mirroring is configured", () => {
    const k1 = buildBunnyMirrorPosterObjectKey({
      mediaType: "movie",
      externalId: "4201",
      posterUrl: "https://image.tmdb.org/t/p/w500/poster.jpg",
      extension: "jpg",
    });
    const k2 = buildBunnyMirrorPosterObjectKey({
      mediaType: "movie",
      externalId: "4201",
      posterUrl: "https://image.tmdb.org/t/p/w500/poster.jpg",
      extension: "jpg",
    });
    expect(k1).toBe(k2);
    expect(k1).toMatch(/^posters\/bunny-mirror\/movie\/4201-[a-f0-9]{12}\.jpg$/);

    expect(isR2PosterMirrorEnabled({})).toBe(false);
    expect(
      isR2PosterMirrorEnabled({
        R2_ACCOUNT_ID: "acc123",
        R2_ACCESS_KEY_ID: "key123",
        R2_SECRET_ACCESS_KEY: "sec123",
        R2_BUCKET_NAME: "posters",
        R2_PUBLIC_URL: "https://cdn.moviestream.ug",
      }),
    ).toBe(true);
  });

  it("blocks SVG, private URLs, and redirects to private hosts in fetchValidatedPosterImage", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // Private URL rejected without network call
    expect(await fetchValidatedPosterImage("https://127.0.0.1/poster.jpg")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // SVG rejected to prevent XSS
    fetchSpy.mockResolvedValueOnce(
      new Response("<svg></svg>", {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      }),
    );
    expect(await fetchValidatedPosterImage("https://cdn.example.com/evil.svg")).toBeNull();

    // Redirect to internal metadata IP rejected
    fetchSpy.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "https://169.254.169.254/latest/meta-data/" },
      }),
    );
    expect(await fetchValidatedPosterImage("https://cdn.example.com/redirect.jpg")).toBeNull();
  });

  it("sets Bunny Stream custom thumbnail via thumbnailUrl first and falls back to binary upload on upstream block", async () => {
    const fakeJpeg = new Uint8Array(512).fill(0xff);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. Direct URL fetch succeeds
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const resUrl = await setBunnyStreamVideoThumbnail({
      libraryId: "999888",
      apiKey: "mirror-secret",
      videoId: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
      posterUrl: "https://image.tmdb.org/t/p/w500/movie.jpg",
    });
    expect(resUrl).toEqual({ ok: true, method: "url" });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "https://video.bunnycdn.com/library/999888/videos/a1b2c3d4-e5f6-4789-abcd-1234567890ab/thumbnail?thumbnailUrl=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Fw500%2Fmovie.jpg",
      ),
      expect.objectContaining({ method: "POST" }),
    );

    // 2. Bunny rejects remote URL (400) -> server downloads poster and posts raw binary
    fetchSpy.mockResolvedValueOnce(new Response("blocked", { status: 400 }));
    fetchSpy.mockResolvedValueOnce(
      new Response(fakeJpeg, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));

    const resBin = await setBunnyStreamVideoThumbnail({
      libraryId: "999888",
      apiKey: "mirror-secret",
      videoId: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
      posterUrl: "https://softwatch.example.com/posters/movie.jpg",
    });
    expect(resBin).toEqual({ ok: true, method: "binary" });
  });

  it("mirrors poster to R2 CDN when configured and passes R2 URL to Bunny Stream thumbnail API", async () => {
    const fakeWebp = new Uint8Array(512).fill(0xaa);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. Download source poster
    fetchSpy.mockResolvedValueOnce(
      new Response(fakeWebp, { status: 200, headers: { "content-type": "image/webp" } }),
    );
    // 2. R2 HEAD -> 404 (not yet cached)
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 404 }));
    // 3. R2 PUT -> 200
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 200 }));
    // 4. Bunny Stream thumbnail POST with mirrored R2 URL -> 200
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));

    const result = await syncMirrorPosterAndBunnyThumbnail({
      externalId: "8801",
      mediaType: "movie",
      videoId: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
      posterUrl: "https://image.tmdb.org/t/p/w500/dune.webp",
      env: {
        BUNNY_MIRROR_LIBRARY_ID: "999888",
        BUNNY_MIRROR_API_KEY: "mirror-secret",
        BUNNY_MIRROR_CDN_HOSTNAME: "vz-mirror-123.b-cdn.net",
        R2_ACCOUNT_ID: "acc123",
        R2_ACCESS_KEY_ID: "key123",
        R2_SECRET_ACCESS_KEY: "sec123",
        R2_BUCKET_NAME: "posters-bucket",
        R2_PUBLIC_URL: "https://posters.moviestream.ug",
      },
    });

    expect(result.thumbnailSynced).toBe(true);
    expect(result.mirroredPosterUrl).toMatch(
      /^https:\/\/posters\.moviestream\.ug\/posters\/bunny-mirror\/movie\/8801-[a-f0-9]{12}\.webp$/,
    );
    expect(result.syncedAtIso).not.toBeNull();

    // Verify Bunny Stream received the mirrored R2 URL
    const bunnyCall = fetchSpy.mock.calls[3];
    expect(String(bunnyCall?.[0])).toContain("thumbnailUrl=https%3A%2F%2Fposters.moviestream.ug%2F");
  });

  it("builds sanitized Bunny Stream metaTags with description, genres, rating, duration, cast, and series info", () => {
    const tags = buildBunnyStreamVideoMetaTags({
      externalId: "68033",
      mediaType: "movie",
      title: "Psychokinesis",
      vjName: "Vj Soul",
      posterUrl: "https://apposters.b-cdn.net/laba/yo/naki/rR1v2217.jpg",
      backdropUrl: "https://127.0.0.1/unsafe-backdrop.jpg",
      metadata: {
        description: "After drinking water from a mountain spring, a security guard gains superpowers.",
        releaseYear: 2026,
        genres: ["Action", "Sci-Fi"],
        durationMinutes: 101,
        rawDuration: "01h 41m",
        language: "Luganda",
        rating: 8.5,
        quality: "1080p",
        size: "1.23 GB",
        director: "Yeon Sang-ho",
        country: "South Korea",
        castMembers: ["Ryu Seung-ryong", "Shim Eun-kyung"],
      },
    });

    const byProp = new Map(tags.map((t) => [t.property, t.value]));
    expect(byProp.get("description")).toContain("mountain spring");
    expect(byProp.get("genres")).toBe("Action, Sci-Fi");
    expect(byProp.get("vj")).toBe("Vj Soul");
    expect(byProp.get("releaseYear")).toBe("2026");
    expect(byProp.get("durationMinutes")).toBe("101");
    expect(byProp.get("language")).toBe("Luganda");
    expect(byProp.get("rating")).toBe("8.5");
    expect(byProp.get("quality")).toBe("1080p");
    expect(byProp.get("fileSize")).toBe("1.23 GB");
    expect(byProp.get("director")).toBe("Yeon Sang-ho");
    expect(byProp.get("cast")).toBe("Ryu Seung-ryong, Shim Eun-kyung");
    expect(byProp.get("posterUrl")).toBe("https://apposters.b-cdn.net/laba/yo/naki/rR1v2217.jpg");
    // Unsafe private backdrop URL must be omitted
    expect(byProp.has("backdropUrl")).toBe(false);
  });

  it("pushes full movie metadata to Bunny Stream Update Video API alongside the custom thumbnail", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    // 1. Bunny thumbnail POST -> 200
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    // 2. Bunny video metadata POST -> 200
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));

    const result = await syncFullMirrorAssetsAndMetadata({
      externalId: "68033",
      mediaType: "movie",
      videoId: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
      title: "Psychokinesis",
      vjName: "Vj Soul",
      posterUrl: "https://apposters.b-cdn.net/laba/yo/naki/rR1v2217.jpg",
      metadata: {
        description: "A bank security guard gains telekinetic superpowers.",
        backdropUrl: "https://apposters.b-cdn.net/laba/yo/naki/rR1v2217.jpg",
        releaseYear: 2026,
        genres: ["Action", "Comedy"],
        durationMinutes: 101,
        language: "Luganda",
        rating: 8.5,
        quality: "1080p",
        size: "1.23 GB",
      },
      skipLiveFetch: true,
      env: {
        BUNNY_MIRROR_LIBRARY_ID: "999888",
        BUNNY_MIRROR_API_KEY: "mirror-secret",
        BUNNY_MIRROR_CDN_HOSTNAME: "vz-mirror-123.b-cdn.net",
      },
    });

    expect(result.thumbnailSynced).toBe(true);
    expect(result.metadataSynced).toBe(true);
    expect(result.metadataSyncedAtIso).not.toBeNull();

    // Verify Bunny Update Video API received title + metaTags with description & details
    const metaCall = fetchSpy.mock.calls[1];
    expect(String(metaCall?.[0])).toBe(
      "https://video.bunnycdn.com/library/999888/videos/a1b2c3d4-e5f6-4789-abcd-1234567890ab",
    );
    const body = JSON.parse(String((metaCall?.[1] as RequestInit)?.body ?? "{}")) as {
      title?: string;
      metaTags?: Array<{ property: string; value: string }>;
    };
    expect(body.title).toBe("Psychokinesis");
    expect(body.metaTags?.some((t) => t.property === "description" && t.value.includes("telekinetic"))).toBe(true);
    expect(body.metaTags?.some((t) => t.property === "genres" && t.value === "Action, Comedy")).toBe(true);

    // Direct helper rejects invalid IDs without network call
    const invalidRes = await syncBunnyStreamVideoMetadata({
      libraryId: "bad-id",
      apiKey: "secret",
      videoId: "a1b2c3d4-e5f6-4789-abcd-1234567890ab",
      displayTitle: "Test",
      metaTags: [],
    });
    expect(invalidRes.ok).toBe(false);
  });
});


