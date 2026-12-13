import { describe, expect, it } from "vitest";
import { getBunnyMirrorServerConfig } from "./bunny-stream.server";
import {
  buildBunnyMirrorPlayback,
  getBunnyMirrorAutoSettings,
  isBunnyMirrorAutoEnabled,
  mapBunnyNumericStatus,
  setBunnyMirrorAutoPaused,
  validateSafeMirrorFetchUrl,
} from "./bunny-mirror.server";

describe("dedicated Bunny Stream mirror isolation & security", () => {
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

  it("enables automatic mirroring by default once dedicated BUNNY_MIRROR_* secrets are configured", () => {
    setBunnyMirrorAutoPaused(false);
    const env = {
      BUNNY_MIRROR_LIBRARY_ID: "999888",
      BUNNY_MIRROR_API_KEY: "mirror-secret",
    };

    expect(isBunnyMirrorAutoEnabled({})).toBe(false);
    expect(isBunnyMirrorAutoEnabled(env)).toBe(true);
    expect(isBunnyMirrorAutoEnabled({ ...env, BUNNY_MIRROR_AUTO_ENABLED: "false" })).toBe(false);

    setBunnyMirrorAutoPaused(true);
    expect(isBunnyMirrorAutoEnabled(env)).toBe(false);
    setBunnyMirrorAutoPaused(false);
    expect(isBunnyMirrorAutoEnabled(env)).toBe(true);
  });

  it("clamps automatic concurrency and interval settings safely", () => {
    const defaults = getBunnyMirrorAutoSettings({});
    expect(defaults.enabledByEnv).toBe(true);
    expect(defaults.maxConcurrent).toBe(6);
    expect(defaults.intervalSeconds).toBe(90);

    const clampedHigh = getBunnyMirrorAutoSettings({
      BUNNY_MIRROR_MAX_CONCURRENT: "999",
      BUNNY_MIRROR_INTERVAL_SECONDS: "5",
    });
    expect(clampedHigh.maxConcurrent).toBe(15);
    expect(clampedHigh.intervalSeconds).toBe(90); // below 30 falls back to default 90
  });
});
