import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnifiedPosterCard } from "@/components/ms/PosterCardFrame";
import { MovieCard } from "@/components/ms/MovieCard";
import { SeriesCard } from "@/components/ms/SeriesCard";
import { MovieRow } from "@/components/ms/MovieRow";
import type { Movie, SeriesCardItem } from "@/lib/catalog";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children?: ReactNode;
    [key: string]: unknown;
  }) => {
    const href =
      params && typeof to === "string"
        ? Object.entries(params).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to)
        : to;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_MOVIE: Movie = {
  id: "movie-1",
  slug: "action-hero",
  title: "Action Hero",
  description: "High-octane thriller.",
  poster_url: "https://cdn.example.com/posters/action-hero.webp",
  backdrop_url: "https://cdn.example.com/backdrops/action-hero.webp",
  release_year: 2025,
  rating: 8.4,
  duration_minutes: 118,
  age_rating: "PG-13",
  country: "USA",
  vj_name: "Junior",
  director: "Jane Doe",
  cast_members: [],
  cast_details: [],
  crew: {},
  genres: [{ id: "g1", name: "Action", slug: "action" }],
  categories: [],
  qualities: ["720p"],
  view_count: 100,
  imdb_rating_count: 0,
  featured: false,
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2025-01-01T00:00:00Z",
  yocinema_id: null,
  stills_url: null,
  trailer_url: null,
};

const SAMPLE_SERIES: SeriesCardItem = {
  id: "series-1",
  slug: "mystery-island",
  title: "Mystery Island",
  description: "A gripping mystery series.",
  poster_url: "https://cdn.example.com/posters/mystery-island.webp",
  backdrop_url: "https://cdn.example.com/backdrops/mystery-island.webp",
  release_year: 2025,
  rating: 8.7,
  age_rating: "TV-14",
  country: "UK",
  vj_name: "Jingo",
  genre: "Drama",
  genres: [{ id: "g2", name: "Drama", slug: "drama" }],
  cast_members: [],
  episode_count: 10,
  created_at: "2025-01-01T00:00:00Z",
  yocinema_id: null,
};

describe("Poster click & touch accessibility across desktop and mobile", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let qc: QueryClient;

  beforeEach(() => {
    qc = new QueryClient();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("opens UnifiedPosterCard on desktop click and mobile touch press sequence without draggable media", async () => {
    const onClick = vi.fn();

    await act(async () => {
      root!.render(
        <UnifiedPosterCard
          title="Interstellar"
          posterUrl="https://cdn.example.com/interstellar.webp"
          rating={8.7}
          year={2014}
          priority
          onClick={onClick}
        />,
      );
    });

    const button = container.querySelector<HTMLButtonElement>("button.ms-poster-card");
    expect(button).not.toBeNull();
    expect(button!.getAttribute("draggable")).toBe("false");

    const img = button!.querySelector<HTMLImageElement>("img.ms-poster-media");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("draggable")).toBe("false");
    expect(img!.className).toContain("pointer-events-none");

    // Simulate desktop mouse hover + click
    await act(async () => {
      button!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(onClick).toHaveBeenCalledTimes(1);

    // Simulate mobile touch press + release + tap click
    await act(async () => {
      const down = new Event("pointerdown", { bubbles: true });
      Object.defineProperty(down, "pointerType", { value: "touch" });
      button!.dispatchEvent(down);
    });
    expect(button!.dataset.touchPressed).toBe("true");

    await act(async () => {
      const up = new Event("pointerup", { bubbles: true });
      Object.defineProperty(up, "pointerType", { value: "touch" });
      button!.dispatchEvent(up);
      button!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(button!.dataset.touchPressed).toBeUndefined();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("renders MovieCard and SeriesCard as non-draggable interactive links with non-blocking media", async () => {
    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <MovieCard movie={SAMPLE_MOVIE} priority />
          <SeriesCard series={SAMPLE_SERIES} priority />
        </QueryClientProvider>,
      );
    });

    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>("a.ms-poster-card"));
    expect(links).toHaveLength(2);

    const [movieLink, seriesLink] = links;
    expect(movieLink!.getAttribute("href")).toBe("/movie/action-hero");
    expect(movieLink!.getAttribute("draggable")).toBe("false");
    expect(seriesLink!.getAttribute("href")).toBe("/series/mystery-island");
    expect(seriesLink!.getAttribute("draggable")).toBe("false");

    const imgs = Array.from(container.querySelectorAll<HTMLImageElement>("img.ms-poster-media"));
    expect(imgs).toHaveLength(2);
    for (const img of imgs) {
      expect(img.getAttribute("draggable")).toBe("false");
      expect(img.className).toContain("pointer-events-none");
    }

    const clickedHrefs: string[] = [];
    for (const link of links) {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        clickedHrefs.push(link.getAttribute("href") ?? "");
      });
    }

    await act(async () => {
      movieLink!.click();
      seriesLink!.click();
    });

    expect(clickedHrefs).toEqual(["/movie/action-hero", "/series/mystery-island"]);
  });

  it("keeps hidden MovieRow carousel arrows pointer-events-none so edge posters stay clickable", async () => {
    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <MovieRow title="Trending Now" movies={[SAMPLE_MOVIE]} priority />
        </QueryClientProvider>,
      );
    });

    const scrollBtns = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Scroll Trending Now"]'),
    );
    expect(scrollBtns).toHaveLength(2);
    for (const btn of scrollBtns) {
      expect(btn.className).toContain("pointer-events-none");
      expect(btn.className).toContain("group-hover/row:pointer-events-auto");
    }
  });

  it("prevents 3D hit-testing occlusion regressions in styles.css (no preserve-3d or Z-axis translation)", () => {
    const cssPath = resolve(process.cwd(), "src/styles.css");
    const css = readFileSync(cssPath, "utf8");

    const startIdx = css.indexOf(".ms-poster-stage");
    const endIdx = css.indexOf("/* Mobile & cross-browser true fullscreen video player rules */");
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);

    const posterSection = css.slice(startIdx, endIdx);
    expect(posterSection).not.toContain("preserve-3d");
    expect(posterSection).not.toContain("--p-cf-tz");
    expect(posterSection).not.toContain("--p-hover-tz");
    expect(posterSection).not.toContain("translateZ(");
    expect(posterSection).toContain("perspective(1100px)");
  });
});
