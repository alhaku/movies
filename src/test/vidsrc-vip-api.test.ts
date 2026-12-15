import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  resolveMobileBearerUserMock,
  verifyMobileDeviceHeaderMock,
  authorizeVidSrcPlaybackMock,
  getVidSrcCatalogMock,
  checkRateLimitMock,
} = vi.hoisted(() => ({
  resolveMobileBearerUserMock: vi.fn(),
  verifyMobileDeviceHeaderMock: vi.fn(),
  authorizeVidSrcPlaybackMock: vi.fn(),
  getVidSrcCatalogMock: vi.fn(),
  checkRateLimitMock: vi.fn(),
}));

vi.mock("@/lib/mobile-auth.server", () => ({
  resolveMobileBearerUser: resolveMobileBearerUserMock,
  verifyMobileDeviceHeader: verifyMobileDeviceHeaderMock,
}));

vi.mock("@/lib/security-log.server", () => ({
  logSecurityEvent: vi.fn(),
}));

vi.mock("@/lib/rate-limit.server", () => ({
  checkRateLimit: checkRateLimitMock,
  getClientIpAddress: () => "127.0.0.1",
  buildRateLimitedResponse: () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }),
}));

vi.mock("@/lib/vidsrc.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/vidsrc.server")>();
  return {
    ...actual,
    authorizeVidSrcPlayback: authorizeVidSrcPlaybackMock,
    getVidSrcCatalog: getVidSrcCatalogMock,
  };
});

import { handleVidSrcCatalogRequest } from "@/routes/api/vidsrc/catalog";
import { handleVidSrcPlayRequest } from "@/routes/api/vidsrc/play";

describe("MovieStream VIP VidSrc API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyMobileDeviceHeaderMock.mockResolvedValue(null);
    checkRateLimitMock.mockResolvedValue({ allowed: true, remaining: 50, resetMs: 60_000 });
  });

  it("GET /api/vidsrc/catalog returns VidSrc movies only along with categories and genres", async () => {
    getVidSrcCatalogMock.mockResolvedValue({
      config: { enabled: true, movieEnabled: true, tvEnabled: true },
      page: 1,
      hasMorePages: true,
      liveFeedAvailable: true,
      category: "trending",
      genre: "action",
      catalogProvider: "tmdb-v3",
      items: [
        {
          id: "movie-1",
          itemKind: "movie",
          mediaType: "movie",
          title: "Dune: Part Two",
          tmdbId: "693134",
          imdbId: "tt15239678",
          year: 2024,
          rating: 8.3,
          genres: ["Sci-Fi", "Action"],
          overview: "Epic sequel",
          posterUrl: "https://image.tmdb.org/t/p/w500/dune.jpg",
          backdropUrl: "https://image.tmdb.org/t/p/w1280/dune_bg.jpg",
          quality: "HD",
        },
        {
          id: "tv-1",
          itemKind: "tv",
          mediaType: "tv",
          title: "Should Be Filtered Out",
          tmdbId: "999",
          genres: ["Drama"],
          overview: "TV show",
        },
      ],
    });

    const req = new Request("https://moviestream.uk/api/vidsrc/catalog?category=trending&genre=action&page=1");
    const res = await handleVidSrcCatalogRequest(req);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      items: Array<{ id: string; mediaType: string }>;
      categories: Array<{ id: string }>;
      genres: Array<{ slug: string }>;
    };
    expect(getVidSrcCatalogMock).toHaveBeenCalledWith({
      tab: "movie",
      category: "trending",
      genre: "action",
      query: "",
      page: 1,
    });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.id).toBe("movie-1");
    expect(body.items[0]?.mediaType).toBe("movie");
    expect(body.categories.length).toBeGreaterThanOrEqual(4);
    expect(body.genres.some((g) => g.slug === "action")).toBe(true);
  });

  it("POST /api/vidsrc/play rejects unauthenticated VIP playback with 401", async () => {
    resolveMobileBearerUserMock.mockResolvedValue(null);

    const req = new Request("https://moviestream.uk/api/vidsrc/play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "movie", tmdbId: "693134", requirePremium: true }),
    });
    const res = await handleVidSrcPlayRequest(req);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("POST /api/vidsrc/play passes requirePremium=true and returns 403 PREMIUM_REQUIRED for non-subscribers", async () => {
    resolveMobileBearerUserMock.mockResolvedValue({ userId: "user-free-1", email: "free@example.com" });
    authorizeVidSrcPlaybackMock.mockResolvedValue({
      success: false,
      provider: "vidsrc",
      code: "PREMIUM_REQUIRED",
      error: "An active MovieStream VIP premium subscription is required to stream movies.",
      status: 403,
      previewRemaining: 0,
    });

    const req = new Request("https://moviestream.uk/api/vidsrc/play", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-token",
      },
      body: JSON.stringify({ type: "movie", tmdbId: "693134", requirePremium: true }),
    });
    const res = await handleVidSrcPlayRequest(req);
    expect(res.status).toBe(403);
    expect(authorizeVidSrcPlaybackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-free-1",
        type: "movie",
        tmdbId: "693134",
        requirePremium: true,
      }),
    );
    const body = (await res.json()) as { code: string; success: boolean };
    expect(body.success).toBe(false);
    expect(body.code).toBe("PREMIUM_REQUIRED");
  });

  it("POST /api/vidsrc/play returns validated embedUrl for active VIP premium subscribers", async () => {
    resolveMobileBearerUserMock.mockResolvedValue({ userId: "user-vip-1", email: "vip@example.com" });
    authorizeVidSrcPlaybackMock.mockResolvedValue({
      success: true,
      provider: "vidsrc",
      type: "movie",
      id: "693134",
      idKind: "tmdb",
      tmdbId: "693134",
      embedUrl: "https://vidsrcme.ru/embed/movie/693134?autoplay=1",
      autoplay: true,
      previewRemaining: null,
      isPremium: true,
      cached: false,
    });

    const req = new Request("https://moviestream.uk/api/vidsrc/play", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-vip-token",
      },
      body: JSON.stringify({ type: "movie", tmdbId: "693134", autoplay: true, vipOnly: true }),
    });
    const res = await handleVidSrcPlayRequest(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; isPremium: boolean; embedUrl: string };
    expect(body.success).toBe(true);
    expect(body.isPremium).toBe(true);
    expect(body.embedUrl).toBe("https://vidsrcme.ru/embed/movie/693134?autoplay=1");
  });
});
