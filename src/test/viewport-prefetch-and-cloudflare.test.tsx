import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetViewportPrefetchState,
  useViewportPrefetch,
} from "@/hooks/use-viewport-prefetch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ObserverCallback = (entries: IntersectionObserverEntry[]) => void;

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  callback: ObserverCallback;
  observed = new Set<Element>();

  constructor(callback: ObserverCallback) {
    this.callback = callback;
    MockIntersectionObserver.instances.push(this);
  }

  observe(el: Element) {
    this.observed.add(el);
  }

  unobserve(el: Element) {
    this.observed.delete(el);
  }

  disconnect() {
    this.observed.clear();
  }

  trigger(el: Element, isIntersecting: boolean) {
    this.callback([{ target: el, isIntersecting } as IntersectionObserverEntry]);
  }
}

function Harness({
  priority = false,
  slug = "test-movie",
  coverUrl = "https://cdn.example.com/posters/test.webp",
}: {
  priority?: boolean;
  slug?: string;
  coverUrl?: string;
}) {
  const { ref, isInView } = useViewportPrefetch<HTMLDivElement>({
    priority,
    kind: "movie",
    slug,
    coverUrl,
  });
  return (
    <div ref={ref} data-testid="card" data-in-view={String(isInView)}>
      {isInView ? <img src={coverUrl} alt="cover" /> : null}
    </div>
  );
}

describe("useViewportPrefetch", () => {
  const originalIO = globalThis.IntersectionObserver;
  const originalImage = globalThis.Image;
  let container: HTMLDivElement;
  let root: Root | null = null;
  let loadedImages: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    resetViewportPrefetchState();
    MockIntersectionObserver.instances = [];
    loadedImages = [];

    (globalThis as unknown as { IntersectionObserver: typeof MockIntersectionObserver }).IntersectionObserver =
      MockIntersectionObserver;

    class MockImage {
      decoding = "";
      referrerPolicy = "";
      set src(val: string) {
        loadedImages.push(val);
      }
    }
    (globalThis as unknown as { Image: typeof MockImage }).Image = MockImage;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    container.remove();
    globalThis.IntersectionObserver = originalIO;
    globalThis.Image = originalImage;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("defers cover art loading and metadata prefetching until the element intersects the viewport", async () => {
    const qc = new QueryClient();
    const prefetchSpy = vi.spyOn(qc, "prefetchQuery").mockResolvedValue(undefined);

    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <Harness slug="deferred-action-film" coverUrl="https://cdn.example.com/p1.webp" />
        </QueryClientProvider>,
      );
    });

    const card = container.querySelector('[data-testid="card"]')!;
    expect(card.getAttribute("data-in-view")).toBe("false");
    expect(container.querySelector("img")).toBeNull();
    expect(loadedImages).toEqual([]);
    expect(prefetchSpy).not.toHaveBeenCalled();
    expect(MockIntersectionObserver.instances.length).toBe(1);

    // Simulate scrolling into the viewport
    await act(async () => {
      MockIntersectionObserver.instances[0]!.trigger(card, true);
    });

    expect(card.getAttribute("data-in-view")).toBe("true");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.example.com/p1.webp",
    );
    expect(loadedImages).toContain("https://cdn.example.com/p1.webp");

    // Advance past idle timer to confirm metadata prefetch executes
    await act(async () => {
      vi.advanceTimersByTime(700);
    });

    expect(prefetchSpy).toHaveBeenCalledTimes(1);
    expect(prefetchSpy.mock.calls[0]?.[0]?.queryKey).toEqual(["movie", "deferred-action-film"]);
  });

  it("renders above-the-fold priority cards immediately without waiting for IntersectionObserver", async () => {
    const qc = new QueryClient();
    const prefetchSpy = vi.spyOn(qc, "prefetchQuery").mockResolvedValue(undefined);

    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <Harness priority slug="hero-row-movie" coverUrl="https://cdn.example.com/hero.webp" />
        </QueryClientProvider>,
      );
    });

    const card = container.querySelector('[data-testid="card"]')!;
    expect(card.getAttribute("data-in-view")).toBe("true");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.example.com/hero.webp",
    );
    expect(MockIntersectionObserver.instances.length).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(prefetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("cloudflare.json cache configuration", () => {
  const raw = readFileSync(resolve(process.cwd(), "cloudflare.json"), "utf-8");
  const config = JSON.parse(raw) as {
    phase: string;
    kind: string;
    rules: Array<{
      id: string;
      enabled: boolean;
      action: string;
      expression: string;
      action_parameters: {
        cache: boolean;
        edge_ttl?: { mode: string; default?: number };
      };
    }>;
  };

  it("uses the Cloudflare http_request_cache_settings phase with Priority 1 bypassing auth, payment, admin, and private routes", () => {
    expect(config.phase).toBe("http_request_cache_settings");
    expect(config.kind).toBe("zone");
    expect(config.rules.length).toBeGreaterThanOrEqual(3);

    const bypassRule = config.rules[0]!;
    expect(bypassRule.enabled).toBe(true);
    expect(bypassRule.action).toBe("set_cache_settings");
    expect(bypassRule.action_parameters.cache).toBe(false);

    // Must explicitly bypass auth, payment, admin, serverFn, and private APIs
    for (const requiredBypass of [
      '"/auth"',
      '"/admin"',
      '"/checkout"',
      '"/_serverFn"',
      '"/api/mobile/auth"',
      '"/api/mobile/payments"',
      '"/api/mobile/account"',
      '"/api/public/marzpay/"',
      '"/api/cron/"',
      '"authorization"',
      '"sb-"',
    ]) {
      expect(bypassRule.expression).toContain(requiredBypass);
    }
  });

  it("enables CDN edge caching for immutable build assets and static media/cover art", () => {
    const cacheRules = config.rules.filter((r) => r.action_parameters.cache === true);
    expect(cacheRules.length).toBeGreaterThanOrEqual(2);

    const allCacheExpressions = cacheRules.map((r) => r.expression).join("\n");
    expect(allCacheExpressions).toContain('"/assets/"');
    expect(allCacheExpressions).toContain('"/images/"');
    expect(allCacheExpressions).toContain('"/api/yocinema/image"');
    expect(allCacheExpressions).toContain('"webp"');
    expect(allCacheExpressions).toContain('"woff2"');
  });
});
