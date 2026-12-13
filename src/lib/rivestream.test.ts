import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  authorizeRiveStreamPlayback,
  buildRiveStreamPlaybackUrl,
  classifyTmdbMatchCandidates,
  clearRiveStreamCaches,
  fetchCinemetaCatalogItems,
  getRiveStreamCatalog,
  isAllowedRiveStreamEmbedUrl,
  normalizeTitleForTmdbMatching,
  resolveSafeRiveStreamBaseUrl,
  searchTmdbCatalog,
  updateRiveStreamConfig,
} from "./rivestream.server";

// Mock subscription-rules & supabaseAdmin so we can deterministically test all entitlement paths
const mockVerifyActiveSubscription = vi.fn();
const mockGetRemainingPreviewSeconds = vi.fn();
const mockResolveMobileBearerUser = vi.fn();
const mockVerifyMobileDeviceHeader = vi.fn();
const mockRequireAdminAccess = vi.fn();
const mockRecordAdminAuditLog = vi.fn();

vi.mock("./access.server", async () => {
  const actual = await vi.importActual<typeof import("./access.server")>("./access.server");
  return {
    ...actual,
    verifyActiveSubscription: (...args: unknown[]) => mockVerifyActiveSubscription(...args),
    getRemainingPreviewSeconds: (...args: unknown[]) => mockGetRemainingPreviewSeconds(...args),
  };
});

vi.mock("./mobile-auth.server", async () => {
  const actual = await vi.importActual<typeof import("./mobile-auth.server")>("./mobile-auth.server");
  return {
    ...actual,
    resolveMobileBearerUser: (...args: unknown[]) => mockResolveMobileBearerUser(...args),
    verifyMobileDeviceHeader: (...args: unknown[]) => mockVerifyMobileDeviceHeader(...args),
  };
});

vi.mock("./admin-auth.server", async () => {
  const actual = await vi.importActual<typeof import("./admin-auth.server")>("./admin-auth.server");
  return {
    ...actual,
    requireAdminAccess: (...args: unknown[]) => mockRequireAdminAccess(...args),
    logAdminAction: (...args: unknown[]) => mockRecordAdminAuditLog(...args),
  };
});

