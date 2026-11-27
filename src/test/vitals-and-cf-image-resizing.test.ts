import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  aggregateWebVitals,
  clearWebVitalsSamples,
  computeWebVitalRating,
  getWebVitalsDashboardSummary,
  recordWebVitalsPayload,
  sanitizeAttributionText,
  sanitizeVitalPath,
  WebVitalsIngestSchema,
} from "@/lib/vitals.server";
import {
  applyCdnImageFallback,
  buildResponsiveImageProps,
  stripCloudflareImagePrefix,
  toCloudflareImageUrl,
} from "@/lib/cdn";

describe("Real-User Web Vitals ingestion & aggregation", () => {
  beforeEach(async () => {
    await clearWebVitalsSamples();
  });

  afterEach(async () => {
    await clearWebVitalsSamples();
  });

  it("sanitizes paths and attribution strings to strip query strings, UUIDs, emails, and tokens", () => {
    expect(sanitizeVitalPath("/movie/action-hero?token=secret&ref=abc#top")).toBe(
      "/movie/action-hero",
    );
    expect(
      sanitizeVitalPath("/watch/episode/550e8400-e29b-41d4-a716-446655440000"),
    ).toBe("/watch/episode/:id");
    expect(
      sanitizeAttributionText(
        "img.hero-poster resource: https://cdn.example.com/a.jpg?sig=secret user@example.com",
      ),
    ).toBe("img.hero-poster resource: https://cdn.example.com/a.jpg [redacted]");
  });

  it("validates strict Web Vitals payloads and rejects unknown fields or invalid metric names", () => {
    const valid = WebVitalsIngestSchema.safeParse({
      metrics: [
        {
          name: "LCP",
          value: 1950,
          path: "/movies",
          attributionTarget: "img.hero-cover",
          deviceType: "mobile",
        },
      ],
    });
    expect(valid.success).toBe(true);

    const invalidMetric = WebVitalsIngestSchema.safeParse({
      name: "UNKNOWN_METRIC",
      value: 100,
      path: "/",
    });
    expect(invalidMetric.success).toBe(false);

    const unexpectedField = WebVitalsIngestSchema.safeParse({
      name: "CLS",
      value: 0.05,
      path: "/",
      injectedSecret: "nope",
    });
    expect(unexpectedField.success).toBe(false);
  });

  it("records samples, computes p75 Core Web Vitals, and pinpoints CLS layout shift & INP lag culprits", async () => {
    const now = Date.now();
    await recordWebVitalsPayload({
      metrics: [
        {
          name: "LCP",
          value: 1800,
          path: "/",
          attributionTarget: "section>img.hero-backdrop",
          attributionDetail: "resource: /images/hero.jpg",
          deviceType: "desktop",
          connectionType: "4g",
          navigationType: "navigate",
          viewportWidth: 1440,
          timestamp: now - 10_000,
        },
        {
          name: "CLS",
          value: 0.32,
          path: "/movies",
          attributionTarget: "div.movie-grid>a.card",
          attributionDetail: "largest-shift: 0.3200 @ 640ms",
          deviceType: "mobile",
          connectionType: "3g",
          navigationType: "navigate",
          viewportWidth: 390,
          timestamp: now - 8_000,
        },
        {
          name: "CLS",
          value: 0.28,
          path: "/movies",
          attributionTarget: "div.movie-grid>a.card",
          attributionDetail: "largest-shift: 0.2800 @ 580ms",
          deviceType: "mobile",
          connectionType: "4g",
          navigationType: "navigate",
          viewportWidth: 390,
          timestamp: now - 5_000,
        },
        {
          name: "INP",
          value: 620,
          path: "/search",
          attributionTarget: "input#global-search",
          attributionDetail: "keydown (processing 520ms)",
          deviceType: "mobile",
          connectionType: "4g",
          navigationType: "navigate",
          viewportWidth: 390,
          timestamp: now - 3_000,
        },
      ],
    });

    const summary = await getWebVitalsDashboardSummary({ windowHours: 24 });
    expect(summary.totalSamples).toBe(4);
    expect(summary.uniqueRoutes).toBe(3);
    expect(summary.metrics.LCP.p75).toBe(1800);
    expect(summary.metrics.LCP.status).toBe("good");
    expect(summary.metrics.CLS.p75).toBe(0.32);
    expect(summary.metrics.CLS.status).toBe("poor");
    expect(summary.metrics.INP.p75).toBe(620);
    expect(summary.metrics.INP.status).toBe("poor");

    // Culprits should surface the CLS shifting card and INP lagging search input first
    const clsCulprit = summary.culprits.find(
      (c) => c.metric === "CLS" && c.target === "div.movie-grid>a.card",
    );
    expect(clsCulprit).toBeDefined();
    expect(clsCulprit?.occurrences).toBe(2);
    expect(clsCulprit?.rating).toBe("poor");
    expect(clsCulprit?.hint.length).toBeGreaterThan(10);

    const inpCulprit = summary.culprits.find(
      (c) => c.metric === "INP" && c.target === "input#global-search",
    );
    expect(inpCulprit).toBeDefined();
    expect(inpCulprit?.p75Value).toBe(620);

    // Device filtering works accurately
    const mobileOnly = await getWebVitalsDashboardSummary({
      windowHours: 24,
      deviceType: "mobile",
    });
    expect(mobileOnly.totalSamples).toBe(3);
    expect(mobileOnly.metrics.LCP.count).toBe(0);
  });

  it("classifies Core Web Vitals thresholds accurately", () => {
    expect(computeWebVitalRating("LCP", 2400)).toBe("good");
    expect(computeWebVitalRating("LCP", 3200)).toBe("needs-improvement");
    expect(computeWebVitalRating("LCP", 4500)).toBe("poor");
    expect(computeWebVitalRating("CLS", 0.05)).toBe("good");
    expect(computeWebVitalRating("CLS", 0.18)).toBe("needs-improvement");
    expect(computeWebVitalRating("CLS", 0.31)).toBe("poor");
    expect(aggregateWebVitals([]).totalSamples).toBe(0);
  });
});

