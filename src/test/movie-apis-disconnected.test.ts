import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AXIS_NON_TRANSLATED_ENABLED,
  CATALOG_PROVIDER_CACHE_SCOPE,
  DIRECT_LINKS_DISCONNECTED,
  EXTERNAL_MOVIE_APIS_DISCONNECTED,
  HIDE_ALL_PUBLIC_CATALOG,
  HIDE_MUNOWATCH_CATALOG,
  HIDE_YOCINEMA_CATALOG,
  MUNOWATCH_API_DISCONNECTED,
  YOCINEMA_API_DISCONNECTED,
} from "@/lib/catalog";
import {
  authorizeMoviePlaybackServer,
  getDirectCdnCatalogMovies,
  lookupDirectCdnMovieByIdOrSlug,
  lookupDirectCdnRecordByExternalId,
  mergeDbMoviesWithDirectCdnCatalog,
  resolveSuppliedMoviesLinksFilePath,
} from "@/lib/direct-cdn.server";
import {
  buildMunowatchRequestUrl,
  munowatchApiKey,
  scrubMunowatchSecrets,
} from "@/lib/munowatch.server";
import {
  extractMunowatchIdFromSlug,
  munowatchEpisodeUuid,
  munowatchMovieUuid,
  munowatchSeriesUuid,
} from "@/lib/munowatch-live.server";
import {
  checkYocinemaConnection,
  resolveYocinemaPlayRedirect,
  yocinemaConfigured,
} from "@/lib/yocinema.server";
import { purgeAllMoviesAndResync, syncYocinemaCatalog } from "@/lib/yocinema-sync.server";
import { getAxisHome } from "@/lib/yocinema-axis.server";