describe("RiveStream URL builder & validation", () => {
  beforeEach(() => {
    clearRiveStreamCaches();
  });

  it("builds valid Movie embed URLs for TMDB 533535 across standard, aggregator, and torrent modes", () => {
    const standard = buildRiveStreamPlaybackUrl({
      type: "movie",
      tmdbId: 533535,
      mode: "standard",
    });
    expect(standard).toEqual({
      success: true,
      provider: "rivestream",
      type: "movie",
      tmdbId: 533535,
      mode: "standard",
      embedUrl: "https://www.rivestream.app/embed?type=movie&id=533535",
    });

    const agg = buildRiveStreamPlaybackUrl({
      type: "movie",
      tmdbId: 533535,
      mode: "aggregator",
    });
    expect(agg).toEqual({
      success: true,
      provider: "rivestream",
      type: "movie",
      tmdbId: 533535,
      mode: "aggregator",
      embedUrl: "https://www.rivestream.app/embed/agg?type=movie&id=533535",
    });

    const torrent = buildRiveStreamPlaybackUrl({
      type: "movie",
      tmdbId: 533535,
      mode: "torrent",
    });
    expect(torrent).toEqual({
      success: true,
      provider: "rivestream",
      type: "movie",
      tmdbId: 533535,
      mode: "torrent",
      embedUrl: "https://www.rivestream.app/embed/torrent?type=movie&id=533535",
    });
  });

  it("builds valid TV embed URLs for TMDB 1396 S1E1 across standard, aggregator, and torrent modes", () => {
    const standard = buildRiveStreamPlaybackUrl({
      type: "tv",
      tmdbId: 1396,
      mode: "standard",
      season: 1,
      episode: 1,
    });
    expect(standard).toEqual({
      success: true,
      provider: "rivestream",
      type: "tv",
      tmdbId: 1396,
      mode: "standard",
      season: 1,
      episode: 1,
      embedUrl: "https://www.rivestream.app/embed?type=tv&id=1396&season=1&episode=1",
    });

    const agg = buildRiveStreamPlaybackUrl({
      type: "tv",
      tmdbId: 1396,
      mode: "aggregator",
      season: 1,
      episode: 1,
    });
    expect(agg.success && agg.embedUrl).toBe(
      "https://www.rivestream.app/embed/agg?type=tv&id=1396&season=1&episode=1",
    );

    const torrent = buildRiveStreamPlaybackUrl({
      type: "tv",
      tmdbId: 1396,
      mode: "torrent",
      season: 1,
      episode: 1,
    });
    expect(torrent.success && torrent.embedUrl).toBe(
      "https://www.rivestream.app/embed/torrent?type=tv&id=1396&season=1&episode=1",
    );
  });

  it("rejects invalid TMDB IDs (zero, negative, non-numeric, float, SQL/URL injection)", () => {
    for (const badId of [0, -10, 12.5, "abc", "533535;DROP TABLE", "https://evil.com", null, ""]) {
      const res = buildRiveStreamPlaybackUrl({
        type: "movie",
        tmdbId: badId,
        mode: "standard",
      });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.code).toBe("INVALID_TMDB_ID");
        expect(res.status).toBe(400);
      }
    }
  });

  it("rejects TV playback requests with missing or invalid season or episode", () => {
    const missingBoth = buildRiveStreamPlaybackUrl({ type: "tv", tmdbId: 1396, mode: "standard" });
    expect(missingBoth.success).toBe(false);
    if (!missingBoth.success) expect(missingBoth.code).toBe("MISSING_TV_EPISODE");

    const missingEp = buildRiveStreamPlaybackUrl({
      type: "tv",
      tmdbId: 1396,
      mode: "standard",
      season: 1,
    });
    expect(missingEp.success).toBe(false);
    if (!missingEp.success) expect(missingEp.code).toBe("MISSING_TV_EPISODE");

    const zeroSeason = buildRiveStreamPlaybackUrl({
      type: "tv",
      tmdbId: 1396,
      mode: "standard",
      season: 0,
      episode: 1,
    });
    expect(zeroSeason.success).toBe(false);
    if (!zeroSeason.success) expect(zeroSeason.code).toBe("MISSING_TV_EPISODE");
  });

  it("rejects invalid playback modes and invalid content types", () => {
    const badMode = buildRiveStreamPlaybackUrl({
      type: "movie",
      tmdbId: 533535,
      mode: "direct-mp4",
    });
    expect(badMode.success).toBe(false);
    if (!badMode.success) expect(badMode.code).toBe("INVALID_MODE");

    const badType = buildRiveStreamPlaybackUrl({
      type: "anime",
      tmdbId: 533535,
      mode: "standard",
    });
    expect(badType.success).toBe(false);
    if (!badType.success) expect(badType.code).toBe("INVALID_TYPE");
  });

  it("strictly pins base URL to allowlisted HTTPS RiveStream domain and rejects untrusted embed origins", () => {
    expect(resolveSafeRiveStreamBaseUrl("https://evil.example.com")).toBe(
      "https://www.rivestream.app",
    );
    expect(resolveSafeRiveStreamBaseUrl("http://www.rivestream.app")).toBe(
      "https://www.rivestream.app",
    );
    expect(
      isAllowedRiveStreamEmbedUrl("https://www.rivestream.app/embed?type=movie&id=533535"),
    ).toBe(true);
    expect(
      isAllowedRiveStreamEmbedUrl("https://www.rivestream.app/embed/agg?type=tv&id=1396&season=1&episode=1"),
    ).toBe(true);
    expect(
      isAllowedRiveStreamEmbedUrl("https://evil.example.com/embed?type=movie&id=533535"),
    ).toBe(false);
    expect(
      isAllowedRiveStreamEmbedUrl("javascript:alert(1)"),
    ).toBe(false);
  });

  it("omits download URL by default unless explicitly enabled by config", () => {
    const res = buildRiveStreamPlaybackUrl(
      { type: "movie", tmdbId: 533535, mode: "standard", includeDownload: true },
      { downloadsEnabled: false },
    );
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.downloadUrl).toBeUndefined();
    }
  });
});

