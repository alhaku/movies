import { describe, expect, it } from "vitest";
import {
  cleanAxisFeed,
  friendlyAxisErrorMessage,
  isAllowedAxisMediaUrl,
  isNigerianSubject,
  isPlayableSubject,
  normalizeAxisSubject,
  parseAxisErrorPayload,
  pickPlayableQualities,
  sanitizeAxisHttpUrl,
  srtToVtt,
  type AxisStreamResponse,
} from "./yocinema-axis.server";

describe("YoCinema Non-Translated, Nigerian & Sports (Axis) API helpers", () => {
  it("separates non-translated and Nigerian feeds and filters unplayable items", () => {
    const rawItems = [
      normalizeAxisSubject({
        title: "Oppenheimer",
        subjectId: "1",
        subjectType: 1,
        type: "movie",
        detailPath: "oppenheimer-abc",
        countryName: "United States",
        imdbRatingValue: "8.3",
        hasResource: true,
      }),
      normalizeAxisSubject({
        title: "A Tribe Called Judah",
        subjectId: "2",
        subjectType: 1,
        type: "movie",
        detailPath: "tribe-judah-ng",
        country: "Nigeria",
        imdbRating: "7.5",
        hasResource: true,
      }),
      normalizeAxisSubject({
        title: "Coming Soon Title",
        subjectId: "3",
        subjectType: 1,
        type: "movie",
        detailPath: "coming-soon-1",
        country: "United Kingdom",
        hasResource: false,
      }),
      normalizeAxisSubject({
        title: "Lagos Drama",
        subjectId: "4",
        subjectType: 2,
        type: "tv",
        detailPath: "lagos-drama-tv",
        countryName: "nigeria",
        hasResource: true,
      }),
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    expect(rawItems).toHaveLength(4);
    expect(isNigerianSubject(rawItems[1]!)).toBe(true);
    expect(isPlayableSubject(rawItems[2]!)).toBe(false);

    const nonTranslated = cleanAxisFeed(rawItems, null);
    expect(nonTranslated.map((i) => i.detailPath)).toEqual(["oppenheimer-abc"]);

    const nigerian = cleanAxisFeed(rawItems, "Nigeria");
    expect(nigerian.map((i) => i.detailPath)).toEqual(["tribe-judah-ng", "lagos-drama-tv"]);
  });

  it("picks free qualities sorted descending and falls back to best_free", () => {
    const stream: AxisStreamResponse = {
      title: "Test Movie",
      detailPath: "test-1",
      qualities: [
        {
          resolution: 2160,
          size_mb: 4000,
          duration_sec: 7200,
          codec: "h265",
          vipLocked: true,
          url: "https://stream.yocinema.dpdns.org/m/vip",
          downloadUrl: null,
        },
        {
          resolution: 480,
          size_mb: 600,
          duration_sec: 7200,
          codec: "h264",
          vipLocked: false,
          url: "https://stream.yocinema.dpdns.org/m/480",
          downloadUrl: "https://stream.yocinema.dpdns.org/m/480d",
        },
        {
          resolution: 1080,
          size_mb: 2100,
          duration_sec: 7200,
          codec: "h264",
          vipLocked: false,
          url: "https://stream.yocinema.dpdns.org/m/1080",
          downloadUrl: "https://stream.yocinema.dpdns.org/m/1080d",
        },
      ],
      best_free: null,
    };

    const picked = pickPlayableQualities(stream);
    expect(picked.qualities.map((q) => q.resolution)).toEqual([1080, 480]);
    expect(picked.best?.resolution).toBe(1080);

    const fallbackOnly = pickPlayableQualities({
      ...stream,
      qualities: [stream.qualities[0]!],
      best_free: {
        resolution: 720,
        size_mb: 1100,
        duration_sec: 7200,
        codec: "h264",
        vipLocked: false,
        url: "https://stream.yocinema.dpdns.org/m/720",
        downloadUrl: null,
      },
    });
    expect(fallbackOnly.best?.resolution).toBe(720);
  });

  it("converts SRT subtitles to browser-compatible WebVTT", () => {
    const srt = "\uFEFF1\r\n00:00:01,250 --> 00:00:04,500\r\nHello world!\r\n\r\n2\r\n00:00:05,000 --> 00:00:07,000\r\nSecond line";
    const vtt = srtToVtt(srt);
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:01.250 --> 00:00:04.500");
    expect(vtt).not.toContain("\r");
  });

  it("enforces strict HTTPS media URL allowlist and blocks SSRF/XSS vectors", () => {
    expect(isAllowedAxisMediaUrl("https://edge.jeliostarrdev.qzz.io/m/sub123")).toBe(true);
    expect(isAllowedAxisMediaUrl("https://cdn.yocinema.dpdns.org/m/img123")).toBe(true);
    expect(isAllowedAxisMediaUrl("http://edge.jeliostarrdev.qzz.io/m/sub123")).toBe(false);
    expect(isAllowedAxisMediaUrl("https://127.0.0.1/secret")).toBe(false);
    expect(isAllowedAxisMediaUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedAxisMediaUrl("https://evil.example.com/sub.srt")).toBe(false);
    expect(sanitizeAxisHttpUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeAxisHttpUrl("data:text/html,<script>alert(1)</script>")).toBe("");
  });

  it("defensively parses API errors and maps status codes cleanly", () => {
    expect(parseAxisErrorPayload({ error: "API key required", code: "KEY_REQUIRED" }, 401)).toEqual({
      message: "API key required",
      code: "KEY_REQUIRED",
    });
    expect(parseAxisErrorPayload({ data: { message: "Nested error" } }, 500)).toEqual({
      message: "Nested error",
    });
    expect(friendlyAxisErrorMessage(403, "not enabled for movies-demo access")).toContain(
      "not yet enabled",
    );
    expect(friendlyAxisErrorMessage(429, "Rate limit")).toContain("Daily YoCinema API request limit");
  });

  it("probes Non-Translated API endpoints for admin diagnostics and clears caches cleanly", async () => {
    const { clearAxisCaches, getAxisAdminDashboard } = await import("./yocinema-axis.server");
    const origFetch = globalThis.fetch;
    const origKey = process.env["YOCINEMA_AXIS_API_KEY"];
    process.env["YOCINEMA_AXIS_API_KEY"] = "axis-test-key";

    try {
      globalThis.fetch = (async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith("/api/home")) {
          return new Response(
            JSON.stringify({
              banners: [{ title: "Hero", subjectId: "1", subjectType: 1, detailPath: "hero-1", hasResource: true }],
              sections: [{ title: "Trending", type: "subjects", items: [{ title: "Film A", subjectId: "2", subjectType: 1, detailPath: "film-a", hasResource: true }] }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/api/browse?filters=true")) {
          return new Response(
            JSON.stringify({ genres: ["Action", "Drama"], countries: ["United States", "Nigeria"], years: ["2025"], sortOptions: ["Latest"] }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/api/browse?") && u.includes("country=Nigeria")) {
          return new Response(
            JSON.stringify({
              page: 1,
              count: 2,
              hasMore: true,
              results: [
                { title: "Naija 1", subjectId: "n1", subjectType: 1, detailPath: "naija-1", country: "Nigeria", hasResource: true },
                { title: "Naija 2", subjectId: "n2", subjectType: 1, detailPath: "naija-2", country: "Nigeria", hasResource: true },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.endsWith("/api/sports/leagues")) {
          return new Response(
            JSON.stringify({ items: [{ id: "epl", name: "Premier League" }] }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/api/sports/live")) {
          return new Response(
            JSON.stringify({ items: [], hasMore: false, nextCursor: null }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }) as unknown as typeof fetch;

      const dash = await getAxisAdminDashboard({ freshProbe: true });
      expect(dash.connection.configured).toBe(true);
      expect(dash.connection.authenticated).toBe(true);
      expect(dash.connection.keySource).toBe("YOCINEMA_AXIS_API_KEY");
      expect(dash.endpoints).toHaveLength(5);
      expect(dash.endpoints.every((e) => e.ok)).toBe(true);
      expect(dash.counts.originalsItems).toBe(1);
      expect(dash.counts.nollywoodItems).toBe(2);
      expect(dash.counts.sportsLeagues).toBe(1);
      expect(dash.cache.catalog.entries).toBeGreaterThan(0);

      const afterClear = clearAxisCaches();
      expect(afterClear.catalog.entries).toBe(0);
      expect(afterClear.stream.entries).toBe(0);
    } finally {
      globalThis.fetch = origFetch;
      if (origKey === undefined) delete process.env["YOCINEMA_AXIS_API_KEY"];
      else process.env["YOCINEMA_AXIS_API_KEY"] = origKey;
    }
  });
});
