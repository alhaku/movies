// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import type { Movie } from "@/lib/catalog";

const mockNavigate = vi.fn().mockResolvedValue(undefined);
const mockWarmMovieStream = vi.fn();

const mockGetSession = vi.fn();
const mockGetUser = vi.fn();
const mockRefreshSession = vi.fn();
const mockSignOut = vi.fn();

const mockAuthState: {
  user: { id: string; email?: string | undefined } | null;
  session: Session | null;
  loading: boolean;
  status: "loading" | "authenticated" | "unauthenticated";
  error: string | null;
  refreshAuth: () => Promise<void>;
} = {
  user: null,
  session: null,
  loading: false,
  status: "unauthenticated",
  error: null,
  refreshAuth: vi.fn().mockResolvedValue(undefined),
};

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
  useNavigate: () => mockNavigate,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      getUser: (...args: unknown[]) => mockGetUser(...args),
      refreshSession: (...args: unknown[]) => mockRefreshSession(...args),
      signOut: (...args: unknown[]) => mockSignOut(...args),
    },
  },
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("@/lib/stream-warm", () => ({
  warmMovieStream: (...args: unknown[]) => mockWarmMovieStream(...args),
  markPlayClickStart: vi.fn(),
  preconnectKnownVideoCdn: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

import {
  _resetAuthGuardForTests,
  buildAuthRedirectSearch,
  clearPendingAuthIntent,
  getSafeAccessToken,
  isUnauthorizedAuthError,
  readPendingAuthIntent,
  sanitizeAuthRedirect,
  verifyAuthenticatedSession,
} from "@/lib/auth-guard";
import { Hero } from "@/components/ms/Hero";

function makeSession(overrides?: Partial<Session>): Session {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: "valid.jwt.token",
    refresh_token: "refresh-token-123",
    expires_in: 3600,
    expires_at: futureExp,
    token_type: "bearer",
    user: {
      id: "user-abc-123",
      aud: "authenticated",
      role: "authenticated",
      email: "viewer@moviestream.ug",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    },
    ...overrides,
  };
}

function makeMovie(overrides?: Partial<Movie>): Movie {
  return {
    id: "movie-123",
    slug: "kampala-nights",
    title: "Kampala Nights",
    description: "A thrilling evening across the seven hills.",
    release_year: 2026,
    duration_minutes: 118,
    age_rating: "PG-13",
    rating: 8.7,
    imdb_rating_count: 420,
    country: "Uganda",
    vj_name: "VJ Junior",
    cast_members: [],
    cast_details: [],
    crew: {},
    director: "",
    poster_url: "https://example.com/poster.jpg",
    backdrop_url: "https://example.com/backdrop.jpg",
    stills_url: "",
    trailer_url: "",
    qualities: ["720p", "1080p"],
    is_featured: true,
    view_count: 1200,
    published: true,
    yocinema_id: null,
    yocinema_synced_at: null,
    created_at: "2026-11-01T00:00:00Z",
    genres: [{ id: "g1", name: "Action", slug: "action" }],
    categories: [],
    ...overrides,
  };
}

describe("Centralized auth guard & redirect sanitization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetAuthGuardForTests();
    clearPendingAuthIntent();
  });

  afterEach(() => {
    cleanup();
    clearPendingAuthIntent();
    _resetAuthGuardForTests();
  });

  it("blocks external URLs, protocol-relative URLs, and auth-loop paths", () => {
    expect(sanitizeAuthRedirect("/watch/kampala-nights")).toBe("/watch/kampala-nights");
    expect(sanitizeAuthRedirect("/movie/kampala-nights?from=hero")).toBe(
      "/movie/kampala-nights?from=hero",
    );
    expect(sanitizeAuthRedirect("https://evil.example/watch/1")).toBeUndefined();
    expect(sanitizeAuthRedirect("//evil.example/watch/1")).toBeUndefined();
    expect(sanitizeAuthRedirect("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeAuthRedirect("/auth")).toBeUndefined();
    expect(sanitizeAuthRedirect("/auth?redirect=/watch/1")).toBeUndefined();
    expect(sanitizeAuthRedirect("/register")).toBeUndefined();
    expect(sanitizeAuthRedirect("/forgot-password")).toBeUndefined();
    expect(sanitizeAuthRedirect("/reset-password")).toBeUndefined();
    expect(sanitizeAuthRedirect("/watch/bad\nheader")).toBeUndefined();
  });

  it("resolves immediately for guests without calling getUser() or signOut()", async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });

    const result = await verifyAuthenticatedSession();

    expect(result).toEqual({ authenticated: false, reason: "unauthenticated" });
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("returns authenticated immediately for a valid unexpired session", async () => {
    const valid = makeSession();
    mockGetSession.mockResolvedValue({ data: { session: valid }, error: null });

    const result = await verifyAuthenticatedSession();

    expect(result).toEqual({
      authenticated: true,
      userId: "user-abc-123",
      session: valid,
    });
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("refreshes an expired session cleanly when refresh token is valid", async () => {
    const expired = makeSession({ expires_at: Math.floor(Date.now() / 1000) - 120 });
    const refreshed = makeSession({ access_token: "fresh.jwt.token" });
    mockGetSession.mockResolvedValue({ data: { session: expired }, error: null });
    mockRefreshSession.mockResolvedValue({ data: { session: refreshed, user: refreshed.user }, error: null });

    const result = await verifyAuthenticatedSession();

    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      authenticated: true,
      userId: "user-abc-123",
      session: refreshed,
    });
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("clears only local storage when an expired session cannot be refreshed", async () => {
    const expired = makeSession({ expires_at: Math.floor(Date.now() / 1000) - 120 });
    mockGetSession.mockResolvedValue({ data: { session: expired }, error: null });
    mockRefreshSession.mockResolvedValue({ data: { session: null, user: null }, error: null });
    mockSignOut.mockResolvedValue({ error: null });

    const result = await verifyAuthenticatedSession();

    expect(result).toEqual({ authenticated: false, reason: "expired" });
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("returns null access token safely if getSession fails so public catalog never stalls", async () => {
    mockGetSession.mockRejectedValue(new Error("storage unavailable"));
    const token = await getSafeAccessToken(500);
    expect(token).toBeNull();
  });

  it("detects unauthorized stream/API errors accurately", () => {
    expect(isUnauthorizedAuthError(new Error("Unauthorized"))).toBe(true);
    expect(isUnauthorizedAuthError(new Error("401 Session expired"))).toBe(true);
    expect(isUnauthorizedAuthError(new Error("Network timeout"))).toBe(false);
  });

  it("builds safe auth redirect search payloads", () => {
    expect(
      buildAuthRedirectSearch({
        redirect: "/watch/kampala-nights",
        movieId: "movie-123",
        title: "Kampala Nights",
      }),
    ).toEqual({
      redirect: "/watch/kampala-nights",
      movie: "movie-123",
      title: "Kampala Nights",
    });
  });
});

describe("Scenario A (Guest) & Scenario B (Authenticated) Watch Now flow on Hero", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetAuthGuardForTests();
    clearPendingAuthIntent();
    mockAuthState.user = null;
    mockAuthState.session = null;
    mockAuthState.loading = false;
    mockAuthState.status = "unauthenticated";
  });

  afterEach(() => {
    cleanup();
    clearPendingAuthIntent();
    _resetAuthGuardForTests();
  });

  it("Scenario A (Guest): redirects to /auth preserving movie ID & destination without freezing or warming stream", async () => {
    const movie = makeMovie();
    render(<Hero movie={movie} movies={[movie]} />);

    const watchBtn = screen.getByRole("button", { name: /watch now/i });

    // Hovering/focusing as a guest must NOT trigger stream pre-warming
    fireEvent.pointerEnter(watchBtn);
    fireEvent.focus(watchBtn);
    expect(mockWarmMovieStream).not.toHaveBeenCalled();

    // Pressing Watch Now must cleanly redirect to /auth preserving movie ID, destination, and title
    fireEvent.click(watchBtn);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/auth",
        search: {
          redirect: "/watch/kampala-nights",
          movie: "movie-123",
          title: "Kampala Nights",
        },
      });
    });

    // Pending intent is also stored as a fallback for post-login redirect
    const saved = readPendingAuthIntent();
    expect(saved).toMatchObject({
      redirect: "/watch/kampala-nights",
      movieId: "movie-123",
      title: "Kampala Nights",
    });

    // Button is never left permanently disabled after click
    expect((watchBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("Scenario A (Guest during auth bootstrap): shows checking indicator then redirects cleanly to /auth", async () => {
    mockAuthState.status = "loading";
    mockAuthState.loading = true;

    let resolveSession!: (v: { data: { session: null }; error: null }) => void;
    mockGetSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );

    const movie = makeMovie();
    render(<Hero movie={movie} movies={[movie]} />);

    const watchBtn = screen.getByRole("button", { name: /watch now/i });
    fireEvent.click(watchBtn);

    // Inline loading indicator appears while auth check is in-flight
    await waitFor(() => {
      expect(watchBtn.getAttribute("aria-busy")).toBe("true");
    });

    resolveSession({ data: { session: null }, error: null });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/auth",
        search: {
          redirect: "/watch/kampala-nights",
          movie: "movie-123",
          title: "Kampala Nights",
        },
      });
    });

    // Button recovers cleanly
    await waitFor(() => {
      expect(watchBtn.getAttribute("aria-busy")).toBe("false");
      expect((watchBtn as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it("Scenario B (Authenticated): warms stream on hover and opens movie playback directly on Watch Now", async () => {
    const valid = makeSession();
    mockAuthState.user = { id: valid.user.id, email: valid.user.email };
    mockAuthState.session = valid;
    mockAuthState.loading = false;
    mockAuthState.status = "authenticated";

    const movie = makeMovie();
    render(<Hero movie={movie} movies={[movie]} />);

    const watchBtn = screen.getByRole("button", { name: /watch now/i });
    fireEvent.focus(watchBtn);
    expect(mockWarmMovieStream).toHaveBeenCalledWith("movie-123");

    fireEvent.click(watchBtn);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/watch/$slug",
        params: { slug: "kampala-nights" },
      });
    });
    expect((watchBtn as HTMLButtonElement).disabled).toBe(false);
  });
});
