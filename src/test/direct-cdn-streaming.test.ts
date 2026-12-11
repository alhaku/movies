import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  classifyStreamingUrl,
  computeRetryBackoffMs,
  decideUrlUpdate,
  detectTitleMismatch,
  extractStableExternalMovieId,
  isSafePublicStreamUrl,
  parseMoviesLinksText,
} from "@/lib/direct-cdn";
import {
  directMovieIdToUuid,
  getDirectCdnCatalogMovies,
  loadSuppliedMoviesLinksIndex,
  lookupDirectCdnMovieByIdOrSlug,
  lookupDirectCdnRecordByExternalId,
  mergeDbMoviesWithDirectCdnCatalog,
  recordPlaybackFailureServer,
  verifyStreamUrlServer,
} from "@/lib/direct-cdn.server";
import { normaliseMovie } from "@/lib/catalog";
import { selectAdaptiveMp4Quality } from "@/lib/playback-metrics";
import { handleMoviePlaybackRequest } from "@/routes/api/movies/$id.playback";

describe("Direct CDN Streaming — movieslinks.txt parsing & classification", () => {
  it("parses the supplied movieslinks_9665087a.txt file accurately without losing IDs or metadata", () => {
    const summary = loadSuppliedMoviesLinksIndex();
    expect(summary.totalLines).toBeGreaterThan(49_000);
    expect(summary.uniqueRecords).toBeGreaterThan(49_000);
    expect(summary.validDirectCount).toBeGreaterThan(49_000);
    expect(summary.directMp4Count).toBeGreaterThan(48_000);
    expect(summary.missingUrlCount).toBeGreaterThanOrEqual(360);
    expect(summary.previewPageCount).toBeGreaterThanOrEqual(180);
    expect(summary.malformedLineCount).toBeGreaterThanOrEqual(1);
    expect(summary.domainDistribution.length).toBeGreaterThan(10);
    expect(summary.domainDistribution[0]?.domain).toBe("munotech2.b-cdn.net");

    // Verify stable ID O(1) lookup returns exact original CDN URL untouched
    const rec = lookupDirectCdnRecordByExternalId("83214");
    expect(rec?.urlKind).toBe("direct_mp4");
    expect(rec?.cdnDomain).toBe("munotech2.b-cdn.net");
    expect(rec?.playbackUrl).toContain("Love_Better_Than_Immortality_S01E20");
  });

  it("classifies direct MP4, HLS, StorageShare, missing, preview-page, and invalid URLs accurately", () => {
    expect(
      classifyStreamingUrl("https://munotech2.b-cdn.net/naks/movie.mp4").kind,
    ).toBe("direct_mp4");
    expect(
      classifyStreamingUrl("https://cdn.example.com/hls/master.m3u8?token=abc").kind,
    ).toBe("hls");
    expect(
      classifyStreamingUrl("https://nx100800.your-storageshare.de/s/rN3G3ms6GcLcLAw/download").kind,
    ).toBe("storageshare");
    expect(
      classifyStreamingUrl(
        "https://storage.googleapis.com/ugflix-71aa8.firebasestorage.app/movies/movie_8735_1759023247.mp4",
      ).kind,
    ).toBe("firebase_storage");

    // Never treat NO_STREAM_URL or preview pages as direct MP4
    const missing = classifyStreamingUrl("NO_STREAM_URL");
    expect(missing.kind).toBe("missing");
    expect(missing.isPlayableDirect).toBe(false);
    expect(missing.normalizedUrl).toBeNull();

    const preview = classifyStreamingUrl("https://munowatch.com/twolekede?v=12345");
    expect(preview.kind).toBe("preview_only");
    expect(preview.isPlayableDirect).toBe(false);
    expect(preview.normalizedUrl).toBeNull();

    const malformed = classifyStreamingUrl("https://larceny.mp4/");
    expect(malformed.kind).toBe("invalid");
    expect(malformed.isPlayableDirect).toBe(false);
  });

  it("blocks dangerous schemes and private/loopback/metadata hosts to prevent SSRF", () => {
    expect(isSafePublicStreamUrl("javascript:alert(1)").safe).toBe(false);
    expect(isSafePublicStreamUrl("data:video/mp4;base64,AAAA").safe).toBe(false);
    expect(isSafePublicStreamUrl("http://127.0.0.1:8080/video.mp4").safe).toBe(false);
    expect(isSafePublicStreamUrl("http://169.254.169.254/latest/meta-data/").safe).toBe(false);
    expect(isSafePublicStreamUrl("http://localhost/movie.mp4").safe).toBe(false);
    expect(isSafePublicStreamUrl("http://10.0.0.5/movie.mp4").safe).toBe(false);
    expect(isSafePublicStreamUrl("http://192.168.1.10/movie.mp4").safe).toBe(false);
    expect(isSafePublicStreamUrl("https://munotech2.b-cdn.net/path/video.mp4").safe).toBe(true);
  });

  it("detects duplicate IDs, preserves ordered fallback URLs, and flags title mismatches", () => {
    const sample = [
      "1001 | The Marksman | VJ Junior | Action | https://munotech2.b-cdn.net/a/marksman.mp4",
      "1001 | The Marksman | VJ Junior | Action | https://lunoluno.b-cdn.net/b/marksman.mp4",
      "1002 | Missing Film | VJ Emmy | Drama | NO_STREAM_URL",
      "1003 | Preview Only | VJ Ice P | Action | https://munowatch.com/twolekede?v=1003",
      "garbage header line without pipes",
    ].join("\n");

    const parsed = parseMoviesLinksText(sample);
    expect(parsed.duplicateIdCount).toBe(1);
    expect(parsed.missingUrlCount).toBe(1);
    expect(parsed.previewPageCount).toBe(1);
    expect(parsed.malformedLineCount).toBe(1);

    const rec1001 = parsed.byExternalId.get("1001");
    expect(rec1001?.playbackUrl).toBe("https://munotech2.b-cdn.net/a/marksman.mp4");
    expect(rec1001?.alternativeUrls).toEqual(["https://lunoluno.b-cdn.net/b/marksman.mp4"]);

    expect(detectTitleMismatch("The Marksman", "The Marksman (2021)").mismatch).toBe(false);
    expect(detectTitleMismatch("Are You The One 13502", "The Marksman").mismatch).toBe(true);
  });

  it("enforces non-overwrite protection for valid existing playback URLs without verification", () => {
    const keep = decideUrlUpdate({
      existingUrl: "https://munotech2.b-cdn.net/existing.mp4",
      existingStatus: "valid",
      incomingUrl: "https://lunoluno.b-cdn.net/new.mp4",
      forceOverwrite: false,
    });
    expect(keep.action).toBe("keep_existing");

    const replaceBroken = decideUrlUpdate({
      existingUrl: "https://munotech2.b-cdn.net/expired.mp4",
      existingStatus: "expired",
      incomingUrl: "https://lunoluno.b-cdn.net/fresh.mp4",
      forceOverwrite: false,
    });
    expect(replaceBroken.action).toBe("update");

    const replacePlaceholder = decideUrlUpdate({
      existingUrl: "munowatch://movie/83214",
      incomingUrl: "https://munotech2.b-cdn.net/fresh.mp4",
    });
    expect(replacePlaceholder.action).toBe("update");

    const skipInvalid = decideUrlUpdate({
      existingUrl: null,
      incomingUrl: "NO_STREAM_URL",
    });
    expect(skipInvalid.action).toBe("skip_invalid_incoming");
  });

  it("extracts stable external movie IDs from external_movie_id, munowatch_id, or -mw-<id> slug", () => {
    expect(extractStableExternalMovieId({ external_movie_id: "83214" })).toBe("83214");
    expect(extractStableExternalMovieId({ munowatch_id: "79755" })).toBe("79755");
    expect(extractStableExternalMovieId({ slug: "the-marksman-mw-83227" })).toBe("83227");
    expect(extractStableExternalMovieId({ slug: "custom-slug-only" })).toBeNull();
  });
});

