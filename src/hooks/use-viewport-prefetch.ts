import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { movieQuery, seriesQuery } from "@/lib/catalog";

type MediaKind = "movie" | "series";

export type UseViewportPrefetchOptions = {
  /** Whether the element is above-the-fold and should load immediately without waiting for IntersectionObserver. */
  priority?: boolean | undefined;
  /** Media kind & slug used to prefetch full metadata into TanStack Query when entering the viewport. */
  kind?: MediaKind | undefined;
  slug?: string | undefined;
  /** Optional cover art URL to warm in the browser image cache upon entering the viewport. */
  coverUrl?: string | null | undefined;
  /** IntersectionObserver rootMargin (default preloads slightly before entering viewport). */
  rootMargin?: string | undefined;
  /** IntersectionObserver visibility threshold (default 0.01). */
  threshold?: number | undefined;
  /** Disable metadata prefetching while still gating cover art loading on viewport visibility. */
  prefetchMetadata?: boolean | undefined;
};

type ObserverEntryCallback = (isIntersecting: boolean) => void;

type SharedObserverBucket = {
  observer: IntersectionObserver;
  listeners: Map<Element, ObserverEntryCallback>;
};

const observerPool = new Map<string, SharedObserverBucket>();

function getSharedObserver(rootMargin: string, threshold: number): SharedObserverBucket | null {
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
    return null;
  }
  const key = `${rootMargin}|${threshold}`;
  const existing = observerPool.get(key);
  if (existing) return existing;

  const listeners = new Map<Element, ObserverEntryCallback>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const cb = listeners.get(entry.target);
        if (cb) cb(entry.isIntersecting);
      }
    },
    { rootMargin, threshold },
  );

  const bucket: SharedObserverBucket = { observer, listeners };
  observerPool.set(key, bucket);
  return bucket;
}

function observeElement(
  el: Element,
  rootMargin: string,
  threshold: number,
  cb: ObserverEntryCallback,
): () => void {
  const bucket = getSharedObserver(rootMargin, threshold);
  if (!bucket) {
    cb(true);
    return () => {};
  }
  bucket.listeners.set(el, cb);
  bucket.observer.observe(el);
  return () => {
    bucket.listeners.delete(el);
    bucket.observer.unobserve(el);
    if (bucket.listeners.size === 0) {
      bucket.observer.disconnect();
      observerPool.delete(`${rootMargin}|${threshold}`);
    }
  };
}

// Bounded, concurrency-limited idle prefetch queue so fast scrolling never bursts RPCs
const MAX_CONCURRENT_METADATA_PREFETCH = 3;
const MAX_TRACKED_KEYS = 400;
const prefetchedMetaKeys = new Set<string>();
const warmedCoverUrls = new Set<string>();

type QueueJob = {
  key: string;
  cancelled: boolean;
  run: () => Promise<void>;
};

let activeMetadataJobs = 0;
const metadataQueue: QueueJob[] = [];

function shouldSkipBackgroundPrefetch(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === "slow-2g" || conn.effectiveType === "2g";
}

function pumpMetadataQueue(): void {
  while (activeMetadataJobs < MAX_CONCURRENT_METADATA_PREFETCH && metadataQueue.length > 0) {
    const job = metadataQueue.shift();
    if (!job || job.cancelled) continue;
    if (prefetchedMetaKeys.has(job.key)) continue;

    if (prefetchedMetaKeys.size >= MAX_TRACKED_KEYS) {
      const oldest = prefetchedMetaKeys.values().next().value;
      if (oldest) prefetchedMetaKeys.delete(oldest);
    }
    prefetchedMetaKeys.add(job.key);

    activeMetadataJobs++;
    void job
      .run()
      .catch(() => {
        prefetchedMetaKeys.delete(job.key);
      })
      .finally(() => {
        activeMetadataJobs--;
        pumpMetadataQueue();
      });
  }
}

function scheduleIdle(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === "function") {
    const id = win.requestIdleCallback(fn, { timeout: 600 });
    return () => win.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 120);
  return () => window.clearTimeout(id);
}

