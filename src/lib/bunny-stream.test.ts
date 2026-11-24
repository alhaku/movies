import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildBunnyEmbedPlaybackUrl,
  buildBunnySignedCdnUrl,
  buildCanonicalBunnyEmbedUrl,
  isValidBunnyLibraryId,
  isValidBunnyVideoId,
  parseBunnyEmbedUrl,
  resolveBunnySourceFromMediaRow,
  signBunnyEmbedToken,
} from "./bunny-stream.server";
import {
  buildMediaSourcePayload,
  hydrateVideoValueFromMediaSource,
  parseBunnyEmbedUrlClient,
} from "./bunny-admin-helpers";

describe("Bunny Stream URL parsing, validation, and token signing", () => {
  it("validates Bunny Library IDs and Video IDs strictly", () => {
    expect(isValidBunnyLibraryId("312456")).toBe(true);
    expect(isValidBunnyLibraryId("1")).toBe(true);
    expect(isValidBunnyLibraryId("")).toBe(false);
    expect(isValidBunnyLibraryId("abc123")).toBe(false);
    expect(isValidBunnyLibraryId("123/456")).toBe(false);

    expect(isValidBunnyVideoId("8c7e1a2b-4f9d-4c11-9a22-1234567890ab")).toBe(true);
    expect(isValidBunnyVideoId("video-12345678")).toBe(true);
    expect(isValidBunnyVideoId("short")).toBe(false);
    expect(isValidBunnyVideoId("../etc/passwd")).toBe(false);
    expect(isValidBunnyVideoId("bad id with spaces")).toBe(false);
  });

  it("parses official Bunny embed/play URLs and rejects untrusted origins", () => {
    expect(
      parseBunnyEmbedUrl("https://player.mediadelivery.net/embed/312456/8c7e1a2b-4f9d-4c11-9a22-1234567890ab"),
    ).toEqual({
      libraryId: "312456",
      videoId: "8c7e1a2b-4f9d-4c11-9a22-1234567890ab",
    });

    expect(
      parseBunnyEmbedUrl("https://iframe.mediadelivery.net/play/998877/8c7e1a2b-4f9d-4c11-9a22-1234567890ab?autoplay=true"),
    ).toEqual({
      libraryId: "998877",
      videoId: "8c7e1a2b-4f9d-4c11-9a22-1234567890ab",
    });

    expect(parseBunnyEmbedUrl("http://player.mediadelivery.net/embed/312456/8c7e1a2b-4f9d-4c11-9a22-1234567890ab")).toBeNull();
    expect(parseBunnyEmbedUrl("https://evil.example.com/embed/312456/8c7e1a2b-4f9d-4c11-9a22-1234567890ab")).toBeNull();
    expect(parseBunnyEmbedUrl("https://cdn.example.com/movie.m3u8")).toBeNull();

    // Client parser mirrors server parser
    expect(
      parseBunnyEmbedUrlClient("https://player.mediadelivery.net/embed/312456/8c7e1a2b-4f9d-4c11-9a22-1234567890ab"),
    ).toEqual({
      libraryId: "312456",
      videoId: "8c7e1a2b-4f9d-4c11-9a22-1234567890ab",
    });
  });

  it("resolves Bunny source with per-title library override or env default fallback", () => {
    const vid = "8c7e1a2b-4f9d-4c11-9a22-1234567890ab";

    // Per-title library ID stored in canonical video_url beats default env library ID
    expect(
      resolveBunnySourceFromMediaRow(
        {
          bunny_video_id: vid,
          video_url: buildCanonicalBunnyEmbedUrl("555111", vid),
        },
        "999000",
      ),
    ).toEqual({ libraryId: "555111", videoId: vid });

    // Falls back to server default BUNNY_STREAM_LIBRARY_ID when video_url is blank
    expect(
      resolveBunnySourceFromMediaRow({ bunny_video_id: vid, video_url: null }, "999000"),
    ).toEqual({ libraryId: "999000", videoId: vid });

    // Resolves from Bunny embed URL even if bunny_video_id column was not set separately
    expect(
      resolveBunnySourceFromMediaRow({
        bunny_video_id: null,
        video_url: `https://player.mediadelivery.net/embed/444222/${vid}`,
      }),
    ).toEqual({ libraryId: "444222", videoId: vid });

    // Non-Bunny rows return null
    expect(
      resolveBunnySourceFromMediaRow({ bunny_video_id: null, video_url: "https://example.com/movie.mp4" }, "999000"),
    ).toBeNull();
  });

  it("computes Bunny Stream official Embed View Token Authentication SHA-256 signature", () => {
    const key = "test-bunny-token-secret";
    const videoId = "8c7e1a2b-4f9d-4c11-9a22-1234567890ab";
    const expires = 1800000000;

    const expected = crypto
      .createHash("sha256")
      .update(`${key}${videoId}${expires}`)
      .digest("hex");

    expect(signBunnyEmbedToken(videoId, expires, key)).toBe(expected);

    const signedUrl = buildBunnyEmbedPlaybackUrl({
      libraryId: "312456",
      videoId,
      tokenAuthKey: key,
      expiresUnixSec: expires,
      resumeSeconds: 142,
    });
    const parsed = new URL(signedUrl);
    expect(parsed.origin).toBe("https://player.mediadelivery.net");
    expect(parsed.pathname).toBe(`/embed/312456/${videoId}`);
    expect(parsed.searchParams.get("token")).toBe(expected);
    expect(parsed.searchParams.get("expires")).toBe(String(expires));
    expect(parsed.searchParams.get("autoplay")).toBe("true");
    expect(parsed.searchParams.get("responsive")).toBe("true");
    expect(parsed.searchParams.get("t")).toBe("142");
  });

  it("omits token params when token auth is disabled and omits tiny resume offsets", () => {
    const videoId = "8c7e1a2b-4f9d-4c11-9a22-1234567890ab";
    const unsignedUrl = buildBunnyEmbedPlaybackUrl({
      libraryId: "312456",
      videoId,
      resumeSeconds: 3,
    });
    const parsed = new URL(unsignedUrl);
    expect(parsed.searchParams.has("token")).toBe(false);
    expect(parsed.searchParams.has("expires")).toBe(false);
    expect(parsed.searchParams.has("t")).toBe(false);
  });

  it("builds unsigned and signed Bunny CDN HLS/MP4 URLs safely", () => {
    const videoId = "8c7e1a2b-4f9d-4c11-9a22-1234567890ab";
    expect(
      buildBunnySignedCdnUrl({
        cdnHostname: "https://vz-12345.b-cdn.net/",
        videoId,
        fileName: "playlist.m3u8",
      }),
    ).toBe(`https://vz-12345.b-cdn.net/${videoId}/playlist.m3u8`);

    const signed = buildBunnySignedCdnUrl({
      cdnHostname: "vz-12345.b-cdn.net",
      videoId,
      fileName: "play_720p.mp4",
      tokenAuthKey: "cdn-secret",
      expiresUnixSec: 1800000000,
    });
    expect(signed).toContain("https://vz-12345.b-cdn.net/bcdn_token=");
    expect(signed).toContain("expires=1800000000");
    expect(signed).toContain(`/${videoId}/play_720p.mp4`);

    expect(
      buildBunnySignedCdnUrl({
        cdnHostname: "vz-12345.b-cdn.net",
        videoId,
        fileName: "../secret.mp4",
      }),
    ).toBeNull();
  });

  it("hydrates and serializes shared DB media_sources rows for Admin Movies/Series", () => {
    const vid = "8c7e1a2b-4f9d-4c11-9a22-1234567890ab";
    const payload = buildMediaSourcePayload({
      provider: "bunny",
      bunny_library_id: "312456",
      bunny_video_id: vid,
      yocinema_movie_id: "yo-old-id",
      video_url: "",
      video_path: "",
      subtitle_url: "https://cdn.example.com/en.vtt",
    });

    expect(payload.bunny_video_id).toBe(vid);
    expect(payload.video_url).toBe(`https://player.mediadelivery.net/embed/312456/${vid}`);
    expect(payload.yocinema_movie_id).toBeNull();
    expect(payload.subtitle_url).toBe("https://cdn.example.com/en.vtt");

    const hydrated = hydrateVideoValueFromMediaSource(payload, "yo-old-id");
    expect(hydrated.provider).toBe("bunny");
    expect(hydrated.bunny_library_id).toBe("312456");
    expect(hydrated.bunny_video_id).toBe(vid);
    expect(hydrated.video_url).toBe("");

    // Empty media_sources defaults to Bunny Stream (not direct/YoCinema)
    const emptyHydrated = hydrateVideoValueFromMediaSource(null, null);
    expect(emptyHydrated.provider).toBe("bunny");

    // Bunny Pull Zone CDN URL resolves to Bunny Stream player when defaultLibraryId is set
    expect(
      resolveBunnySourceFromMediaRow(
        {
          bunny_video_id: null,
          video_url: `https://vz-99887.b-cdn.net/${vid}/playlist.m3u8`,
        },
        "312456",
      ),
    ).toEqual({ libraryId: "312456", videoId: vid });

    const hydratedCdn = hydrateVideoValueFromMediaSource(
      { video_url: `https://vz-99887.b-cdn.net/${vid}/playlist.m3u8` },
      "yo-old-id",
    );
    expect(hydratedCdn.provider).toBe("bunny");
    expect(hydratedCdn.bunny_video_id).toBe(vid);
  });
});