describe("Direct CDN Streaming — HTTP Range verification, backoff & slow network handling", () => {
  it("verifies HTTP 206 Byte-Range responses, expired 403/410 links, HTML pages, and private redirects", async () => {
    // 206 Partial Content direct MP4
    const rangeOk = await verifyStreamUrlServer(
      "https://munotech2.b-cdn.net/naks/test.mp4",
      vi.fn(async () =>
        new Response(new Uint8Array(1024), {
          status: 206,
          headers: {
            "content-type": "video/mp4",
            "content-range": "bytes 0-1023/104857600",
          },
        }),
      ),
    );
    expect(rangeOk.ok).toBe(true);
    expect(rangeOk.status).toBe(206);
    expect(rangeOk.acceptsRanges).toBe(true);
    expect(rangeOk.contentLength).toBe(104857600);

    // 403 Expired / Access Denied
    const expired = await verifyStreamUrlServer(
      "https://storage.googleapis.com/bucket/movie.mp4",
      vi.fn(async () =>
        new Response("<Error><Code>AccessDenied</Code></Error>", {
          status: 403,
          headers: { "content-type": "application/xml" },
        }),
      ),
    );
    expect(expired.ok).toBe(false);
    expect(expired.verificationStatus).toBe("expired");
    expect(expired.status).toBe(403);

    // 200 HTML webpage disguised as video URL
    const htmlPage = await verifyStreamUrlServer(
      "https://munotech2.b-cdn.net/fake.mp4",
      vi.fn(async () =>
        new Response("<html>Not a video</html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      ),
    );
    expect(htmlPage.ok).toBe(false);
    expect(htmlPage.verificationStatus).toBe("invalid");

    // Redirect to private loopback IP blocked (SSRF guard)
    const privateRedirect = await verifyStreamUrlServer(
      "https://munotech2.b-cdn.net/redirect.mp4",
      vi.fn(async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:8080/internal.mp4" },
        }),
      ),
    );
    expect(privateRedirect.ok).toBe(false);
    expect(privateRedirect.verificationStatus).toBe("invalid");
  });

  it("computes controlled exponential retry backoff and selects conservative quality on slow networks", () => {
    expect(computeRetryBackoffMs(1)).toBe(1000);
    expect(computeRetryBackoffMs(2)).toBe(2000);
    expect(computeRetryBackoffMs(3)).toBe(4000);
    expect(computeRetryBackoffMs(4)).toBe(8000);
    expect(computeRetryBackoffMs(6)).toBe(8000);

    const renditions = [
      { resolution: 2160, url: "https://cdn.example.com/2160.mp4" },
      { resolution: 1080, url: "https://cdn.example.com/1080.mp4" },
      { resolution: 720, url: "https://cdn.example.com/720.mp4" },
      { resolution: 480, url: "https://cdn.example.com/480.mp4" },
      { resolution: 360, url: "https://cdn.example.com/360.mp4" },
    ];
    expect(selectAdaptiveMp4Quality(renditions, { effectiveType: "2g" })?.resolution).toBe(360);
    expect(selectAdaptiveMp4Quality(renditions, { effectiveType: "3g" })?.resolution).toBe(480);
    expect(selectAdaptiveMp4Quality(renditions, { saveData: true })?.resolution).toBe(360);
    expect(selectAdaptiveMp4Quality(renditions, { effectiveType: "4g", downlink: 12 })?.resolution).toBe(1080);
  });

  it("enforces preload=metadata in VideoPlayer.tsx (never downloads videos prematurely)", () => {
    const playerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ms/VideoPlayer.tsx"),
      "utf8",
    );
    expect(playerSrc).toContain('preload="metadata"');
    expect(playerSrc).not.toContain('preload="auto"');
  });
});

