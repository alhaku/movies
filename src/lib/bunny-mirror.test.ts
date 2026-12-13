import { describe, expect, it } from "vitest";
import { getBunnyMirrorServerConfig } from "./bunny-stream.server";
import {
  buildBunnyMirrorDedupeKey,
  buildBunnyMirrorDisplayTitle,
  buildBunnyMirrorPlayback,
  buildBunnyMirrorSourceUrlHash,
  deduplicateMirrorCatalogEntries,
  getBunnyMirrorAutoSettings,
  isBunnyMirrorAutoEnabled,
  isBunnyMirrorPlaybackEnabled,
  mapBunnyNumericStatus,
  normalizeBunnyTitleForMatch,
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
