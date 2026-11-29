import { act } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, dehydrate, hydrate } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { routeTree } from "@/routeTree.gen";
import { Toaster } from "@/components/ui/sonner";
import type { Movie } from "@/lib/catalog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_MOVIE: Movie = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "test-movie",
  title: "Test Movie",
  description: "A test movie description",
  release_year: 2026,
  duration_minutes: 110,
  age_rating: "PG-13",
  rating: 8.4,
  imdb_rating_count: 100,
  director: "Test Director",
  country: "Uganda",
  vj_name: "VJ Junior",
  cast_members: ["Actor One"],
  cast_details: [],
  crew: {},
  poster_url: "https://image.tmdb.org/t/p/w780/test.jpg",
  backdrop_url: "https://image.tmdb.org/t/p/w1280/backdrop.jpg",
  stills_url: "",
  trailer_url: "",
  qualities: ["720p"],
  is_featured: true,
  view_count: 10,
  published: true,
  yocinema_id: "6a9d0f766eebce51aa14c796",
  yocinema_synced_at: null,
  created_at: "2026-11-20T00:00:00.000Z",
  genres: [{ id: "g1", name: "Action", slug: "action" }],
  categories: [{ id: "c1", name: "Trending", slug: "trending" }],
};

describe("SSR hydration parity", () => {
  it("hydrates Toaster without any attribute mismatch", async () => {
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args);
    });

    try {
      const ssrHtml = renderToString(<Toaster richColors position="top-center" />);
      const container = document.createElement("div");
      container.innerHTML = ssrHtml;
      document.body.appendChild(container);

      let root: ReturnType<typeof hydrateRoot> | undefined;
      await act(async () => {
        root = hydrateRoot(container, <Toaster richColors position="top-center" />);
      });
      await act(async () => {
        root?.unmount();
      });
      container.remove();

      expect(errors).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("hydrates the full homepage route tree on document without hydration mismatches", async () => {
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args);
    });

    try {
      const serverQc = new QueryClient({
        defaultOptions: { queries: { staleTime: 60_000, retry: false } },
      });
      serverQc.setQueryData(["homepage-catalog"], {
        featured: SAMPLE_MOVIE,
        trending: [SAMPLE_MOVIE],
        latest: [SAMPLE_MOVIE],
        most: [SAMPLE_MOVIE],
        action: [],
        comedy: [],
        romance: [],
        horror: [],
        african: [],
        recommended: [SAMPLE_MOVIE],
        categoryRows: [
          { id: "g1", name: "Action", slug: "action", count: 1, movies: [SAMPLE_MOVIE] },
        ],
        totalCount: 1,
      });

      const serverRouter = createRouter({
        routeTree,
        context: { queryClient: serverQc },
        history: createMemoryHistory({ initialEntries: ["/"] }),
      });
      await serverRouter.load();

      const dehydratedState = JSON.stringify(dehydrate(serverQc));

      const ssrHtml = renderToString(
        <QueryClientProvider client={serverQc}>
          <RouterProvider router={serverRouter} />
        </QueryClientProvider>,
      );

      // Parse full SSR HTML into document so <html>/<head>/<body> hydrate like production
      document.open();
      document.write(`<!DOCTYPE html>${ssrHtml}`);
      document.close();

      const clientQc = new QueryClient({
        defaultOptions: { queries: { staleTime: 60_000, retry: false } },
      });
      hydrate(clientQc, JSON.parse(dehydratedState));

      const clientRouter = createRouter({
        routeTree,
        context: { queryClient: clientQc },
        history: createMemoryHistory({ initialEntries: ["/"] }),
      });
      await clientRouter.load();

      let root: ReturnType<typeof hydrateRoot> | undefined;
      await act(async () => {
        root = hydrateRoot(
          document,
          <QueryClientProvider client={clientQc}>
            <RouterProvider router={clientRouter} />
          </QueryClientProvider>,
          {
            onRecoverableError(err) {
              errors.push(["onRecoverableError", err instanceof Error ? err.message : String(err)]);
            },
          },
        );
      });
      await act(async () => {
        root?.unmount();
      });

      // Ignore jsdom-specific empty href from vitest ?url mock
      const hydrationErrors = errors.filter((e) => {
        const s = e.map((x) => (x instanceof Error ? x.message : String(x))).join(" ");
        return /hydrat/i.test(s) && !s.includes('href=""');
      });
      expect(hydrationErrors).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("hydrates /auth without mismatch when sessionStorage has pending watch intent and referral code", async () => {
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args);
    });

    try {
      // Render on SSR first (no sessionStorage state)
      window.sessionStorage.clear();
      const serverQc = new QueryClient({
        defaultOptions: { queries: { staleTime: 60_000, retry: false } },
      });
      const serverRouter = createRouter({
        routeTree,
        context: { queryClient: serverQc },
        history: createMemoryHistory({ initialEntries: ["/auth?mode=register"] }),
      });
      await serverRouter.load();

      const ssrHtml = renderToString(
        <QueryClientProvider client={serverQc}>
          <RouterProvider router={serverRouter} />
        </QueryClientProvider>,
      );

      document.open();
      document.write(`<!DOCTYPE html>${ssrHtml}`);
      document.close();

      // Simulate client sessionStorage populated before hydration (e.g., guest pressed Watch Now earlier)
      window.sessionStorage.setItem(
        "ms:pending-auth-intent",
        JSON.stringify({
          redirect: "/watch/test-movie",
          movieId: "m-1",
          title: "Test Movie",
          savedAt: Date.now(),
        }),
      );
      window.sessionStorage.setItem("ms:pending-referral-code", "UGANDA26");

      const clientQc = new QueryClient({
        defaultOptions: { queries: { staleTime: 60_000, retry: false } },
      });
      const clientRouter = createRouter({
        routeTree,
        context: { queryClient: clientQc },
        history: createMemoryHistory({ initialEntries: ["/auth?mode=register"] }),
      });
      await clientRouter.load();

      let root: ReturnType<typeof hydrateRoot> | undefined;
      await act(async () => {
        root = hydrateRoot(
          document,
          <QueryClientProvider client={clientQc}>
            <RouterProvider router={clientRouter} />
          </QueryClientProvider>,
          {
            onRecoverableError(err) {
              errors.push(["onRecoverableError", err instanceof Error ? err.message : String(err)]);
            },
          },
        );
      });
      await act(async () => {
        root?.unmount();
      });

      const hydrationErrors = errors.filter((e) => {
        const s = e.map((x) => (x instanceof Error ? x.message : String(x))).join(" ");
        return /hydrat/i.test(s) && !s.includes('href=""');
      });
      expect(hydrationErrors).toEqual([]);
    } finally {
      window.sessionStorage.clear();
      spy.mockRestore();
    }
  });
});

