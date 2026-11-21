// Server-side in-memory LRU + Stale-While-Revalidate (SWR) cache with in-flight deduplication.
// Never store private per-user secrets, auth tokens, payment statuses, or expiring signed stream URLs here.

export type CacheStats = {
  hits: number;
  staleHits: number;
  misses: number;
  deduped: number;
  entries: number;
};

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
  bytes: number;
};

export type SwrOptions = {
  /** Fresh TTL in milliseconds (returned immediately without revalidation). */
  ttlMs: number;
  /** Additional stale-while-revalidate window in milliseconds. Defaults to 4x ttlMs. */
  staleTtlMs?: number;
  /** Optional approximate byte size (used when maxBytes is configured). */
  estimateBytes?: (value: unknown) => number;
};

export class ServerSwrCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private totalBytes = 0;
  private stats = { hits: 0, staleHits: 0, misses: 0, deduped: 0 };

  constructor(opts: { maxEntries?: number; maxBytes?: number } = {}) {
    this.maxEntries = opts.maxEntries ?? 250;
    this.maxBytes = opts.maxBytes ?? 64 * 1024 * 1024;
  }

  getStats(): CacheStats {
    return { ...this.stats, entries: this.store.size };
  }

  private evictIfNeeded(incomingBytes: number) {
    while (
      this.store.size > 0 &&
      (this.store.size >= this.maxEntries || this.totalBytes + incomingBytes > this.maxBytes)
    ) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const old = this.store.get(oldestKey);
      if (old) this.totalBytes = Math.max(0, this.totalBytes - old.bytes);
      this.store.delete(oldestKey);
    }
  }

  private setEntry<T>(key: string, value: T, opts: SwrOptions) {
    const now = Date.now();
    const bytes = opts.estimateBytes ? opts.estimateBytes(value) : 1024;
    if (bytes > this.maxBytes) return;

    const existing = this.store.get(key);
    if (existing) {
      this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
      this.store.delete(key);
    }

    this.evictIfNeeded(bytes);

    const staleWindow = opts.staleTtlMs ?? opts.ttlMs * 4;
    this.store.set(key, {
      value,
      freshUntil: now + opts.ttlMs,
      staleUntil: now + opts.ttlMs + staleWindow,
      bytes,
    });
    this.totalBytes += bytes;
  }

  private touch(key: string, entry: CacheEntry<unknown>) {
    // Move to most-recently-used position in Map insertion order
    this.store.delete(key);
    this.store.set(key, entry);
  }

  async getOrLoad<T>(key: string, loader: () => Promise<T>, opts: SwrOptions): Promise<T> {
    const now = Date.now();
    const existing = this.store.get(key) as CacheEntry<T> | undefined;

    if (existing && now < existing.freshUntil) {
      this.stats.hits++;
      this.touch(key, existing);
      return existing.value;
    }

    if (existing && now < existing.staleUntil) {
      this.stats.staleHits++;
      this.touch(key, existing);
      // Revalidate asynchronously in the background without blocking this request
      if (!this.inFlight.has(key)) {
        const bg = loader()
          .then((fresh) => {
            this.setEntry(key, fresh, opts);
            return fresh;
          })
          .catch(() => existing.value)
          .finally(() => {
            this.inFlight.delete(key);
          });
        this.inFlight.set(key, bg);
      }
      return existing.value;
    }

    const pending = this.inFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      this.stats.deduped++;
      return pending;
    }

    this.stats.misses++;
    const promise = loader()
      .then((value) => {
        this.setEntry(key, value, opts);
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  invalidate(key: string) {
    const old = this.store.get(key);
    if (old) {
      this.totalBytes = Math.max(0, this.totalBytes - old.bytes);
      this.store.delete(key);
    }
  }

  invalidatePrefix(prefix: string) {
    for (const [k, entry] of this.store.entries()) {
      if (k.startsWith(prefix)) {
        this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
        this.store.delete(k);
      }
    }
  }

  clear() {
    this.store.clear();
    this.totalBytes = 0;
  }
}

/** Shared server-side SWR cache for public catalogue data (movies, series, genres, categories, plans, facets). */
export const catalogCache = new ServerSwrCache({
  maxEntries: 300,
  maxBytes: 32 * 1024 * 1024,
});

/** Bounded LRU cache for hot proxied poster/backdrop images (max 200 images, 32 MB total). */
export const imageProxyCache = new ServerSwrCache({
  maxEntries: 200,
  maxBytes: 32 * 1024 * 1024,
});

/** Invalidates all public catalogue entries after admin mutations or YoCinema catalog syncs. */
export function invalidateCatalogCache() {
  catalogCache.clear();
}