describe("RiveStream authorization, subscription enforcement & REST API routes", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    clearRiveStreamCaches();
    mockVerifyMobileDeviceHeader.mockResolvedValue(null);
    mockVerifyActiveSubscription.mockResolvedValue({
      hasUnlimitedAccess: true,
      reason: "active",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockGetRemainingPreviewSeconds.mockResolvedValue(120);
    await updateRiveStreamConfig({
      enabled: true,
      defaultMode: "standard",
      movieEnabled: true,
      tvEnabled: true,
      downloadsEnabled: false,
      updatedBy: "00000000-0000-4000-8000-000000000001",
    });
  });

  it("blocks playback when RiveStream provider is disabled", async () => {
    await updateRiveStreamConfig({
      enabled: false,
      updatedBy: "00000000-0000-4000-8000-000000000001",
    });

    const res = await authorizeRiveStreamPlayback({
      userId: "user-1",
      type: "movie",
      tmdbId: 533535,
      mode: "standard",
    });

    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.code).toBe("PROVIDER_DISABLED");
      expect(res.status).toBe(503);
    }
  });

  it("blocks movie or TV playback individually when toggled off by admin", async () => {
    await updateRiveStreamConfig({
      enabled: true,
      movieEnabled: false,
      tvEnabled: true,
      updatedBy: "00000000-0000-4000-8000-000000000001",
    });

    const movieRes = await authorizeRiveStreamPlayback({
      userId: "user-1",
      type: "movie",
      tmdbId: 533535,
    });
    expect(movieRes.success).toBe(false);
    if (!movieRes.success) expect(movieRes.code).toBe("CONTENT_TYPE_DISABLED");

    const tvRes = await authorizeRiveStreamPlayback({
      userId: "user-1",
      type: "tv",
      tmdbId: 1396,
      season: 1,
      episode: 1,
    });
    expect(tvRes.success).toBe(true);
  });

  it("enforces MovieStream subscription & preview limits (blocks preview-used and promo-expired)", async () => {
    mockVerifyActiveSubscription.mockResolvedValue({
      hasUnlimitedAccess: false,
      reason: "none",
      expiresAt: null,
    });
    mockGetRemainingPreviewSeconds.mockResolvedValue(0);

    const previewEnded = await authorizeRiveStreamPlayback({
      userId: "free-user",
      type: "movie",
      tmdbId: 533535,
    });
    expect(previewEnded.success).toBe(false);
    if (!previewEnded.success) {
      expect(previewEnded.code).toBe("PREVIEW_USED");
      expect(previewEnded.status).toBe(403);
    }

    mockVerifyActiveSubscription.mockResolvedValue({
      hasUnlimitedAccess: false,
      reason: "promo-expired",
      expiresAt: null,
    });
    const promoExpired = await authorizeRiveStreamPlayback({
      userId: "promo-user",
      type: "tv",
      tmdbId: 1396,
      season: 1,
      episode: 1,
    });
    expect(promoExpired.success).toBe(false);
    if (!promoExpired.success) {
      expect(promoExpired.code).toBe("PROMO_EXPIRED");
      expect(promoExpired.status).toBe(403);
    }

    // Free user with remaining preview time is permitted with previewRemaining returned
    mockVerifyActiveSubscription.mockResolvedValue({
      hasUnlimitedAccess: false,
      reason: "none",
      expiresAt: null,
    });
    mockGetRemainingPreviewSeconds.mockResolvedValue(95);
    const previewOk = await authorizeRiveStreamPlayback({
      userId: "free-user-2",
      type: "movie",
      tmdbId: 533535,
    });
    expect(previewOk.success).toBe(true);
    if (previewOk.success) {
      expect(previewOk.isPremium).toBe(false);
      expect(previewOk.previewRemaining).toBe(95);
    }
  });

  it("handles /api/rivestream/play HTTP endpoint auth, validation, arbitrary URL blocking, and structured JSON output", async () => {
    const { handleRiveStreamPlayRequest } = await import("@/routes/api/rivestream/play");

    // 1. Unauthenticated -> 401
    mockResolveMobileBearerUser.mockResolvedValue(null);
    const unauthRes = await handleRiveStreamPlayRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/play?type=movie&tmdbId=533535"),
    );
    expect(unauthRes.status).toBe(401);

    // 2. Authenticated valid movie request -> 200 structured JSON
    mockResolveMobileBearerUser.mockResolvedValue({
      userId: "user-123",
      email: "viewer@example.com",
      token: "tok",
    });
    const movieRes = await handleRiveStreamPlayRequest(
      new Request(
        "https://watch.moviestream.ug/api/rivestream/play?type=movie&tmdbId=533535&mode=standard",
        { headers: { Authorization: "Bearer tok" } },
      ),
    );
    expect(movieRes.status).toBe(200);
    const movieBody = (await movieRes.json()) as Record<string, unknown>;
    expect(movieBody).toMatchObject({
      success: true,
      provider: "rivestream",
      type: "movie",
      tmdbId: 533535,
      mode: "standard",
      embedUrl: "https://www.rivestream.app/embed?type=movie&id=533535",
    });

    // 3. Rejects arbitrary external URL injection in POST body
    const evilRes = await handleRiveStreamPlayRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/play", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok",
        },
        body: JSON.stringify({
          type: "movie",
          tmdbId: 533535,
          embedUrl: "https://evil.example.com/phish",
        }),
      }),
    );
    expect(evilRes.status).toBe(400);
    const evilBody = (await evilRes.json()) as { code: string };
    expect(evilBody.code).toBe("VALIDATION_ERROR");
  });

  it("protects /api/rivestream/config mutations so ordinary users cannot modify settings", async () => {
    const { handleRiveStreamConfigRequest } = await import("@/routes/api/rivestream/config");

    // GET returns public availability without leaking admin metadata
    const getRes = await handleRiveStreamConfigRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/config", { method: "GET" }),
    );
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as Record<string, unknown>;
    expect(getBody["enabled"]).toBe(true);
    expect(getBody["updatedBy"]).toBeUndefined();

    // POST by ordinary (non-admin) user -> 403
    mockResolveMobileBearerUser.mockResolvedValue({
      userId: "regular-user",
      email: "user@example.com",
      token: "tok",
    });
    mockRequireAdminAccess.mockRejectedValue(new Error("Forbidden"));

    const forbiddenRes = await handleRiveStreamConfigRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok",
        },
        body: JSON.stringify({ enabled: false }),
      }),
    );
    expect(forbiddenRes.status).toBe(403);

    // POST by verified admin -> 200 and persists change
    mockRequireAdminAccess.mockResolvedValue({
      userId: "admin-1",
      email: "admin@example.com",
      aal: "aal2",
    });
    const adminRes = await handleRiveStreamConfigRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok",
        },
        body: JSON.stringify({ enabled: true, defaultMode: "aggregator", tvEnabled: true }),
      }),
    );
    expect(adminRes.status).toBe(200);
    const adminBody = (await adminRes.json()) as { config: { defaultMode: string } };
    expect(adminBody.config.defaultMode).toBe("aggregator");
  });
});