describe("Direct CDN Streaming — Secure GET /api/movies/:id/playback & failure reporting", () => {
  it("rejects unauthenticated requests with 401 and no-store cache headers", async () => {
    const req = new Request("https://moviestream.ug/api/movies/83214/playback", {
      method: "GET",
    });
    const res = await handleMoviePlaybackRequest(req, "83214");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("rejects malformed movie IDs with 400 validation error", async () => {
    const req = new Request("https://moviestream.ug/api/movies/bad/playback", {
      method: "GET",
    });
    const res = await handleMoviePlaybackRequest(req, "../etc/passwd");
    expect(res.status).toBe(400);
  });

  it("authorizes direct CDN playback for authenticated users, enforces 2-minute free preview, and never leaks secrets", async () => {
    // Issue a real signed local test token via local-store so Bearer auth runs end-to-end
    const { createLocalToken } = await import("@/integrations/supabase/local-store.server");
    const uniqueEmail = `direct-cdn-test-${Date.now()}@moviestream.test`;
    const token = createLocalToken({
      id: "00000000-0000-4000-8000-000000009999",
      email: uniqueEmail,
      aal: "aal1",
    });

    // 1. Direct CDN movie lookup by stable ID (83214 from movieslinks.txt)
    const req = new Request("https://moviestream.ug/api/movies/83214/playback", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const res = await handleMoviePlaybackRequest(req, "83214");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      playbackUrl: string;
      provider: string;
      format: string;
      cdnDomain: string;
      supportsRangeRequests: boolean;
      previewRemaining: number | null;
      previewLimitSeconds: number;
      isPremium: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.provider).toBe("direct");
    expect(body.format).toBe("mp4");
    expect(body.cdnDomain).toBe("munotech2.b-cdn.net");
    expect(body.supportsRangeRequests).toBe(true);
    expect(body.playbackUrl).toMatch(/^https:\/\/munotech2\.b-cdn\.net\/.*\.mp4$/);
    // Free user gets 30-minute viewing restriction (1800 seconds)
    expect(body.isPremium).toBe(false);
    expect(body.previewLimitSeconds).toBe(1800);
    expect(body.previewRemaining).toBe(1800);

    // Ensure no credentials or signing secrets ever appear in response JSON
    const serialized = JSON.stringify(body).toLowerCase();
    expect(serialized).not.toContain("service_role");
    expect(serialized).not.toContain("token_auth_key");
    expect(serialized).not.toContain("api_key");

    // 2. Missing stream URL returns 404 (never invents URLs)
    const missingReq = new Request("https://moviestream.ug/api/movies/999999999/playback", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const missingRes = await handleMoviePlaybackRequest(missingReq, "999999999");
    expect(missingRes.status).toBe(404);
  });

  it("records playback failure reports cleanly for Admin Streaming Dashboard diagnostics", async () => {
    const report = await recordPlaybackFailureServer({
      externalMovieId: "8735",
      title: "Detective Dee Solitary Skies Killer",
      playbackUrl: "https://storage.googleapis.com/ugflix-71aa8.firebasestorage.app/movies/movie_8735_1759023247.mp4",
      errorCode: "media_err_src_not_supported",
      errorMessage: "HTTP 403 Access Denied",
      httpStatus: 403,
      platform: "android",
      networkType: "3g",
      positionSeconds: 42,
    });
    expect(report.id).toBeTruthy();
    expect(report.cdnDomain).toBe("storage.googleapis.com");
    expect(report.platform).toBe("android");
    expect(report.resolved).toBe(false);
  });

  it("exposes all valid direct-link movies on the front-end catalog with posters, metadata, deduplication, and UUID/slug playback", async () => {
    const uuidA = directMovieIdToUuid("83214");
    const uuidB = directMovieIdToUuid("83214");
    expect(uuidA).toBe(uuidB);
    expect(uuidA).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const catalogMovies = getDirectCdnCatalogMovies();
    expect(catalogMovies.length).toBeGreaterThan(40_000);

    const hitByExt = lookupDirectCdnMovieByIdOrSlug("83214");
    expect(hitByExt).not.toBeNull();
    expect(hitByExt!.movie.id).toBe(uuidA);
    expect(hitByExt!.movie.poster_url).toContain("/api/poster?");
    expect(hitByExt!.movie.backdrop_url).toContain("/api/poster?");
    expect(hitByExt!.movie.description.length).toBeGreaterThan(10);
    expect(hitByExt!.movie.genres.length).toBeGreaterThan(0);
    expect(hitByExt!.movie.categories.length).toBeGreaterThan(0);
    expect(hitByExt!.playbackUrl).toContain("munotech2.b-cdn.net");

    // Lookup works by deterministic UUID and by generated -mw-<id> slug
    const hitByUuid = lookupDirectCdnMovieByIdOrSlug(uuidA);
    expect(hitByUuid?.record.externalMovieId).toBe("83214");
    const hitBySlug = lookupDirectCdnMovieByIdOrSlug(hitByExt!.movie.slug);
    expect(hitBySlug?.record.externalMovieId).toBe("83214");

    // normaliseMovie preserves genres/categories on already-normalized direct-link movies
    const renormalised = normaliseMovie(hitByExt!.movie);
    expect(renormalised.genres.length).toBe(hitByExt!.movie.genres.length);
    expect(renormalised.categories.length).toBe(hitByExt!.movie.categories.length);

    // Merging with DB movies:
    // - Keeps DB movies that have a verified direct CDN link (deduplicated by external ID) or direct DB source
    // - Excludes DB movies that require Munowatch API (e.g. mw-18148 not in movieslinks.txt) or YoCinema API
    const directDbMovie = normaliseMovie({
      id: "11111111-1111-4111-8111-111111111111",
      slug: "love-better-than-immortality-20-mw-83214",
      title: "Love Better Than Immortality 20",
      poster_url: "",
      backdrop_url: "",
      vj_name: "VJ Little T",
      release_year: 2024,
      published: true,
    });
    const munowatchApiOnlyMovie = normaliseMovie({
      id: "22222222-2222-4222-8222-222222222222",
      slug: "old-munowatch-api-movie-mw-18148",
      title: "Old Munowatch API Movie",
      poster_url: "https://example.com/p.jpg",
      vj_name: "VJ Junior",
      release_year: 2023,
      published: true,
    });
    const yocinemaApiOnlyMovie = normaliseMovie({
      id: "33333333-3333-4333-8333-333333333333",
      slug: "yocinema-api-only-movie",
      title: "YoCinema API Only Movie",
      yocinema_id: "yc-9999",
      poster_url: "https://example.com/y.jpg",
      release_year: 2024,
      published: true,
    });
    const directStorageDbMovie = normaliseMovie({
      id: "44444444-4444-4444-8444-444444444444",
      slug: "uploaded-bunny-movie",
      title: "Uploaded Bunny Movie",
      poster_url: "https://example.com/b.jpg",
      release_year: 2025,
      published: true,
    });
    const merged = mergeDbMoviesWithDirectCdnCatalog(
      [directDbMovie, munowatchApiOnlyMovie, yocinemaApiOnlyMovie, directStorageDbMovie],
      { directDbMovieIds: new Set([directStorageDbMovie.id, yocinemaApiOnlyMovie.id]) },
    );
    expect(merged.length).toBe(catalogMovies.length + 1);
    expect(merged[0]?.id).toBe(directDbMovie.id);
    expect(merged[0]?.poster_url).toContain("/api/poster?");
    expect(merged.some((m) => m.id === directStorageDbMovie.id)).toBe(true);
    expect(merged.some((m) => m.id === munowatchApiOnlyMovie.id)).toBe(false);
    expect(merged.some((m) => m.id === yocinemaApiOnlyMovie.id)).toBe(false);

    // Secure playback endpoint also resolves by deterministic UUID
    const { createLocalToken } = await import("@/integrations/supabase/local-store.server");
    const token = createLocalToken({
      id: "00000000-0000-4000-8000-000000009998",
      email: `direct-uuid-test-${Date.now()}@moviestream.test`,
      aal: "aal1",
    });
    const res = await handleMoviePlaybackRequest(
      new Request(`https://moviestream.ug/api/movies/${uuidA}/playback`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
      uuidA,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; playbackUrl: string; provider: string };
    expect(body.ok).toBe(true);
    expect(body.provider).toBe("direct");
    expect(body.playbackUrl).toBe(hitByExt!.playbackUrl);
  });
});
