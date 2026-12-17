import { describe, expect, it, vi } from "vitest";
import {
  ServerSwrCache,
  buildWeakEtag,
  getCatalogCacheVersion,
  invalidateCatalogCache,
  matchesIfNoneMatch,
} from "@/lib/cache.server";
import { applyResponseCachePolicy } from "@/server";

describe("ServerSwrCache", () => {
  it("returns cached values within fresh TTL without calling loader again", async () => {
    const cache = new ServerSwrCache({ maxEntries: 10 });
    const loader = vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 2 });

    const first = await cache.getOrLoad("k1", loader, { ttlMs: 5_000 });
    const second = await cache.getOrLoad("k1", loader, { ttlMs: 5_000 });

    expect(first).toEqual({ count: 1 });
    expect(second).toEqual({ count: 1 });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.getStats().hits).toBe(1);
  });

  it("deduplicates concurrent in-flight misses for the same key", async () => {
    const cache = new ServerSwrCache({ maxEntries: 10 });
    let resolveLoader!: (val: string) => void;
    const loader = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveLoader = resolve;
        }),
    );

    const p1 = cache.getOrLoad("shared", loader, { ttlMs: 5_000 });
    const p2 = cache.getOrLoad("shared", loader, { ttlMs: 5_000 });
    const p3 = cache.getOrLoad("shared", loader, { ttlMs: 5_000 });

    resolveLoader("ok");
    const results = await Promise.all([p1, p2, p3]);

    expect(results).toEqual(["ok", "ok", "ok"]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.getStats().deduped).toBe(2);
  });

  it("serves stale value immediately while revalidating in background", async () => {
    const cache = new ServerSwrCache({ maxEntries: 10 });
    let call = 0;
    const loader = vi.fn(async () => `v${++call}`);

    const initial = await cache.getOrLoad("swr", loader, { ttlMs: 15, staleTtlMs: 500 });
    expect(initial).toBe("v1");

    await new Promise((r) => setTimeout(r, 25));

    // Stale hit returns immediately with v1 and triggers background refresh to v2
    const staleVal = await cache.getOrLoad("swr", loader, { ttlMs: 5_000, staleTtlMs: 5_000 });
    expect(staleVal).toBe("v1");

    await new Promise((r) => setTimeout(r, 20));
    const refreshed = await cache.getOrLoad("swr", loader, { ttlMs: 5_000, staleTtlMs: 5_000 });
    expect(refreshed).toBe("v2");
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("evicts oldest entries when maxEntries is exceeded and supports prefix invalidation", async () => {
    const cache = new ServerSwrCache({ maxEntries: 2 });
    await cache.getOrLoad("cat:1", async () => 1, { ttlMs: 5_000 });
    await cache.getOrLoad("cat:2", async () => 2, { ttlMs: 5_000 });
    await cache.getOrLoad("other:3", async () => 3, { ttlMs: 5_000 });

    expect(cache.getStats().entries).toBe(2);

    cache.invalidatePrefix("cat:");
    expect(cache.getStats().entries).toBe(1);
  });

  it("increments version epoch on clear() and invalidateCatalogCache()", async () => {
    const cache = new ServerSwrCache({ maxEntries: 10 });
    expect(cache.getVersion()).toBe(1);
    await cache.getOrLoad("a", async () => "x", { ttlMs: 5_000 });
    cache.clear();
    expect(cache.getVersion()).toBe(2);
    expect(cache.getStats().entries).toBe(0);

    const before = getCatalogCacheVersion();
    invalidateCatalogCache();
    expect(getCatalogCacheVersion()).toBe(before + 1);
  });

  it("uses Upstash REST command arrays with a validated envelope and ignores corrupt Redis values", async () => {
    const prevUrl = process.env["UPSTASH_REDIS_REST_URL"];
    const prevToken = process.env["UPSTASH_REDIS_REST_TOKEN"];
    process.env["UPSTASH_REDIS_REST_URL"] = "https://example.upstash.io";
    process.env["UPSTASH_REDIS_REST_TOKEN"] = "test-token";

    const redisStore = new Map<string, string>();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body ?? "[]")) as unknown[];
      if (cmd[0] === "GET") {
        const val = redisStore.get(String(cmd[1])) ?? null;
        return new Response(JSON.stringify({ result: val }), { status: 200 });
      }
      if (cmd[0] === "SET") {
        redisStore.set(String(cmd[1]), String(cmd[2]));
        return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 400 });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const cacheA = new ServerSwrCache({ maxEntries: 10, namespace: "test:redis", allowDistributed: true });
      const loaderA = vi.fn(async () => ({ featured: { id: "m1" }, trending: [{ id: "m1" }] }));
      const first = await cacheA.getOrLoad("home", loaderA, { ttlMs: 5_000, staleTtlMs: 10_000 });
      expect(first.trending).toHaveLength(1);

      // Flush microtasks so fire-and-forget Redis SET completes
      await new Promise((r) => setTimeout(r, 15));

      // Second cold instance should read the validated envelope cleanly from Redis
      const cacheB = new ServerSwrCache({ maxEntries: 10, namespace: "test:redis", allowDistributed: true });
      const loaderB = vi.fn(async () => ({ featured: null, trending: [] }));
      const fromRedis = await cacheB.getOrLoad("home", loaderB, { ttlMs: 5_000 });
      expect(fromRedis).toEqual(first);
      expect(loaderB).not.toHaveBeenCalled();
      expect(cacheB.getStats().redisHits).toBe(1);

      // Corrupt legacy Redis payload (bare array without __msCache envelope) must be ignored
      redisStore.set("test:redis:r2:v1:corrupt", JSON.stringify(['{"featured":null}', "EX", 360]));
      const cacheC = new ServerSwrCache({ maxEntries: 10, namespace: "test:redis", allowDistributed: true });
      const loaderC = vi.fn(async () => ({ featured: null, trending: [{ id: "fresh" }] }));
      const recovered = await cacheC.getOrLoad("corrupt", loaderC, { ttlMs: 5_000 });
      expect(recovered.trending).toEqual([{ id: "fresh" }]);
      expect(loaderC).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      if (prevUrl === undefined) delete process.env["UPSTASH_REDIS_REST_URL"];
      else process.env["UPSTASH_REDIS_REST_URL"] = prevUrl;
      if (prevToken === undefined) delete process.env["UPSTASH_REDIS_REST_TOKEN"];
      else process.env["UPSTASH_REDIS_REST_TOKEN"] = prevToken;
    }
  });

  it("preserves last successful snapshot when refresh fails and fallbackToStaleOnError is enabled", async () => {
    const cache = new ServerSwrCache({ maxEntries: 10 });
    const okSnapshot = { items: ["Movie A", "Movie B"] };
    const loader = vi
      .fn<() => Promise<{ items: string[] }>>()
      .mockResolvedValueOnce(okSnapshot)
      .mockRejectedValueOnce(new Error("upstream 503"));

    const first = await cache.getOrLoad("catalog:home", loader, {
      ttlMs: 10,
      staleTtlMs: 10,
      fallbackToStaleOnError: true,
    });
    expect(first).toEqual(okSnapshot);

    // Wait past both fresh and stale windows
    await new Promise((r) => setTimeout(r, 30));

    const fallback = await cache.getOrLoad("catalog:home", loader, {
      ttlMs: 10,
      staleTtlMs: 10,
      fallbackToStaleOnError: true,
    });
    expect(fallback).toEqual(okSnapshot);

    const stats = cache.getStats();
    expect(stats.staleFallbacks).toBe(1);
    expect(stats.failedLoads).toBe(1);
    expect(stats.hitRate).toBeGreaterThan(0);

    // Direct set() refreshes L1 immediately without causing a cold miss
    cache.set("catalog:home", { items: ["Movie C"] }, { ttlMs: 5_000 });
    const updated = await cache.getOrLoad("catalog:home", loader, { ttlMs: 5_000 });
    expect(updated).toEqual({ items: ["Movie C"] });
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe("ETag & If-None-Match helpers", () => {
  it("generates deterministic weak ETags that change with payload or cache version", () => {
    const a1 = buildWeakEtag('{"ok":true}', 1);
    const a2 = buildWeakEtag('{"ok":true}', 1);
    const b1 = buildWeakEtag('{"ok":false}', 1);
    const aV2 = buildWeakEtag('{"ok":true}', 2);

    expect(a1).toBe(a2);
    expect(a1).toMatch(/^W\/"v1-[A-Za-z0-9_-]+"$/);
    expect(a1).not.toBe(b1);
    expect(a1).not.toBe(aV2);
  });

  it("matches weak, strong, comma-separated, and wildcard If-None-Match headers", () => {
    const tag = 'W/"v3-abc123"';
    expect(matchesIfNoneMatch(tag, tag)).toBe(true);
    expect(matchesIfNoneMatch('"v3-abc123"', tag)).toBe(true);
    expect(matchesIfNoneMatch('W/"v1-old", W/"v3-abc123"', tag)).toBe(true);
    expect(matchesIfNoneMatch("*", tag)).toBe(true);
    expect(matchesIfNoneMatch('W/"v3-different"', tag)).toBe(false);
    expect(matchesIfNoneMatch(null, tag)).toBe(false);
  });
});

describe("applyResponseCachePolicy", () => {
  it("applies immutable browser/CDN caching and static CORS to hashed /assets/* files", () => {
    const req = new Request("https://moviestream.ug/assets/app-abc123.js");
    const res = new Response("console.log(1)", {
      status: 200,
      headers: { "content-type": "application/javascript" },
    });
    const out = applyResponseCachePolicy(req, res);
    expect(out.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(out.headers.get("cdn-cache-control")).toBe("public, max-age=31536000, immutable");
    expect(out.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("applies 7-day browser / 30-day CDN caching and CORS to static images/icons", () => {
    const req = new Request("https://moviestream.ug/favicon.svg");
    const res = new Response("<svg/>", {
      status: 200,
      headers: { "content-type": "image/svg+xml", "cache-control": "no-cache" },
    });
    const out = applyResponseCachePolicy(req, res);
    expect(out.headers.get("cache-control")).toBe("public, max-age=604800, stale-while-revalidate=86400");
    expect(out.headers.get("cdn-cache-control")).toBe("public, max-age=2592000, stale-while-revalidate=86400");
    expect(out.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("applies brief edge SWR caching to public SSR HTML pages without Set-Cookie", () => {
    const req = new Request("https://moviestream.ug/");
    const res = new Response("<html></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    const out = applyResponseCachePolicy(req, res);
    expect(out.headers.get("cache-control")).toContain("s-maxage=30");
    expect(out.headers.get("cdn-cache-control")).toContain("stale-while-revalidate=120");
  });

  it("enforces private no-store and CDN no-store on account, payment, auth, stream, and download routes", () => {
    const privatePaths = [
      "/account",
      "/admin/movies",
      "/checkout",
      "/_serverFn/getStream",
      "/api/mobile/account",
      "/api/mobile/payments",
      "/api/mobile/auth",
      "/api/mobile/stream",
      "/api/mobile/download",
      "/api/mobile/health",
      "/api/yocinema/play?ticket=abc",
      "/api/yocinema/download?ticket=abc",
      "/api/preview/beat",
      "/api/public/marzpay/webhook",
    ];

    for (const p of privatePaths) {
      const req = new Request(`https://moviestream.ug${p}`);
      const res = new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      const out = applyResponseCachePolicy(req, res);
      expect(out.headers.get("cache-control")).toContain("private");
      expect(out.headers.get("cache-control")).toContain("no-store");
      expect(out.headers.get("cdn-cache-control")).toBe("no-store");
      expect(out.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("never publicly caches requests carrying Authorization headers or responses setting cookies", () => {
    const authedReq = new Request("https://moviestream.ug/api/mobile/catalog?type=home", {
      headers: { Authorization: "Bearer secret-jwt" },
    });
    const res1 = new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "public, max-age=60" },
    });
    const out1 = applyResponseCachePolicy(authedReq, res1);
    expect(out1.headers.get("cache-control")).toContain("no-store");
    expect(out1.headers.get("cdn-cache-control")).toBe("no-store");

    const publicReq = new Request("https://moviestream.ug/");
    const resWithCookie = new Response("<html></html>", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "sb-access-token=xyz; Path=/; HttpOnly",
      },
    });
    const out2 = applyResponseCachePolicy(publicReq, resWithCookie);
    expect(out2.headers.get("cache-control")).toBeNull();
  });
});