function warmCoverArt(url: string | null | undefined): void {
  if (!url || typeof window === "undefined") return;
  if (warmedCoverUrls.has(url)) return;
  if (warmedCoverUrls.size >= MAX_TRACKED_KEYS) {
    const oldest = warmedCoverUrls.values().next().value;
    if (oldest) warmedCoverUrls.delete(oldest);
  }
  warmedCoverUrls.add(url);
  const img = new window.Image();
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.src = url;
}

/**
 * Clears in-memory viewport prefetch deduplication caches (intended for tests).
 */
export function resetViewportPrefetchState(): void {
  prefetchedMetaKeys.clear();
  warmedCoverUrls.clear();
  metadataQueue.length = 0;
  activeMetadataJobs = 0;
}

/**
 * Observes a card element via a pooled IntersectionObserver to defer cover art loading
 * and metadata prefetching until the element approaches or enters the viewport.
 */
export function useViewportPrefetch<T extends HTMLElement = HTMLAnchorElement>({
  priority = false,
  kind,
  slug,
  coverUrl,
  rootMargin = "250px 220px",
  threshold = 0.01,
  prefetchMetadata = true,
}: UseViewportPrefetchOptions = {}) {
  const queryClient = useQueryClient();
  const [element, setElement] = useState<T | null>(null);
  // SSR & initial client render must agree: priority cards start visible, offscreen cards wait for IO
  const [isInView, setIsInView] = useState<boolean>(priority);
  const currentlyVisibleRef = useRef<boolean>(priority);

  const ref = useCallback((node: T | null) => {
    setElement(node);
  }, []);

  // Ensure priority changes (e.g. reused card promoted to top row) unlock visibility immediately
  useEffect(() => {
    if (priority) {
      currentlyVisibleRef.current = true;
      setIsInView(true);
    }
  }, [priority]);

  // Observe viewport intersection using a shared IntersectionObserver
  useEffect(() => {
    if (priority) return;
    if (!element) return;

    if (typeof IntersectionObserver === "undefined") {
      currentlyVisibleRef.current = true;
      setIsInView(true);
      return;
    }

    let revealed = false;
    let disconnect: (() => void) | null = null;
    disconnect = observeElement(element, rootMargin, threshold, (intersecting) => {
      currentlyVisibleRef.current = intersecting;
      if (intersecting && !revealed) {
        revealed = true;
        setIsInView(true);
        // Once revealed, disconnect from the observer to avoid ongoing scroll callbacks
        disconnect?.();
      }
    });

    return () => {
      currentlyVisibleRef.current = false;
      disconnect?.();
    };
  }, [element, priority, rootMargin, threshold]);

  // When the card enters the viewport, warm cover art and schedule idle metadata prefetch
  useEffect(() => {
    if (!isInView) return;

    if (coverUrl) {
      warmCoverArt(coverUrl);
    }

    if (!prefetchMetadata || !kind || !slug || shouldSkipBackgroundPrefetch()) {
      return;
    }

    const cacheKey = `${kind}:${slug}`;
    if (prefetchedMetaKeys.has(cacheKey)) return;

    const queryKey = kind === "movie" ? ["movie", slug] : ["series", slug];
    const existingState = queryClient.getQueryState(queryKey);
    const staleWindowMs = 1000 * 60 * 5;
    if (existingState?.data && Date.now() - existingState.dataUpdatedAt < staleWindowMs) {
      prefetchedMetaKeys.add(cacheKey);
      return;
    }

    let job: QueueJob | null = null;
    const cancelIdle = scheduleIdle(() => {
      if (!currentlyVisibleRef.current && !priority) return;
      if (prefetchedMetaKeys.has(cacheKey)) return;

      job = {
        key: cacheKey,
        cancelled: false,
        run: async () => {
          if (kind === "movie") {
            await queryClient.prefetchQuery(movieQuery(slug));
          } else {
            await queryClient.prefetchQuery(seriesQuery(slug));
          }
        },
      };
      metadataQueue.push(job);
      pumpMetadataQueue();
    });

    return () => {
      cancelIdle();
      if (job) job.cancelled = true;
    };
  }, [isInView, coverUrl, prefetchMetadata, kind, slug, priority, queryClient]);

  return { ref, isInView };
}
