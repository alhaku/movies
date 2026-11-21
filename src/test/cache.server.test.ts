import { describe, expect, it, vi } from "vitest";
import { ServerSwrCache } from "@/lib/cache.server";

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
});
