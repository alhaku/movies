import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATALOG_PROVIDER_CACHE_SCOPE,
  EXTERNAL_MOVIE_APIS_DISCONNECTED,
  HIDE_ALL_PUBLIC_CATALOG,
  HIDE_MUNOWATCH_CATALOG,
  HIDE_YOCINEMA_CATALOG,
} from "@/lib/catalog";
import {
  authorizeMoviePlaybackServer,
  getDirectCdnCatalogMovies,
  lookupDirectCdnMovieByIdOrSlug,
  lookupDirectCdnRecordByExternalId,
  mergeDbMoviesWithDirectCdnCatalog,
  resolveSuppliedMoviesLinksFilePath,
} from "@/lib/direct-cdn.server";
import { resolveMunowatchPlayUrl, resolveMunowatchSeriesPlayUrl } from "@/lib/munowatch.server";
import { syncMunowatchCatalog } from "@/lib/munowatch-sync.server";
import {
  checkYocinemaConnection,
  resolveYocinemaPlayRedirect,
  yocinemaConfigured,
} from "@/lib/yocinema.server";
import { purgeAllMoviesAndResync, syncYocinemaCatalog } from "@/lib/yocinema-sync.server";
import { getAxisHome } from "@/lib/yocinema-axis.server";

describe("Movie catalog deletion and external API disconnection", () => {
  it("enables full disconnect flags and deletes the direct-link MP4 file", () => {
    expect(EXTERNAL_MOVIE_APIS_DISCONNECTED).toBe(true);
    expect(HIDE_ALL_PUBLIC_CATALOG).toBe(true);
    expect(HIDE_MUNOWATCH_CATALOG).toBe(true);
    expect(HIDE_YOCINEMA_CATALOG).toBe(true);
    expect(CATALOG_PROVIDER_CACHE_SCOPE).toBe("empty");

    const legacyLinksFile = path.resolve(
      process.cwd(),
      "public/assets/aistudio/movieslinks_9665087a.txt",
    );
    expect(fs.existsSync(legacyLinksFile)).toBe(false);
  });

  it("returns zero direct-link movies and blocks direct-link playback", async () => {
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

  it("disconnects Munowatch, YoCinema, and YoCinema Axis movie APIs without outbound requests", async () => {
    expect(yocinemaConfigured()).toBe(false);

    const [munoPlay, munoSeries, munoSync, yoPlay, yoConn, yoSync, yoPurge] = await Promise.all([
      resolveMunowatchPlayUrl("83214"),
      resolveMunowatchSeriesPlayUrl("series-1"),
      syncMunowatchCatalog({ triggerType: "manual" }),
      resolveYocinemaPlayRedirect({ yocinemaId: "abc123" }),
      checkYocinemaConnection(),
      syncYocinemaCatalog({ triggerType: "manual" }),
      purgeAllMoviesAndResync({ triggerType: "manual" }),
    ]);

    expect(munoPlay).toBeNull();
    expect(munoSeries).toBeNull();
    expect(munoSync.status).toBe("failed");
    expect(munoSync.errors[0]).toMatch(/disconnected/i);

    expect(yoPlay).toBeNull();
    expect(yoConn.configured).toBe(false);
    expect(yoConn.reachable).toBe(false);
    expect(yoConn.message).toMatch(/disconnected/i);

    expect(yoSync.status).toBe("failed");
    expect(yoSync.errors[0]).toMatch(/disconnected/i);

    expect(yoPurge.ok).toBe(false);
    expect(yoPurge.errors[0]).toMatch(/disconnected/i);

    await expect(getAxisHome()).rejects.toThrow(/disconnected/i);
  });

  it("returns HTTP 410 Gone from disconnected playback and proxy route handlers", async () => {
    const { handleMoviePlaybackRequest } = await import("@/routes/api/movies/$id.playback");
    const playbackRes = await handleMoviePlaybackRequest(
      new Request("http://localhost:3000/api/movies/83214/playback"),
      "83214",
    );
    expect(playbackRes.status).toBe(410);
    const playbackBody = (await playbackRes.json()) as { ok: boolean; code?: string };
    expect(playbackBody.ok).toBe(false);
    expect(playbackBody.code).toBe("API_DISCONNECTED");

    const { Route: munoStatsRoute } = await import("@/routes/api/munowatch/stats");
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

    const responses = await Promise.all([
      invoke(munoStatsRoute, "GET", "http://localhost:3000/api/munowatch/stats"),
      invoke(munoPlayRoute, "GET", "http://localhost:3000/api/munowatch/play"),
      invoke(yoImageRoute, "GET", "http://localhost:3000/api/yocinema/image"),
      invoke(yoPlayRoute, "GET", "http://localhost:3000/api/yocinema/play"),
      invoke(cronMunoRoute, "POST", "http://localhost:3000/api/cron/munowatch-sync"),
      invoke(cronYoRoute, "POST", "http://localhost:3000/api/cron/yocinema-sync"),
      invoke(downloadRoute, "GET", "http://localhost:3000/api/download"),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(410);
    }
  });
});
