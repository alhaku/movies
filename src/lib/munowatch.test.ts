import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boundMunowatchProxyRange,
  buildMunowatchVideoRef,
  clearMunowatchRecentErrors,
  clearMunowatchUnavailableCache,
  extractDirectMunowatchPlayUrl,
  extractMunowatchIdFromPlaceholder,
  fetchMunowatchMovie,
  getMunowatchRecentErrors,
  isMunowatchDeadItemResponse,
  isMunowatchMovieUnavailable,
  isMunowatchPlaceholderDescription,
  isMunowatchPlaceholderTitle,
  isMunowatchPlaceholderVj,
  isSafeMunowatchMediaUrl,
  normalizeVjName,
  parseMunowatchDurationMinutes,
  parseMunowatchQualities,
  parseMunowatchRefFromVideoUrl,
  parseMunowatchSizeBytes,
  resolveMunowatchPlayUrl,
  signMunowatchTicket,
  verifyMunowatchTicket,
} from "./munowatch.server";

describe("munowatch parsers & validators", () => {
  afterEach(() => {
    clearMunowatchUnavailableCache();
    clearMunowatchRecentErrors();
    vi.restoreAllMocks();
  });

  it("normalizes VJ names without double 'VJ' prefixes", () => {
    expect(normalizeVjName("vj junior")).toBe("Junior");
    expect(normalizeVjName("VJ Ice P")).toBe("Ice P");
    expect(normalizeVjName("V.J. hd")).toBe("HD");
    expect(normalizeVjName("VJ Little T")).toBe("Little T");
    expect(normalizeVjName("  emmy  ")).toBe("Emmy");
    expect(normalizeVjName("")).toBe("");
    expect(normalizeVjName(null)).toBe("");
  });

  it("parses both episode-style (47h 10m -> 47m) and movie-style (01h 24m -> 84m) durations", () => {
    expect(parseMunowatchDurationMinutes("47h 10m")).toBe(47);
    expect(parseMunowatchDurationMinutes("53h 40m")).toBe(54);
    expect(parseMunowatchDurationMinutes("01h 24m")).toBe(84);
    expect(parseMunowatchDurationMinutes("02h 05m")).toBe(125);
    expect(parseMunowatchDurationMinutes("95m")).toBe(95);
    expect(parseMunowatchDurationMinutes("42:15")).toBe(42);
    expect(parseMunowatchDurationMinutes(5400)).toBe(90);
    expect(parseMunowatchDurationMinutes("")).toBe(0);
  });

  it("parses file size strings and quality tiers", () => {
    expect(parseMunowatchSizeBytes("742.5 MB")).toBe(Math.round(742.5 * 1024 * 1024));
    expect(parseMunowatchSizeBytes("1.5 GB")).toBe(Math.round(1.5 * 1024 * 1024 * 1024));
    expect(parseMunowatchSizeBytes("")).toBeNull();

    expect(parseMunowatchQualities("4K UHD")).toEqual(["720p", "1080p", "4K"]);
    expect(parseMunowatchQualities("1080p FHD")).toEqual(["720p", "1080p"]);
    expect(parseMunowatchQualities("480p SD")).toEqual(["480p", "720p"]);
  });

  it("round-trips munowatch:// media references", () => {
    const movieRef = buildMunowatchVideoRef({ kind: "movie", id: "69022" });
    expect(movieRef).toBe("munowatch://movie/69022");
    expect(parseMunowatchRefFromVideoUrl(movieRef)).toEqual({ kind: "movie", id: "69022" });

    const seriesRef = buildMunowatchVideoRef({ kind: "series", code: "silo" });
    expect(seriesRef).toBe("munowatch://series/silo");
    expect(parseMunowatchRefFromVideoUrl(seriesRef)).toEqual({ kind: "series", code: "silo" });

    expect(parseMunowatchRefFromVideoUrl("https://cdn.example.com/file.mp4")).toBeNull();
  });

  it("blocks insecure, local, private, and credentialed URLs against SSRF", () => {
    expect(isSafeMunowatchMediaUrl("https://munotek-vault.b-cdn.net/video.mp4")).toBe(true);
    expect(isSafeMunowatchMediaUrl("http://munotek-vault.b-cdn.net/video.mp4")).toBe(false);
    expect(isSafeMunowatchMediaUrl("https://localhost/video.mp4")).toBe(false);
    expect(isSafeMunowatchMediaUrl("https://127.0.0.1/video.mp4")).toBe(false);
    expect(isSafeMunowatchMediaUrl("https://192.168.1.10/video.mp4")).toBe(false);
    expect(isSafeMunowatchMediaUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeMunowatchMediaUrl("https://10.0.0.1/internal.mp4")).toBe(false);
    expect(isSafeMunowatchMediaUrl("https://user:pass@cdn.example.com/video.mp4")).toBe(false);
  });

  it("bounds open-ended and oversized proxy Range headers to fast 2–4 MB chunks", () => {
    expect(boundMunowatchProxyRange(null)).toBe(`bytes=0-${2 * 1024 * 1024 - 1}`);
    expect(boundMunowatchProxyRange("bytes=0-")).toBe(`bytes=0-${2 * 1024 * 1024 - 1}`);
    expect(boundMunowatchProxyRange("bytes=1048576-")).toBe(
      `bytes=1048576-${1048576 + 4 * 1024 * 1024 - 1}`,
    );
    expect(boundMunowatchProxyRange("bytes=0-65535")).toBe("bytes=0-65535");
    expect(boundMunowatchProxyRange("bytes=0-50000000")).toBe(`bytes=0-${4 * 1024 * 1024 - 1}`);
    expect(boundMunowatchProxyRange("bytes=-65536")).toBe("bytes=-65536");
  });

  it("signs, verifies, and rejects tampered or expired playback tickets", () => {
    const now = Math.floor(Date.now() / 1000);
    const valid = signMunowatchTicket({
      kind: "movie",
      munowatchId: "69022",
      userId: "user-123",
      isFreePreview: false,
      exp: now + 300,
    });
    const verified = verifyMunowatchTicket(valid);
    expect(verified).not.toBeNull();
    expect(verified?.munowatchId).toBe("69022");
    expect(verified?.userId).toBe("user-123");

    const [payloadB64, sigB64] = valid.split(".");
    expect(verifyMunowatchTicket(`${payloadB64}.tampered_${sigB64}`)).toBeNull();

    const expired = signMunowatchTicket({
      kind: "channel",
      munowatchId: "1",
      userId: "user-123",
      isFreePreview: true,
      exp: now - 10,
    });
    expect(verifyMunowatchTicket(expired)).toBeNull();
  });

  it("detects dashboard placeholder titles, descriptions, VJs, IDs, and verified playable URLs", () => {
    expect(isMunowatchPlaceholderTitle("Media #1990")).toBe(true);
    expect(isMunowatchPlaceholderTitle("media #67581")).toBe(true);
    expect(isMunowatchPlaceholderTitle("Untitled")).toBe(true);
    expect(isMunowatchPlaceholderTitle("")).toBe(true);
    expect(isMunowatchPlaceholderTitle("Pele Birth of a Legend")).toBe(false);

    expect(
      isMunowatchPlaceholderDescription(
        "Available for instant high-speed streaming via MunoWatch proxy.",
      ),
    ).toBe(true);
    expect(isMunowatchPlaceholderDescription("")).toBe(true);
    expect(
      isMunowatchPlaceholderDescription(
        "Peles meteoric rise from the slums of Sao Paulo to leading Brazil.",
      ),
    ).toBe(false);

    expect(isMunowatchPlaceholderVj("VJ Luganda")).toBe(true);
    expect(isMunowatchPlaceholderVj("Luganda")).toBe(true);
    expect(isMunowatchPlaceholderVj("")).toBe(true);
    expect(isMunowatchPlaceholderVj("Vj Junior")).toBe(false);

    expect(
      extractMunowatchIdFromPlaceholder({
        munowatch_id: null,
        title: "Media #1990",
        slug: "media-1990-mw-1990",
      }),
    ).toBe("1990");
    expect(
      extractMunowatchIdFromPlaceholder({
        munowatch_id: "67581",
        title: "Nocturne",
        slug: "nocturne-mw-67581",
      }),
    ).toBe("67581");

    expect(
      extractDirectMunowatchPlayUrl({
        playingurl: "https://munotech3.b-cdn.net/6ac6e/e2a/06a3b~1.mp4",
        streamurl: "/stream/1990",
      }),
    ).toBe("https://munotech3.b-cdn.net/6ac6e/e2a/06a3b~1.mp4");
    expect(
      extractDirectMunowatchPlayUrl({
        playingurl: "",
        streamurl: "/stream/1990",
      }),
    ).toBeNull();
  });

  it("detects dead upstream HTTP 500 items, negative-caches them without retries, and avoids recentErrors spam", async () => {
    expect(isMunowatchDeadItemResponse(500, '{"error":"download failed: 500"}')).toBe(true);
    expect(isMunowatchDeadItemResponse(404, "not found")).toBe(true);
    expect(isMunowatchDeadItemResponse(500, "internal gateway error")).toBe(false);

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "download failed: 500" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
    );

    // First call hits upstream once (no retry loop on dead item) and caches 4760 as unavailable
    await expect(fetchMunowatchMovie("4760")).rejects.toThrow(/500/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isMunowatchMovieUnavailable("4760")).toBe(true);
    expect(getMunowatchRecentErrors()).toHaveLength(0);

    // Second call short-circuits immediately via negative cache with zero upstream calls
    await expect(fetchMunowatchMovie("4760")).rejects.toThrow(/unavailable/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // resolveMunowatchPlayUrl also short-circuits cleanly for cached dead IDs
    const playUrl = await resolveMunowatchPlayUrl("4760");
    expect(playUrl).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("short-circuits resolveMunowatchPlayUrl when /movie/:id/play returns dead-item 500 without falling back to /movie/:id", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "download failed: 500" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
    );

    const playUrl = await resolveMunowatchPlayUrl("4604");
    expect(playUrl).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isMunowatchMovieUnavailable("4604")).toBe(true);
    expect(getMunowatchRecentErrors()).toHaveLength(0);
  });
});
