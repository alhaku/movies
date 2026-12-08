import { afterEach, describe, expect, it } from "vitest";
import {
  applyCdnImageFallback,
  buildImageCandidateUrls,
  isCdnEligiblePath,
  normalizeBunnyCdnOrigin,
  stripCdnOrigin,
  toCdnAssetUrl,
} from "./cdn";
import { transformServerAssetUrl } from "@/server";

const CDN = "https://movieroom.b-cdn.net";

afterEach(() => {
  if (typeof window !== "undefined") {
    delete window.__MOVIESTREAM_CDN__;
  }
});

describe("normalizeBunnyCdnOrigin", () => {
  it("accepts bare hostnames and full HTTPS URLs and normalizes them to an origin", () => {
    expect(normalizeBunnyCdnOrigin("movieroom.b-cdn.net")).toBe(CDN);
    expect(normalizeBunnyCdnOrigin("https://movieroom.b-cdn.net/")).toBe(CDN);
    expect(normalizeBunnyCdnOrigin("  \"https://cdn.moviestream.ug///\"  ")).toBe(
      "https://cdn.moviestream.ug",
    );
    expect(normalizeBunnyCdnOrigin("https://movieroom.b-cdn.net/some/path")).toBe(CDN);
  });

  it("rejects non-HTTPS schemes, credentials, and local/private/metadata hosts", () => {
    expect(normalizeBunnyCdnOrigin("")).toBeNull();
    expect(normalizeBunnyCdnOrigin(null)).toBeNull();
    expect(normalizeBunnyCdnOrigin("http://movieroom.b-cdn.net")).toBeNull();
    expect(normalizeBunnyCdnOrigin("javascript:alert(1)")).toBeNull();
    expect(normalizeBunnyCdnOrigin("data:text/html,hi")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://user:pass@movieroom.b-cdn.net")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://localhost")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://127.0.0.1")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://169.254.169.254")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://10.0.0.5")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://192.168.1.10")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://172.16.0.1")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://intranet.local")).toBeNull();
    expect(normalizeBunnyCdnOrigin("https://vz-5b447d66-222.b-cdn.net")).toBeNull();
  });
});

describe("isCdnEligiblePath and toCdnAssetUrl", () => {
  it("rewrites public static assets and poster image proxy URLs through Bunny CDN", () => {
    const eligible = [
      "/assets/main-abc123.js",
      "/assets/styles-xyz789.css",
      "/assets/font-manrope.woff2",
      "/images/backdrop-nightfall.jpg",
      "/favicon.svg",
      "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F123%2Fcover",
    ];

    for (const p of eligible) {
      expect(isCdnEligiblePath(p)).toBe(true);
      expect(toCdnAssetUrl(p, CDN)).toBe(`${CDN}${p}`);
      expect(stripCdnOrigin(`${CDN}${p}`, CDN)).toBe(p);
    }
  });

  it("never rewrites auth, payment, streaming, download, dev, traversal, or third-party YoCinema URLs", () => {
    const blocked = [
      "/api/yocinema/play?ticket=signed-ticket",
      "/api/yocinema/download?ticket=signed-ticket",
      "/api/download?ticket=signed-ticket",
      "/api/mobile/auth",
      "/api/mobile/payments",
      "/api/mobile/stream?movieId=1",
      "/api/mobile/account",
      "/api/preview/beat",
      "/_serverFn/getStream",
      "/@vite/client",
      "/src/styles.css",
      "/node_modules/.vite/deps/react.js",
      "/assets/../api/mobile/auth",
      "//evil.example/assets/app.js",
      "https://stream.yocinema.example/hls/movie-123/master.m3u8",
      "https://cdn.yocinema.example/video/123.mp4",
      "https://image.tmdb.org/t/p/w780/poster.jpg",
    ];

    for (const u of blocked) {
      expect(isCdnEligiblePath(u)).toBe(false);
      expect(toCdnAssetUrl(u, CDN)).toBe(u);
    }
  });
});

describe("buildImageCandidateUrls and applyCdnImageFallback", () => {
  it("pairs each CDN-eligible image URL with its direct Vercel origin fallback", () => {
    const poster = "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F42%2Fposter";
    const cover = "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F42%2Fcover";
    const external = "https://image.tmdb.org/t/p/w780/abc.jpg";

    expect(buildImageCandidateUrls([poster, cover, external], CDN)).toEqual([
      `${CDN}${poster}`,
      poster,
      `${CDN}${cover}`,
      cover,
      external,
    ]);

    // When CDN is unset, only original deduplicated URLs are returned
    expect(buildImageCandidateUrls([poster, poster, cover], null)).toEqual([poster, cover]);
  });

  it("falls back from Bunny CDN to direct Vercel origin and then secondary candidates without looping", () => {
    window.__MOVIESTREAM_CDN__ = { origin: CDN };
    const img = document.createElement("img");
    const primary = "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F7%2Fposter";
    const secondary = "/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F7%2Fcover";
    img.setAttribute("src", `${CDN}${primary}`);

    // Step 1: CDN primary fails -> direct Vercel origin primary
    expect(applyCdnImageFallback(img, [secondary])).toBe(true);
    expect(img.getAttribute("src")).toBe(primary);

    // Step 2: Origin primary fails -> CDN secondary
    expect(applyCdnImageFallback(img, [secondary])).toBe(true);
    expect(img.getAttribute("src")).toBe(`${CDN}${secondary}`);

    // Step 3: CDN secondary fails -> origin secondary
    expect(applyCdnImageFallback(img, [secondary])).toBe(true);
    expect(img.getAttribute("src")).toBe(secondary);

    // Step 4: Exhausted -> returns false and does not loop
    expect(applyCdnImageFallback(img, [secondary])).toBe(false);
  });
});

describe("transformServerAssetUrl", () => {
  it("rewrites built scripts/stylesheets to Bunny CDN with anonymous CORS and skips non-CDN paths", () => {
    expect(transformServerAssetUrl("/assets/entry-abc.js", "script", CDN)).toEqual({
      href: `${CDN}/assets/entry-abc.js`,
      crossOrigin: "anonymous",
    });

    expect(transformServerAssetUrl("/assets/styles-abc.css", "stylesheet", CDN)).toEqual({
      href: `${CDN}/assets/styles-abc.css`,
      crossOrigin: "anonymous",
    });

    expect(transformServerAssetUrl("/assets/font.woff2", "css-url", CDN)).toEqual({
      href: `${CDN}/assets/font.woff2`,
    });

    // Dev or non-CDN paths stay on origin
    expect(transformServerAssetUrl("/@vite/client", "script", CDN)).toEqual({
      href: "/@vite/client",
    });
    expect(transformServerAssetUrl("/src/styles.css", "stylesheet", CDN)).toEqual({
      href: "/src/styles.css",
    });
    expect(transformServerAssetUrl("/assets/entry-abc.js", "script", null)).toEqual({
      href: "/assets/entry-abc.js",
    });
  });
});
