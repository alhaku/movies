// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Movie } from "@/lib/catalog";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
  }: {
    children?: React.ReactNode;
    className?: string;
    to?: string;
  }) => (
    <a href={to ?? "#"} className={className}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/lib/stream-warm", () => ({
  warmMovieStream: vi.fn(),
}));

import { Hero } from "@/components/ms/Hero";

function makeMovie(id: string, title: string, slug: string): Movie {
  return {
    id,
    slug,
    title,
    description: `Description for ${title}`,
    release_year: 2026,
    duration_minutes: 112,
    age_rating: "PG-13",
    rating: 8.4,
    imdb_rating_count: 100,
    country: "Uganda",
    vj_name: "VJ Junior",
    cast_members: [],
    cast_details: [],
    crew: {},
    director: "",
    poster_url: `https://example.com/${slug}-poster.jpg`,
    backdrop_url: `https://example.com/${slug}-backdrop.jpg`,
    stills_url: "",
    trailer_url: "",
    qualities: ["720p", "1080p"],
    is_featured: true,
    view_count: 500,
    published: true,
    yocinema_id: null,
    yocinema_synced_at: null,
    created_at: "2026-11-01T00:00:00Z",
    genres: [{ id: "g1", name: "Action", slug: "action" }],
    categories: [],
  };
}

describe("Hero featured movies 10-second auto-rotation", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("automatically switches between featured movies every 10 seconds and loops", () => {
    vi.useFakeTimers();
    const movies = [
      makeMovie("m1", "Kampala Nights", "kampala-nights"),
      makeMovie("m2", "Nile Shadow", "nile-shadow"),
      makeMovie("m3", "Savannah Storm", "savannah-storm"),
    ];

    render(<Hero movie={movies[0]} movies={movies} />);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kampala Nights");

    // Still on slide 1 at 9.9s
    act(() => {
      vi.advanceTimersByTime(9_900);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kampala Nights");

    // Switches to slide 2 at 10s
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nile Shadow");

    // Switches to slide 3 at 20s
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Savannah Storm");

    // Loops back to slide 1 at 30s
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Kampala Nights");
  });

  it("pauses rotation on hover and supports manual navigation buttons", () => {
    vi.useFakeTimers();
    const movies = [
      makeMovie("m1", "First Feature", "first-feature"),
      makeMovie("m2", "Second Feature", "second-feature"),
    ];

    render(<Hero movie={movies[0]} movies={movies} />);
    const carousel = screen.getByLabelText("Featured movies");

    fireEvent.mouseEnter(carousel);
    act(() => {
      vi.advanceTimersByTime(25_000);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("First Feature");

    fireEvent.click(screen.getByRole("button", { name: "Next featured movie" }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Second Feature");

    fireEvent.mouseLeave(carousel);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("First Feature");
  });
});
