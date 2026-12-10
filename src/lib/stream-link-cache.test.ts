import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearStreamLinkCache,
  detectStreamFormat,
  detectStreamQuality,
  extractStreamUrlExpirationMs,
  getOrResolveCachedStreamLink,
  getStreamLinkCacheAdminMetrics,
  invalidateCachedStreamLink,
  isStreamUrlExpiredOrExpiring,
  isValidMunowatchContentId,
  redactStreamUrlForLogs,
  resetStreamLinkCacheForTests,
  seedCachedStreamLink,
  type UpstreamRetryableError,
} from "./stream-link-cache.server";
import { isSafeMunowatchMediaUrl } from "./munowatch.server";

describe("Backend Streaming Link Cache & Monitor", () => {
  beforeEach(() => {
    resetStreamLinkCacheForTests();
  });

  it("validates movie IDs strictly and rejects traversal or control characters", () => {
    expect(isValidMunowatchContentId("12345")).toBe(true);
    expect(isValidMunowatchContentId("mw_987-abc")).toBe(true);
    expect(isValidMunowatchContentId("")).toBe(false);
    expect(isValidMunowatchContentId("../secret")).toBe(false);
    expect(isValidMunowatchContentId("123/play")).toBe(false);
    expect(isValidMunowatchContentId("123?api_key=abc")).toBe(false);
    expect(isValidMunowatchContentId("a".repeat(65))).toBe(false);
  });

  it("extracts expiration timestamps from Bunny, AWS SigV4, generic exp, and Cache-Control headers", () => {
    const now = Date.UTC(2026, 11, 9, 10, 0, 0);
    const bunnyExpSec = Math.floor((now + 30 * 60_000) / 1000);
    const bunny = extractStreamUrlExpirationMs(
      `https://video.b-cdn.net/movie/1080p.mp4?token=secret123&expires=${bunnyExpSec}`,
      { nowMs: now },
    );
    expect(bunny.hasExplicitExpiry).toBe(true);
    expect(bunny.expiresAtMs).toBe(bunnyExpSec * 1000);

    const aws = extractStreamUrlExpirationMs(
      "https://media.example.com/v/film.mp4?X-Amz-Date=20261209T100000Z&X-Amz-Expires=1800&X-Amz-Signature=deadbeef",
      { nowMs: now },
    );
    expect(aws.hasExplicitExpiry).toBe(true);
    expect(aws.expiresAtMs).toBe(now + 1800 * 1000);

    const cc = extractStreamUrlExpirationMs("https://cdn.example.com/movie/play.m3u8", {
      nowMs: now,
      cacheControl: "public, max-age=900",
    });
    expect(cc.hasExplicitExpiry).toBe(true);
    expect(cc.expiresAtMs).toBe(now + 900 * 1000);

    const unsigned = extractStreamUrlExpirationMs("https://cdn.example.com/movie/play.mp4", {
      nowMs: now,
    });
    expect(unsigned.hasExplicitExpiry).toBe(false);
    expect(unsigned.expiresAtMs).toBe(now + 15 * 60_000);
  });

  it("detects video format, quality, and redacts sensitive tokens from log URLs", () => {
    expect(detectStreamFormat("https://cdn.example.com/vod/film_1080p.mp4?token=xyz")).toBe("mp4");
    expect(detectStreamFormat("https://cdn.example.com/vod/master.m3u8?exp=123")).toBe("hls");
    expect(detectStreamQuality("https://cdn.example.com/vod/film_720p.mp4")).toBe("720p");
    expect(detectStreamQuality("https://cdn.example.com/vod/film.mp4", "Full HD")).toBe("1080p");

    const redacted = redactStreamUrlForLogs(
      "https://cdn.example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaa/film.mp4?token=SUPER_SECRET_TOKEN&expires=1900000000",
    );
    expect(redacted).not.toContain("SUPER_SECRET_TOKEN");
    expect(redacted).not.toContain("aaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(redacted).toContain("?[redacted]");
  });

  it("serves warm cache hits immediately without repeating upstream API calls", async () => {
    let clock = Date.UTC(2026, 11, 9, 10, 0, 0);
    const expSec = Math.floor((clock + 20 * 60_000) / 1000);
    const fetcher = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 35));
      clock += 35;
      return {
        resolvedUrl: `https://video.b-cdn.net/movies/8891_1080p.mp4?token=tok1&expires=${expSec}`,
        quality: "1080p",
      };
    });

    const cold = await getOrResolveCachedStreamLink({
      movieId: "8891",
      now: () => clock,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher,
    });
    expect(cold.cacheStatus).toBe("miss");
    expect(cold.entry?.format).toBe("mp4");
    expect(cold.entry?.quality).toBe("1080p");
    expect(cold.entry?.status).toBe("valid");
    expect(fetcher).toHaveBeenCalledTimes(1);

    const warm = await getOrResolveCachedStreamLink({
      movieId: "8891",
      now: () => clock,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher,
    });
    expect(warm.cacheStatus).toBe("hit-l1");
    expect(warm.entry?.resolvedUrl).toBe(cold.entry?.resolvedUrl);
    expect(warm.apiFetchMs).toBeNull();
    expect(warm.resolutionMs).toBeLessThanOrEqual(5);
    expect(fetcher).toHaveBeenCalledTimes(1);

    const stats = getStreamLinkCacheAdminMetrics(clock);
    expect(stats.totalCachedLinks).toBe(1);
    expect(stats.cacheHits).toBe(1);
    expect(stats.cacheMisses).toBe(1);
    expect(stats.hitRatePct).toBe(50);
  });

  it("never reuses expired signed URLs and refreshes automatically on expiration", async () => {
    let clock = Date.UTC(2026, 11, 9, 10, 0, 0);
    let callCount = 0;

    const fetcher = vi.fn(async () => {
      callCount += 1;
      const expSec = Math.floor((clock + 10 * 60_000) / 1000);
      return {
        resolvedUrl: `https://video.b-cdn.net/movies/4401.mp4?token=v${callCount}&expires=${expSec}`,
      };
    });

    const first = await getOrResolveCachedStreamLink({
      movieId: "4401",
      now: () => clock,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher,
    });
    expect(first.entry?.resolvedUrl).toContain("token=v1");

    // Advance past the 60s safety margin before the 10-minute expiration
    clock += 9 * 60_000 + 10_000;

    const second = await getOrResolveCachedStreamLink({
      movieId: "4401",
      now: () => clock,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher,
    });
    expect(second.cacheStatus).toBe("miss");
    expect(second.entry?.resolvedUrl).toContain("token=v2");
    expect(fetcher).toHaveBeenCalledTimes(2);

    const stats = getStreamLinkCacheAdminMetrics(clock);
    expect(stats.expiredEvents).toBeGreaterThanOrEqual(1);
  });

  it("deduplicates concurrent requests for the same movie into a single upstream API call", async () => {
    const clock = Date.UTC(2026, 11, 9, 10, 0, 0);
    const expSec = Math.floor((clock + 20 * 60_000) / 1000);
    const fetcher = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 40));
      return {
        resolvedUrl: `https://video.b-cdn.net/movies/concurrent.m3u8?token=shared&expires=${expSec}`,
      };
    });

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        getOrResolveCachedStreamLink({
          movieId: "777",
          now: () => clock,
          validateUrl: isSafeMunowatchMediaUrl,
          fetcher,
        }),
      ),
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.entry?.format === "hls")).toBe(true);
    const dedupedCount = results.filter((r) => r.cacheStatus === "deduped").length;
    expect(dedupedCount).toBe(9);

    const stats = getStreamLinkCacheAdminMetrics(clock);
    expect(stats.dedupedHits).toBe(9);
    expect(stats.cacheMisses).toBe(1);
    expect(stats.hitRatePct).toBe(90);
  });

  it("retries transient 503 errors safely and fails fast on 404/401", async () => {
    let attempts503 = 0;
    const recovered = await getOrResolveCachedStreamLink({
      movieId: "5031",
      maxRetries: 2,
      retryBaseDelayMs: 5,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher: async () => {
        attempts503 += 1;
        if (attempts503 < 3) {
          const err = new Error("Upstream 503") as UpstreamRetryableError;
          err.status = 503;
          err.retryable = true;
          throw err;
        }
        return { resolvedUrl: "https://video.b-cdn.net/movies/recovered.mp4" };
      },
    });
    expect(attempts503).toBe(3);
    expect(recovered.entry?.resolvedUrl).toBe("https://video.b-cdn.net/movies/recovered.mp4");

    let attempts404 = 0;
    const failed404 = await getOrResolveCachedStreamLink({
      movieId: "4041",
      maxRetries: 2,
      retryBaseDelayMs: 5,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher: async () => {
        attempts404 += 1;
        const err = new Error("Not found") as UpstreamRetryableError;
        err.status = 404;
        err.retryable = false;
        throw err;
      },
    });
    expect(attempts404).toBe(1);
    expect(failed404.cacheStatus).toBe("failed");
    expect(failed404.entry).toBeNull();
  });

  it("supports forced refresh on playback failure and blocks unsafe/private URLs", async () => {
    let version = 0;
    const fetcher = vi.fn(async () => {
      version += 1;
      return { resolvedUrl: `https://video.b-cdn.net/movies/refresh_v${version}.mp4` };
    });

    const first = await getOrResolveCachedStreamLink({
      movieId: "9001",
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher,
    });
    expect(first.entry?.resolvedUrl).toContain("refresh_v1");

    const refreshed = await getOrResolveCachedStreamLink({
      movieId: "9001",
      forceRefresh: true,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher,
    });
    expect(refreshed.cacheStatus).toBe("refreshed");
    expect(refreshed.entry?.resolvedUrl).toContain("refresh_v2");

    const unsafe = await getOrResolveCachedStreamLink({
      movieId: "9002",
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher: async () => ({ resolvedUrl: "http://127.0.0.1:8080/internal.mp4" }),
    });
    expect(unsafe.cacheStatus).toBe("failed");
    expect(unsafe.entry).toBeNull();

    const masked = await seedCachedStreamLink({
      movieId: "9003",
      resolvedUrl: "https://video.b-cdn.net/movie.mp4?api_key=abc...xyz",
      validateUrl: isSafeMunowatchMediaUrl,
    });
    expect(masked).toBe(false);
  });

  it("never exposes signed streaming URLs, tokens, or credentials in admin metrics", async () => {
    const secretToken = "VERY_SECRET_SIGNED_PLAYBACK_TOKEN_987654321";
    await seedCachedStreamLink({
      movieId: "5512",
      resolvedUrl: `https://video.b-cdn.net/movies/secret_film_1080p.mp4?token=${secretToken}&expires=${Math.floor((Date.now() + 600_000) / 1000)}`,
      quality: "1080p",
      validateUrl: isSafeMunowatchMediaUrl,
    });

    const snapshot = getStreamLinkCacheAdminMetrics();
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain(secretToken);
    expect(serialized).not.toContain("b-cdn.net");
    expect(serialized).not.toContain("resolvedUrl");
    expect(snapshot.recentEntries[0]).toMatchObject({
      movieId: "5512",
      format: "mp4",
      quality: "1080p",
      status: "valid",
    });

    await invalidateCachedStreamLink("5512", { markExpired: true });
    expect(getStreamLinkCacheAdminMetrics().totalCachedLinks).toBe(0);

    await clearStreamLinkCache({ resetMetrics: true });
    expect(getStreamLinkCacheAdminMetrics().totalRequests).toBe(0);
  });

  it("detects expired and soon-to-expire signed URLs and respects 429 Retry-After vs quota exhaustion", async () => {
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    const expiredSec = Math.floor((now - 10_000) / 1000);
    const validSec = Math.floor((now + 600_000) / 1000);
    expect(
      isStreamUrlExpiredOrExpiring(`https://cdn.example.com/a.mp4?expires=${expiredSec}`, { nowMs: now }),
    ).toBe(true);
    expect(
      isStreamUrlExpiredOrExpiring(`https://cdn.example.com/a.mp4?expires=${validSec}`, { nowMs: now }),
    ).toBe(false);
    expect(
      isStreamUrlExpiredOrExpiring("https://cdn.example.com/unsigned.mp4", {
        nowMs: now,
        explicitExpiresAtMs: now - 1_000,
      }),
    ).toBe(true);

    // 429 with short Retry-After retries once and succeeds
    let rlAttempts = 0;
    const rlRecovered = await getOrResolveCachedStreamLink({
      movieId: "7701",
      maxRetries: 2,
      retryBaseDelayMs: 5,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher: async () => {
        rlAttempts += 1;
        if (rlAttempts === 1) {
          const err = new Error("Rate limited") as UpstreamRetryableError;
          err.status = 429;
          err.retryAfterMs = 100;
          throw err;
        }
        return { resolvedUrl: "https://video.b-cdn.net/movies/7701.mp4" };
      },
    });
    expect(rlAttempts).toBe(2);
    expect(rlRecovered.entry?.resolvedUrl).toBe("https://video.b-cdn.net/movies/7701.mp4");
    expect(rlRecovered.attempts).toBe(2);

    // 429 without short Retry-After (quota exhausted) does NOT retry and returns upstreamStatus + failureReason
    let quotaAttempts = 0;
    const quotaFail = await getOrResolveCachedStreamLink({
      movieId: "7702",
      maxRetries: 2,
      retryBaseDelayMs: 5,
      validateUrl: isSafeMunowatchMediaUrl,
      fetcher: async () => {
        quotaAttempts += 1;
        const err = new Error("Quota exhausted") as UpstreamRetryableError;
        err.status = 429;
        err.retryable = false;
        err.reason = "Upstream quota exhausted";
        throw err;
      },
    });
    expect(quotaAttempts).toBe(1);
    expect(quotaFail.entry).toBeNull();
    expect(quotaFail.upstreamStatus).toBe(429);
    expect(quotaFail.failureReason).toBe("Upstream quota exhausted");
  });
});
