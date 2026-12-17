import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOUDFLARE_IMAGE_PRESETS,
  CloudflareImageUrlCache,
  clearCloudflareImageUrlCache,
  getCloudflareImageCacheStats,
  getCloudflareImageCacheVariantKey,
  getCloudflareImagesBinding,
  hydrateCloudflareImagesBinding,
  isCloudflareImageOptimizationActive,
  isSafeCloudflareImageSource,
  optimizeImageStreamWithBinding,
  resolveCachedCloudflareImageUrl,
  setCloudflareImagesBindingForTests,
  type CloudflareImagesBinding,
} from "./cloudflare-images.server";

function makeRequest(url = "https://moviestream.ug/api/mobile/catalog"): Request {
  return new Request(url, {
    headers: {
      host: new URL(url).host,
      "x-forwarded-proto": new URL(url).protocol.replace(":", ""),
    },
  });
}

describe("Cloudflare Image Resizing caching wrapper & server helper", () => {
  beforeEach(() => {
    clearCloudflareImageUrlCache();
    setCloudflareImagesBindingForTests(null);
  });

  afterEach(() => {
    clearCloudflareImageUrlCache();
    setCloudflareImagesBindingForTests(null);
  });

  it("wraps poster, banner, thumbnail, and avatar URLs via /cdn-cgi/image when enabled on a public HTTPS origin", () => {
    const req = makeRequest("https://moviestream.ug/api/mobile/catalog");
    const env = { CLOUDFLARE_IMAGE_RESIZING: "true" };

    const poster = resolveCachedCloudflareImageUrl(
      "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F1%2Fcover",
      req,
      "poster",
      { env },
    );
    expect(poster).toBe(
      `https://moviestream.ug/cdn-cgi/image/width=${CLOUDFLARE_IMAGE_PRESETS.poster.width},quality=${CLOUDFLARE_IMAGE_PRESETS.poster.quality},format=auto,fit=cover,metadata=none,onerror=redirect/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F1%2Fcover`,
    );

    const axisPoster = resolveCachedCloudflareImageUrl(
      "/api/yocinema-axis/poster?url=https%3A%2F%2Fcdn.example.com%2Fimg.jpg",
      req,
      "poster",
      { env },
    );
    expect(axisPoster).toContain("https://moviestream.ug/cdn-cgi/image/width=360");
    expect(axisPoster).toContain("/api/yocinema-axis/poster?url=");

    const banner = resolveCachedCloudflareImageUrl(
      "https://image.tmdb.org/t/p/original/hero.jpg",
      req,
      "banner",
      { env },
    );
    expect(banner).toBe(
      `https://moviestream.ug/cdn-cgi/image/width=${CLOUDFLARE_IMAGE_PRESETS.banner.width},quality=${CLOUDFLARE_IMAGE_PRESETS.banner.quality},format=auto,fit=cover,metadata=none,onerror=redirect/https://image.tmdb.org/t/p/original/hero.jpg`,
    );

    const avatar = resolveCachedCloudflareImageUrl("/images/avatar.png", req, "avatar", { env });
    expect(avatar).toBe(
      `https://moviestream.ug/cdn-cgi/image/width=${CLOUDFLARE_IMAGE_PRESETS.avatar.width},quality=${CLOUDFLARE_IMAGE_PRESETS.avatar.quality},format=auto,fit=cover,metadata=none,onerror=redirect/images/avatar.png`,
    );
  });

  it("memoizes transformed URLs in the bounded LRU+TTL cache and records hit/miss metrics", () => {
    const req = makeRequest("https://moviestream.ug/api/mobile/catalog");
    const env = { CLOUDFLARE_IMAGE_RESIZING: "true" };
    const src = "https://image.tmdb.org/t/p/w780/poster-cache.jpg";

    const first = resolveCachedCloudflareImageUrl(src, req, "poster", { env });
    const second = resolveCachedCloudflareImageUrl(src, req, "poster", { env });
    const third = resolveCachedCloudflareImageUrl(src, req, "poster", { env });

    expect(first).toBe(second);
    expect(second).toBe(third);

    const stats = getCloudflareImageCacheStats();
    expect(stats.misses).toBe(1);
    expect(stats.hits).toBe(2);
    expect(stats.size).toBe(1);
    expect(stats.hitRate).toBeCloseTo(2 / 3, 3);
  });

  it("enforces bounded eviction and TTL expiry in CloudflareImageUrlCache", () => {
    const cache = new CloudflareImageUrlCache({ maxEntries: 64, ttlMs: 5_000 });
    for (let i = 0; i < 70; i += 1) {
      cache.set(`key-${i}`, `val-${i}`);
    }
    expect(cache.getStats().size).toBe(64);
    expect(cache.get("key-0")).toBeNull();
    expect(cache.get("key-69")).toBe("val-69");
  });

  it("falls back safely when disabled or running on localhost/emulator origins", () => {
    const prodReq = makeRequest("https://moviestream.ug/api/mobile/catalog");
    const disabledUrl = resolveCachedCloudflareImageUrl(
      "/images/poster.jpg",
      prodReq,
      "poster",
      { env: { CLOUDFLARE_IMAGE_RESIZING: "false" } },
    );
    expect(disabledUrl).toBe("https://moviestream.ug/images/poster.jpg");
    expect(getCloudflareImageCacheVariantKey(prodReq, { CLOUDFLARE_IMAGE_RESIZING: "false" })).toBe(
      "cf0",
    );

    const localReq = makeRequest("http://127.0.0.1:3000/api/mobile/catalog");
    const localUrl = resolveCachedCloudflareImageUrl(
      "/images/poster.jpg",
      localReq,
      "poster",
      { env: { CLOUDFLARE_IMAGE_RESIZING: "true" } },
    );
    expect(localUrl).toBe("http://127.0.0.1:3000/images/poster.jpg");
    expect(isCloudflareImageOptimizationActive(localReq, { env: { CLOUDFLARE_IMAGE_RESIZING: "true" } })).toBe(
      false,
    );
  });

  it("supports an explicit CLOUDFLARE_IMAGE_RESIZING_ORIGIN override", () => {
    const req = makeRequest("https://api.moviestream.ug/api/mobile/catalog");
    const env = {
      CLOUDFLARE_IMAGE_RESIZING: "true",
      CLOUDFLARE_IMAGE_RESIZING_ORIGIN: "https://media.moviestream.ug/",
    };
    const url = resolveCachedCloudflareImageUrl(
      "https://image.tmdb.org/t/p/w780/film.jpg",
      req,
      "poster",
      { env },
    );
    expect(url.startsWith("https://media.moviestream.ug/cdn-cgi/image/")).toBe(true);
    expect(getCloudflareImageCacheVariantKey(req, env)).toBe("cf1:https://media.moviestream.ug");
  });

  it("blocks unsafe schemes, private hosts, credentials, SVGs, private/stream APIs, and double-wrapping", () => {
    const req = makeRequest("https://moviestream.ug/api/mobile/catalog");
    const env = { CLOUDFLARE_IMAGE_RESIZING: "true" };

    expect(resolveCachedCloudflareImageUrl("javascript:alert(1)", req, "poster", { env })).toBe("");
    expect(resolveCachedCloudflareImageUrl("data:image/png;base64,AAA", req, "poster", { env })).toBe("");
    expect(resolveCachedCloudflareImageUrl("blob:https://moviestream.ug/123", req, "poster", { env })).toBe("");

    const blockedSources = [
      "http://image.tmdb.org/t/p/w780/insecure.jpg",
      "https://user:pass@image.tmdb.org/t/p/w780/secret.jpg",
      "https://127.0.0.1/internal.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/poster.jpg",
      "https://intranet.local/poster.jpg",
      "https://moviestream.ug/images/logo.svg",
      "/images/logo.svg",
      "/api/mobile/stream?movieId=1",
      "/api/yocinema/play?ticket=abc",
      "/api/download?ticket=abc",
      "https://moviestream.ug/api/mobile/auth",
      "/images/../api/mobile/auth",
    ];
    for (const src of blockedSources) {
      expect(isSafeCloudflareImageSource(src)).toBe(false);
      const out = resolveCachedCloudflareImageUrl(src, req, "poster", { env });
      expect(out).not.toContain("/cdn-cgi/image/");
    }

    const alreadyWrapped =
      "https://moviestream.ug/cdn-cgi/image/width=360,format=auto/images/existing.jpg";
    expect(resolveCachedCloudflareImageUrl(alreadyWrapped, req, "poster", { env })).toBe(
      alreadyWrapped,
    );
  });

  it("hydrates and invokes the Cloudflare Workers IMAGES binding when available", async () => {
    const outputSpy = vi.fn().mockResolvedValue({
      response: () =>
        new Response("webp-bytes", {
          status: 200,
          headers: { "content-type": "image/webp" },
        }),
      image: () => new ReadableStream<Uint8Array>(),
      contentType: () => "image/webp",
    });
    const transformSpy = vi.fn().mockReturnValue({ output: outputSpy });
    const mockBinding: CloudflareImagesBinding = {
      input: vi.fn().mockReturnValue({ transform: transformSpy }),
    };

    expect(getCloudflareImagesBinding()).toBeNull();
    hydrateCloudflareImagesBinding({ IMAGES: mockBinding });
    expect(getCloudflareImagesBinding()).toBe(mockBinding);

    // Worker IMAGES binding also enables URL optimization automatically on public origins
    const req = makeRequest("https://moviestream.ug/api/mobile/catalog");
    expect(isCloudflareImageOptimizationActive(req, { env: {} })).toBe(true);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });
    const res = await optimizeImageStreamWithBinding(stream, "poster", {
      acceptHeader: "image/avif,image/webp,*/*",
    });

    expect(res).not.toBeNull();
    expect(res?.status).toBe(200);
    expect(res?.headers.get("X-Image-Optimized")).toBe("cloudflare-images");
    expect(transformSpy).toHaveBeenCalledWith({
      width: CLOUDFLARE_IMAGE_PRESETS.poster.width,
      fit: "cover",
    });
    expect(outputSpy).toHaveBeenCalledWith({
      format: "image/avif",
      quality: CLOUDFLARE_IMAGE_PRESETS.poster.quality,
    });
  });
});