describe("Cloudflare Image Resizing helpers & fallback", () => {
  afterEach(() => {
    if (typeof window !== "undefined") {
      delete window.__MOVIESTREAM_CDN__;
    }
  });

  it("transforms movie cover URLs to /cdn-cgi/image with format=auto (WebP/AVIF) and responsive srcSet widths", () => {
    const localCover = "/images/poster-nightfall.jpg";
    const remoteCover = "https://image.tmdb.org/t/p/w780/poster.jpg";

    const cfLocal = toCloudflareImageUrl(localCover, {
      width: 360,
      quality: 80,
      format: "auto",
      enabled: true,
    });
    expect(cfLocal).toBe(
      "/cdn-cgi/image/width=360,quality=80,format=auto,fit=cover,metadata=none,onerror=redirect/images/poster-nightfall.jpg",
    );
    expect(stripCloudflareImagePrefix(cfLocal)).toBe(localCover);

    const responsive = buildResponsiveImageProps(remoteCover, "cover", { enabled: true });
    expect(responsive.src).toContain("/cdn-cgi/image/");
    expect(responsive.src).toContain("format=auto");
    expect(responsive.srcSet).toContain("240w");
    expect(responsive.srcSet).toContain("360w");
    expect(responsive.srcSet).toContain("480w");
    expect(responsive.srcSet).toContain("640w");
    expect(responsive.sizes).toContain("46vw");
    expect(stripCloudflareImagePrefix(responsive.src)).toBe(remoteCover);
  });

  it("leaves direct URLs intact when Cloudflare Image Resizing is disabled and skips private/data URLs", () => {
    const localCover = "/images/poster-nightfall.jpg";
    const disabled = buildResponsiveImageProps(localCover, "cover", { enabled: false });
    expect(disabled.src).toBe(localCover);
    expect(disabled.srcSet).toBeUndefined();

    expect(
      toCloudflareImageUrl("data:image/png;base64,AAAA", { width: 320, enabled: true }),
    ).toBe("data:image/png;base64,AAAA");
    expect(
      toCloudflareImageUrl("/api/mobile/auth", { width: 320, enabled: true }),
    ).toBe("/api/mobile/auth");
  });

  it("unwraps /cdn-cgi/image URLs back to direct origin URLs on image load error", () => {
    const img = document.createElement("img");
    const cfSrc =
      "/cdn-cgi/image/width=360,quality=80,format=auto,fit=cover,metadata=none,onerror=redirect/images/poster.jpg";
    img.setAttribute("src", cfSrc);
    img.setAttribute("srcset", `${cfSrc} 360w`);

    const applied = applyCdnImageFallback(img, ["/images/fallback.jpg"]);
    expect(applied).toBe(true);
    expect(img.getAttribute("src")).toBe("/images/poster.jpg");
    expect(img.getAttribute("srcset")).toBeNull();
  });
});