describe("Munowatch API connection & legacy provider disconnection", () => {
  it("enables Munowatch while keeping YoCinema and legacy direct-link MP4 disconnected", () => {
    expect(MUNOWATCH_API_DISCONNECTED).toBe(false);
    expect(HIDE_ALL_PUBLIC_CATALOG).toBe(false);
    expect(HIDE_MUNOWATCH_CATALOG).toBe(false);
    expect(CATALOG_PROVIDER_CACHE_SCOPE).toBe("munowatch-live-v1");

    expect(AXIS_NON_TRANSLATED_ENABLED).toBe(true);
    expect(YOCINEMA_API_DISCONNECTED).toBe(true);
    expect(DIRECT_LINKS_DISCONNECTED).toBe(true);
    expect(EXTERNAL_MOVIE_APIS_DISCONNECTED).toBe(true);
    expect(HIDE_YOCINEMA_CATALOG).toBe(true);

    const legacyLinksFile = path.resolve(
      process.cwd(),
      "public/assets/aistudio/movieslinks_9665087a.txt",
    );
    expect(fs.existsSync(legacyLinksFile)).toBe(false);
  });

  it("builds path-authenticated Munowatch request URLs and redacts secrets cleanly", () => {
    const prevKey = process.env["MUNOWATCH_API_KEY"];
    process.env["MUNOWATCH_API_KEY"] = "test-secret-key-999";
    try {
      expect(munowatchApiKey()).toBe("test-secret-key-999");
      expect(buildMunowatchRequestUrl("/dashboard", "https://mumowatch.ai.studio")).toBe(
        "https://mumowatch.ai.studio/test-secret-key-999/dashboard",
      );
      expect(buildMunowatchRequestUrl("/search?q=action", "https://mumowatch.ai.studio")).toBe(
        "https://mumowatch.ai.studio/test-secret-key-999/search?q=action",
      );
      expect(buildMunowatchRequestUrl("/movie/67906/play", "https://mumowatch.ai.studio")).toBe(
        "https://mumowatch.ai.studio/test-secret-key-999/movie/67906/play",
      );
      expect(
        scrubMunowatchSecrets("Failed GET https://mumowatch.ai.studio/test-secret-key-999/dashboard"),
      ).not.toContain("test-secret-key-999");
    } finally {
      if (prevKey === undefined) delete process.env["MUNOWATCH_API_KEY"];
      else process.env["MUNOWATCH_API_KEY"] = prevKey;
    }

    // Deterministic UUID and slug parsing
    expect(munowatchMovieUuid("67906")).toBe(munowatchMovieUuid("67906"));
    expect(munowatchMovieUuid("67906")).not.toBe(munowatchSeriesUuid("67906"));
    expect(munowatchMovieUuid("67906")).not.toBe(munowatchEpisodeUuid("67906"));
    expect(extractMunowatchIdFromSlug("tumbeetu-mw-67906")).toBe("67906");
    expect(extractMunowatchIdFromSlug("67906")).toBe("67906");
  });

  it("returns zero legacy direct-link movies and blocks direct-link playback", async () => {
    expect(resolveSuppliedMoviesLinksFilePath()).toBeNull();
    expect(getDirectCdnCatalogMovies()).toEqual([]);
    expect(mergeDbMoviesWithDirectCdnCatalog([])).toEqual([]);
    expect(lookupDirectCdnMovieByIdOrSlug("83214")).toBeNull();
    expect(lookupDirectCdnRecordByExternalId("83214")).toBeNull();

    const playback = await authorizeMoviePlaybackServer({
      movieIdentifier: "83214",
      userId: "00000000-0000-0000-0000-000000000001",
    });
    expect(playback.ok).toBe(false);
    if (!playback.ok) {
      expect(playback.status).toBe(410);
    }
  });

  it("keeps YoCinema and YoCinema Axis movie APIs disconnected without outbound requests", async () => {
    expect(yocinemaConfigured()).toBe(false);

    const [yoPlay, yoConn, yoSync, yoPurge] = await Promise.all([
      resolveYocinemaPlayRedirect({ yocinemaId: "abc123" }),
      checkYocinemaConnection(),
      syncYocinemaCatalog({ triggerType: "manual" }),
      purgeAllMoviesAndResync({ triggerType: "manual" }),
    ]);

    expect(yoPlay).toBeNull();
    expect(yoConn.configured).toBe(false);
    expect(yoConn.reachable).toBe(false);
    expect(yoConn.message).toMatch(/disconnected/i);

    expect(yoSync.status).toBe("failed");
    expect(yoSync.errors[0]).toMatch(/disconnected/i);

    expect(yoPurge.ok).toBe(false);
    expect(yoPurge.errors[0]).toMatch(/disconnected/i);

    // Axis Non-Translated API is enabled independently (when no key is set in test env, it reports missing key, not disconnected)
    await expect(getAxisHome()).rejects.toThrow(/key/i);
  });

  it("keeps YoCinema routes at 410 Gone while protecting active Munowatch playback, cron, and download routes", async () => {
    const { handleMoviePlaybackRequest } = await import("@/routes/api/movies/$id.playback");
    const playbackRes = await handleMoviePlaybackRequest(
      new Request("http://localhost:3000/api/movies/83214/playback"),
      "83214",
    );
    expect(playbackRes.status).toBe(410);

    const { Route: munoPlayRoute } = await import("@/routes/api/munowatch/play");
    const { Route: yoImageRoute } = await import("@/routes/api/yocinema/image");
    const { Route: yoPlayRoute } = await import("@/routes/api/yocinema/play");
    const { Route: cronMunoRoute } = await import("@/routes/api/cron/munowatch-sync");
    const { Route: cronYoRoute } = await import("@/routes/api/cron/yocinema-sync");
    const { Route: downloadRoute } = await import("@/routes/api/download");

    type HandlerMap = Record<string, (ctx: { request: Request }) => Promise<Response>>;
    const invoke = async (route: unknown, method: string, url: string) => {
      const server = (route as { options?: { server?: { handlers?: HandlerMap } } }).options?.server;
      const fn = server?.handlers?.[method];
      expect(typeof fn).toBe("function");
      return fn!({ request: new Request(url, { method }) });
    };

    const [yoImgRes, yoPlayRes, cronYoRes, munoPlayMissing, munoPlayBad, cronMunoUnauth, dlUnauth] =
      await Promise.all([
        invoke(yoImageRoute, "GET", "http://localhost:3000/api/yocinema/image"),
        invoke(yoPlayRoute, "GET", "http://localhost:3000/api/yocinema/play"),
        invoke(cronYoRoute, "POST", "http://localhost:3000/api/cron/yocinema-sync"),
        invoke(munoPlayRoute, "GET", "http://localhost:3000/api/munowatch/play"),
        invoke(munoPlayRoute, "GET", "http://localhost:3000/api/munowatch/play?ticket=forged.sig"),
        invoke(cronMunoRoute, "POST", "http://localhost:3000/api/cron/munowatch-sync"),
        invoke(downloadRoute, "GET", "http://localhost:3000/api/download"),
      ]);

    expect(yoImgRes.status).toBe(410);
    expect(yoPlayRes.status).toBe(410);
    expect(cronYoRes.status).toBe(410);

    // Active Munowatch routes enforce auth/tickets (never 410)
    expect(munoPlayMissing.status).toBe(401);
    expect(munoPlayBad.status).toBe(403);
    expect([401, 503]).toContain(cronMunoUnauth.status);
    expect(dlUnauth.status).toBe(401);
  });
});