describe("Safe TMDB matching & ambiguity detection", () => {
  it("normalizes VJ prefixes and release tags cleanly for title comparison", () => {
    expect(normalizeTitleForTmdbMatching("VJ Junior - Deadpool & Wolverine (2024) [1080p]")).toBe(
      "deadpool wolverine",
    );
  });

  it("auto-matches unambiguous exact title + year candidates and sends ambiguous ones to manual review", () => {
    const clear = classifyTmdbMatchCandidates(
      { title: "Deadpool & Wolverine", year: 2024 },
      [
        { tmdbId: 533535, title: "Deadpool & Wolverine", year: 2024, popularity: 500 },
        { tmdbId: 293660, title: "Deadpool", year: 2016, popularity: 200 },
      ],
    );
    expect(clear.decision).toBe("auto-match");
    expect(clear.bestCandidate?.tmdbId).toBe(533535);

    const ambiguous = classifyTmdbMatchCandidates(
      { title: "The Shadow", year: null },
      [
        { tmdbId: 1001, title: "The Shadow", year: 1994, popularity: 35 },
        { tmdbId: 2002, title: "The Shadow", year: 2021, popularity: 30 },
      ],
    );
    expect(ambiguous.decision).toBe("manual-review");
    expect(ambiguous.ranked.length).toBe(2);
  });

  it("returns ONLY imported & published DB movies/TV shows with TMDB IDs in getRiveStreamCatalog and never unimported fallbacks", async () => {
    clearRiveStreamCaches();
    await updateRiveStreamConfig({
      enabled: true,
      movieEnabled: true,
      tvEnabled: true,
      updatedBy: "00000000-0000-4000-8000-000000000001",
    });

    const makeMockDb = (
      movies: Array<Record<string, unknown>>,
      series: Array<Record<string, unknown>>,
    ) => ({
      from: (table: "movies" | "series") => {
        const rows = table === "movies" ? movies : series;
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          gt: () => chain,
          ilike: () => chain,
          order: () => chain,
          limit: async () => ({ data: rows }),
        };
        return chain;
      },
    });

    // 1. When nothing is imported in DB, returns strictly empty (no unimported curated/external titles)
    const emptyRes = await getRiveStreamCatalog({
      type: "all",
      dbClient: makeMockDb([], []),
    });
    expect(emptyRes.config.enabled).toBe(true);
    expect(emptyRes.items).toEqual([]);

    // 2. When movies & series ARE imported with valid TMDB IDs, returns ONLY those imported titles
    const importedDb = makeMockDb(
      [
        {
          id: "m-1",
          slug: "deadpool-wolverine-tmdb-533535",
          title: "Deadpool & Wolverine",
          description: "Imported movie",
          poster_url: "https://images.metahub.space/poster/medium/tt6263850/img",
          backdrop_url: "https://images.metahub.space/background/medium/tt6263850/img",
          release_year: 2024,
          rating: 7.7,
          tmdb_id: 533535,
        },
        {
          id: "m-invalid",
          slug: "missing-tmdb",
          title: "Unmatched Movie",
          description: "Not ready",
          poster_url: "",
          backdrop_url: "",
          release_year: 2024,
          rating: 6.0,
          tmdb_id: null,
        },
      ],
      [
        {
          id: "s-1",
          slug: "breaking-bad-tmdb-1396",
          title: "Breaking Bad",
          description: "Imported series",
          poster_url: "https://images.metahub.space/poster/medium/tt0903747/img",
          backdrop_url: "https://images.metahub.space/background/medium/tt0903747/img",
          release_year: 2008,
          rating: 9.5,
          genre: "Drama",
          tmdb_id: 1396,
        },
      ],
    );

    const allRes = await getRiveStreamCatalog({ type: "all", dbClient: importedDb });
    expect(allRes.items).toHaveLength(2);
    expect(allRes.items.every((i) => i.source === "catalog")).toBe(true);
    expect(allRes.items.some((i) => i.type === "movie" && i.tmdbId === 533535)).toBe(true);
    expect(allRes.items.some((i) => i.type === "tv" && i.tmdbId === 1396)).toBe(true);

    const movieOnly = await getRiveStreamCatalog({
      type: "movie",
      query: "deadpool",
      dbClient: importedDb,
    });
    expect(movieOnly.items).toHaveLength(1);
    expect(movieOnly.items[0]?.tmdbId).toBe(533535);

    const tvOnly = await getRiveStreamCatalog({
      type: "tv",
      query: "breaking",
      dbClient: importedDb,
    });
    expect(tvOnly.items).toHaveLength(1);
    expect(tvOnly.items[0]?.tmdbId).toBe(1396);
  });

  it("fetches movies & TV series with TMDB IDs and posters via zero-key Cinemeta catalog and resolves TMDB IDs without API keys", async () => {
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/catalog/movie/top.json")) {
        return new Response(
          JSON.stringify({
            metas: [
              {
                id: "tt6263850",
                moviedb_id: 533535,
                name: "Deadpool & Wolverine",
                releaseInfo: "2024",
                imdbRating: "7.7",
                genres: ["Action", "Comedy"],
                description: "Wade Wilson teams up with Wolverine.",
                poster: "https://images.metahub.space/poster/medium/tt6263850/img",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/catalog/series/top.json")) {
        return new Response(
          JSON.stringify({
            metas: [
              {
                id: "tt0903747",
                moviedb_id: 1396,
                name: "Breaking Bad",
                releaseInfo: "2008-2013",
                imdbRating: "9.5",
                genres: ["Crime", "Drama"],
                description: "A chemistry teacher turns to cooking meth.",
                videos: [{ season: 1, episode: 1 }, { season: 5, episode: 16 }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("search=")) {
        return new Response(
          JSON.stringify({
            metas: [{ id: "tt6263850", name: "Deadpool & Wolverine", releaseInfo: "2024" }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/meta/movie/tt6263850.json")) {
        return new Response(
          JSON.stringify({
            meta: {
              id: "tt6263850",
              moviedb_id: 533535,
              name: "Deadpool & Wolverine",
              releaseInfo: "2024",
              imdbRating: "7.7",
              description: "Official synopsis",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ metas: [] }), { status: 200 });
    }) as typeof fetch;

    const catalogItems = await fetchCinemetaCatalogItems(mockFetch);
    const deadpool = catalogItems.find((i) => i.type === "movie" && i.tmdbId === 533535);
    const breakingBad = catalogItems.find((i) => i.type === "tv" && i.tmdbId === 1396);
    expect(deadpool?.posterUrl).toBe("https://images.metahub.space/poster/medium/tt6263850/img");
    expect(breakingBad?.posterUrl).toBe("https://images.metahub.space/poster/medium/tt0903747/img");
    expect(breakingBad?.seasonsCount).toBe(2);

    // Zero-key TMDB search resolves exact moviedb_id even with empty env
    const candidates = await searchTmdbCatalog(
      { type: "movie", title: "VJ Junior - Deadpool & Wolverine (2024)", year: 2024 },
      {},
      mockFetch,
    );
    expect(candidates[0]?.tmdbId).toBe(533535);
    expect(candidates[0]?.posterUrl).toBe("https://images.metahub.space/poster/medium/tt6263850/img");
  });
});