describe("cloudflare.json Image Resizing WebP/AVIF ruleset", () => {
  const raw = readFileSync(resolve(process.cwd(), "cloudflare.json"), "utf-8");
  const config = JSON.parse(raw) as {
    rules: Array<{
      id: string;
      expression: string;
      action_parameters: { cache: boolean };
    }>;
    image_resizing: {
      enabled: boolean;
      phase: string;
      endpoint_prefix: string;
      format_negotiation: {
        format: string;
        supported_formats: string[];
      };
      device_breakpoints: {
        mobile: { cover_width: number };
        tablet: { cover_width: number };
        desktop: { cover_width: number };
      };
      rules: Array<{
        id: string;
        enabled: boolean;
        action: string;
        expression: string;
        action_parameters: {
          uri: { path: { expression: string } };
        };
      }>;
    };
  };

  it("bypasses /api/vitals telemetry and caches /cdn-cgi/image/ resized movie covers", () => {
    expect(config.rules[0]?.expression).toContain('"/api/vitals"');
    const resizedCacheRule = config.rules.find(
      (r) => r.id === "cache-cloudflare-resized-cover-images",
    );
    expect(resizedCacheRule).toBeDefined();
    expect(resizedCacheRule?.action_parameters.cache).toBe(true);
    expect(resizedCacheRule?.expression).toContain('"/cdn-cgi/image/"');
  });

  it("defines Cloudflare Image Resizing transform rules for AVIF/WebP and mobile/tablet/desktop screen sizes", () => {
    expect(config.image_resizing.enabled).toBe(true);
    expect(config.image_resizing.phase).toBe("http_request_transform");
    expect(config.image_resizing.endpoint_prefix).toBe("/cdn-cgi/image");
    expect(config.image_resizing.format_negotiation.format).toBe("auto");
    expect(config.image_resizing.format_negotiation.supported_formats).toEqual(
      expect.arrayContaining(["avif", "webp"]),
    );

    expect(config.image_resizing.device_breakpoints.mobile.cover_width).toBeLessThan(
      config.image_resizing.device_breakpoints.tablet.cover_width,
    );
    expect(config.image_resizing.device_breakpoints.tablet.cover_width).toBeLessThan(
      config.image_resizing.device_breakpoints.desktop.cover_width,
    );

    expect(config.image_resizing.rules.length).toBeGreaterThanOrEqual(3);
    for (const rule of config.image_resizing.rules) {
      expect(rule.enabled).toBe(true);
      expect(rule.action).toBe("rewrite");
      expect(rule.action_parameters.uri.path.expression).toContain("/cdn-cgi/image/");
      expect(rule.action_parameters.uri.path.expression).toContain("format=auto");
    }
  });
});
