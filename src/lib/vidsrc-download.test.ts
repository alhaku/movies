import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalSupabaseClient } from "@/integrations/supabase/local-client";
import {
  isSafePublicHttpsMediaUrl,
  normalizeMovieTitleForMatch,
  resolveVidSrcMovieDownload,
  sealVidSrcDownloadTicket,
  unsealVidSrcDownloadTicket,
} from "./vidsrc-download.server";
import { clearVidSrcCaches, updateVidSrcConfig } from "./vidsrc.server";
import { handleVidSrcDownloadRequest } from "@/routes/api/vidsrc/download";

const TEST_DB_FILE = path.join("/tmp", "moviestream-vidsrc-download-test-db.json");

describe("VidSrc movie downloads security & resolution", () => {
  const originalDbFile = process.env["MOVIESTREAM_LOCAL_DB_FILE"];

  beforeEach(() => {
    process.env["MOVIESTREAM_LOCAL_DB_FILE"] = TEST_DB_FILE;
    if (fs.existsSync(TEST_DB_FILE)) fs.unlinkSync(TEST_DB_FILE);
    clearVidSrcCaches();
  });

  afterEach(() => {
    if (fs.existsSync(TEST_DB_FILE)) fs.unlinkSync(TEST_DB_FILE);
    if (originalDbFile === undefined) {
      delete process.env["MOVIESTREAM_LOCAL_DB_FILE"];
    } else {
      process.env["MOVIESTREAM_LOCAL_DB_FILE"] = originalDbFile;
    }
    clearVidSrcCaches();
  });

  it("blocks private, loopback, metadata, non-HTTPS, credentialed, and manifest URLs", () => {
    expect(isSafePublicHttpsMediaUrl("https://cdn.example.com/movies/inception-1080p.mp4")).toBe(true);
    expect(isSafePublicHttpsMediaUrl("http://cdn.example.com/movie.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("javascript:alert(1)")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://127.0.0.1/movie.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://localhost/movie.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://10.0.0.5/video.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://192.168.1.10/video.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://172.16.0.1/video.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://[::1]/video.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://[fe80::1]/video.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://user:pass@cdn.example.com/movie.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://cdn.example.com:8443/movie.mp4")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://cdn.example.com/master.m3u8")).toBe(false);
    expect(isSafePublicHttpsMediaUrl("https://cdn.example.com/stream.mpd")).toBe(false);
  });

  it("seals and verifies AES-256-GCM download tickets and rejects tampering or expiry", () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const ticket = sealVidSrcDownloadTicket({
      userId: "user-123",
      upstreamUrl: "https://cdn.example.com/video/iron-man-3.mp4",
      filename: "Iron Man 3 (2013) [1080p HD].mp4",
      source: "axis",
      qualityLabel: "1080p HD",
      tmdbId: 68721,
      imdbId: "tt1300854",
      exp,
    });

    const unsealed = unsealVidSrcDownloadTicket(ticket);
    expect(unsealed).not.toBeNull();
    expect(unsealed?.userId).toBe("user-123");
    expect(unsealed?.upstreamUrl).toBe("https://cdn.example.com/video/iron-man-3.mp4");
    expect(unsealed?.filename).toBe("Iron Man 3 (2013) [1080p HD].mp4");

    // Tampered ticket must fail authentication tag verification
    const parts = ticket.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]?.slice(0, -2)}AA`;
    expect(unsealVidSrcDownloadTicket(tampered)).toBeNull();

    // Expired ticket must be rejected
    const expired = sealVidSrcDownloadTicket({
      userId: "user-123",
      upstreamUrl: "https://cdn.example.com/video/iron-man-3.mp4",
      filename: "Iron Man 3.mp4",
      source: "axis",
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    expect(unsealVidSrcDownloadTicket(expired)).toBeNull();

    // Private upstream URL inside ticket must be rejected even if sealed
    const privateTicket = sealVidSrcDownloadTicket({
      userId: "user-123",
      upstreamUrl: "https://127.0.0.1/secret.mp4",
      filename: "secret.mp4",
      source: "backup",
      exp,
    });
    expect(unsealVidSrcDownloadTicket(privateTicket)).toBeNull();
  });

  it("normalizes movie titles consistently for matching", () => {
    expect(normalizeMovieTitleForMatch("Iron Man 3 (2013) 1080p HD")).toBe("iron man 3");
    expect(normalizeMovieTitleForMatch("Spider-Man: No Way Home")).toBe("spider man no way home");
  });

  it("rejects unauthenticated requests and tampered tickets on /api/vidsrc/download", async () => {
    const unauthRes = await handleVidSrcDownloadRequest(
      new Request("https://moviestream.app/api/vidsrc/download?id=tt1300854&title=Iron+Man+3"),
    );
    expect(unauthRes.status).toBe(401);

    const badTicketRes = await handleVidSrcDownloadRequest(
      new Request("https://moviestream.app/api/vidsrc/download?ticket=not.a.validticket"),
    );
    expect(badTicketRes.status).toBe(401);
  });

  it("enforces active premium subscription and admin downloadsEnabled toggle", async () => {
    const admin = createLocalSupabaseClient();
    const freeUserId = crypto.randomUUID();
    const premiumUserId = crypto.randomUUID();
    const movieId = crypto.randomUUID();

    await admin.from("profiles").insert([
      { id: freeUserId, email: "free@example.com", full_name: "Free User" },
      { id: premiumUserId, email: "vip@example.com", full_name: "VIP User" },
    ]);

    const paymentId = crypto.randomUUID();
    const planId = "00000000-0000-4000-8000-000000006001";
    const futureIso = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();

    await admin.from("payments").insert({
      id: paymentId,
      user_id: premiumUserId,
      plan_id: planId,
      amount_ugx: 12000,
      phone: "+256770000099",
      reference: `ref-vidsrc-dl-${paymentId.slice(0, 8)}`,
      status: "completed",
    });

    await admin.from("subscriptions").insert({
      id: crypto.randomUUID(),
      user_id: premiumUserId,
      plan_id: planId,
      plan_name: "Monthly",
      payment_id: paymentId,
      starts_at: new Date(Date.now() - 60_000).toISOString(),
      expires_at: futureIso,
    });

    await admin.from("movies").insert({
      id: movieId,
      slug: `vidsrc-dl-test-${movieId.slice(0, 8)}`,
      title: "VidSrc Download Test Movie",
      description: "Test",
      release_year: 2024,
      duration_minutes: 110,
      age_rating: "PG-13",
      rating: 8.2,
      poster_url: "/poster.jpg",
      backdrop_url: "/backdrop.jpg",
      tmdb_id: 9876543,
      published: true,
    });

    await admin.from("media_sources").insert({
      id: crypto.randomUUID(),
      movie_id: movieId,
      video_url: "https://cdn.example.com/vidsrc-dl-test-movie.mp4",
    });

    // Free user is denied with 403 PREMIUM_REQUIRED
    const freeRes = await resolveVidSrcMovieDownload({
      userId: freeUserId,
      tmdbId: 9876543,
      title: "VidSrc Download Test Movie",
      year: 2024,
    });
    expect(freeRes.ok).toBe(false);
    if (!freeRes.ok) {
      expect(freeRes.code).toBe("PREMIUM_REQUIRED");
      expect(freeRes.status).toBe(403);
    }

    // Premium user resolves signed catalog download URL
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": String(500 * 1024 * 1024) },
      }),
    );
    try {
      const vipRes = await resolveVidSrcMovieDownload({
        userId: premiumUserId,
        tmdbId: 9876543,
        title: "VidSrc Download Test Movie",
        year: 2024,
      });
      expect(vipRes).toEqual(
        expect.objectContaining({
          ok: true,
          source: "catalog",
        }),
      );
      if (vipRes.ok) {
        expect(vipRes.downloadUrl).toContain("/api/download?ticket=");
        expect(vipRes.downloadUrl).toContain("attachment=1");
        expect(vipRes.filename).toContain("VidSrc Download Test Movie (2024)");
      }
    } finally {
      fetchSpy.mockRestore();
    }

    // Admin disabling downloadsEnabled blocks subsequent downloads
    await updateVidSrcConfig({
      downloadsEnabled: false,
      updatedBy: "admin-user-1",
    });
    const disabledRes = await resolveVidSrcMovieDownload({
      userId: premiumUserId,
      tmdbId: 9876543,
      title: "VidSrc Download Test Movie",
    });
    expect(disabledRes.ok).toBe(false);
    if (!disabledRes.ok) {
      expect(disabledRes.code).toBe("DOWNLOADS_DISABLED");
      expect(disabledRes.status).toBe(403);
    }

    // Restore downloadsEnabled
    await updateVidSrcConfig({
      downloadsEnabled: true,
      updatedBy: "admin-user-1",
    });
  });
});
