import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import { AppDownloadPageContent } from "@/routes/app";
import { MovieBrowser } from "@/components/ms/MovieBrowser";
import { GlobalSearchBar } from "@/components/ms/GlobalSearchBar";
import { applyResponseCachePolicy } from "@/server";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({
    to,
    children,
    activeOptions: _activeOptions,
    activeProps: _activeProps,
    search: _search,
    ...rest
  }: {
    to: string;
    children: ReactNode;
    activeOptions?: unknown;
    activeProps?: unknown;
    search?: unknown;
    [key: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  keepPreviousData: (prev: unknown) => prev,
  useInfiniteQuery: () => ({
    data: {
      pages: [
        {
          items: [],
          total: 0,
          page: 1,
          hasMore: false,
          counts: { all: 0, movies: 0, series: 0 },
          genres: [],
          categories: [],
          vjs: [],
          years: [],
        },
      ],
    },
    isLoading: false,
    isPlaceholderData: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
  }),
  useQuery: () => ({ data: undefined, isFetching: false }),
  queryOptions: <T,>(opts: T) => opts,
}));

describe("SSR hydration safety regressions", () => {
  it("renders AppDownloadPageContent without duplicate header, footer, or nested main landmarks", () => {
    const { container } = render(<AppDownloadPageContent release={null} />);
    expect(container.querySelectorAll("header")).toHaveLength(0);
    expect(container.querySelectorAll("footer")).toHaveLength(0);
    expect(container.querySelectorAll("main")).toHaveLength(0);
  });

  it("does not emit an SSR autofocus attribute on MovieBrowser when autoFocusQuery is enabled", () => {
    const html = renderToString(
      <MovieBrowser filters={{}} onChange={() => {}} autoFocusQuery />,
    );
    expect(html.toLowerCase()).not.toContain("autofocus");
  });

  it("hydrates GlobalSearchBar without errors when browser extensions inject attributes on form, input, or button", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<GlobalSearchBar />);
    document.body.appendChild(container);

    container.querySelector("form")?.setAttribute("data-np-intersection-state", "observed");
    container.querySelector("input")?.setAttribute("data-dashlane-rid", "ext-123");
    container.querySelector("button")?.setAttribute("fdprocessedid", "btn-xyz");

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, <GlobalSearchBar />);
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      errorSpy.mockRestore();
      container.remove();
    }
  });

  it("disables proxy caching on localhost SSR HTML to prevent stale HTML hydration mismatches", () => {
    const req = new Request("http://127.0.0.1:3000/");
    const res = new Response("<html></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    const out = applyResponseCachePolicy(req, res);
    expect(out.headers.get("cache-control")).toContain("no-store");
    expect(out.headers.get("cdn-cache-control")).toBe("no-store");
  });
});
