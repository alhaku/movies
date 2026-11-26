import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APK_ZIP_MAGIC_BYTES,
  buildApkDownloadFilename,
  computeDownloadAnalytics,
  detectDownloadPlatform,
  formatFileSize,
  hasValidApkMagicBytes,
  isNewerAndroidVersion,
  MAX_APK_FILE_SIZE_BYTES,
  sanitizeReleaseText,
  validateApkFilename,
  validateApkFileSize,
  validateVersionCode,
  validateVersionName,
  type AndroidApkDownloadRecord,
  type AndroidAppRelease,
} from "./android-app-helpers";
import {
  _resetAndroidAppSchemaStateForTests,
  ANDROID_APP_SETUP_SQL,
  createR2PresignedUrl,
  ensureAndroidAppSchema,
  ensureSupabaseApkBucket,
  getR2Config,
} from "./android-app.server";
import { applyResponseCachePolicy } from "@/server";

describe("Android APK validation & sanitization", () => {
  it("accepts only safe .apk filenames and rejects non-APK or traversal paths", () => {
    expect(validateApkFilename("MovieRoom-v2.1.0.apk")).toEqual({
      ok: true,
      sanitized: "MovieRoom-v2.1.0.apk",
    });
    expect(validateApkFilename("movie-room.APK").ok).toBe(true);
    expect(validateApkFilename("installer.exe").ok).toBe(false);
    expect(validateApkFilename("archive.zip").ok).toBe(false);
    expect(validateApkFilename("../evil.apk").ok).toBe(false);
    expect(validateApkFilename("sub/dir/app.apk").ok).toBe(false);
  });

  it("verifies ZIP/APK magic bytes (PK\\x03\\x04)", () => {
    const validApkHeader = new Uint8Array([...APK_ZIP_MAGIC_BYTES, 0x14, 0x00]);
    const fakeHtmlFile = new TextEncoder().encode("<html>not an apk</html>");
    const shortBytes = new Uint8Array([0x50, 0x4b]);

    expect(hasValidApkMagicBytes(validApkHeader)).toBe(true);
    expect(hasValidApkMagicBytes(validApkHeader.buffer)).toBe(true);
    expect(hasValidApkMagicBytes(fakeHtmlFile)).toBe(false);
    expect(hasValidApkMagicBytes(shortBytes)).toBe(false);
  });

  it("enforces APK file size bounds", () => {
    expect(validateApkFileSize(0).ok).toBe(false);
    expect(validateApkFileSize(256).ok).toBe(false);
    expect(validateApkFileSize(28 * 1024 * 1024).ok).toBe(true);
    expect(validateApkFileSize(MAX_APK_FILE_SIZE_BYTES + 1).ok).toBe(false);
    expect(formatFileSize(28_412_928)).toBe("27.1 MB");
  });

  it("validates version names, version codes, and upgrade comparison", () => {
    expect(validateVersionName("2.1.0")).toEqual({ ok: true, value: "2.1.0" });
    expect(validateVersionName("v2.1.0-beta.1")).toEqual({ ok: true, value: "2.1.0-beta.1" });
    expect(validateVersionName("not-a-version").ok).toBe(false);

    expect(validateVersionCode(3)).toEqual({ ok: true, value: 3 });
    expect(validateVersionCode(0).ok).toBe(false);
    expect(validateVersionCode(1.5).ok).toBe(false);

    expect(isNewerAndroidVersion(3, 2)).toBe(true);
    expect(isNewerAndroidVersion(2, 2)).toBe(false);
    expect(isNewerAndroidVersion(1, 2)).toBe(false);
  });

  it("sanitizes release notes by stripping scripts, HTML tags, and control chars", () => {
    const dirty = `<script>alert("xss")</script><b>What's new</b>\n• Faster streaming\u0000\n• Better offline downloads`;
    const clean = sanitizeReleaseText(dirty);
    expect(clean).not.toContain("<script>");
    expect(clean).not.toContain("<b>");
    expect(clean).not.toContain("alert");
    expect(clean).toContain("What's new");
    expect(clean).toContain("Faster streaming");
    expect(clean).toContain("Better offline downloads");
  });

  it("builds safe attachment filenames and detects platforms", () => {
    expect(buildApkDownloadFilename("Movie Stream", "2.1.0")).toBe("MovieStream-v2.1.0.apk");
    expect(buildApkDownloadFilename("Movie Room", "2.1.0")).toBe("MovieRoom-v2.1.0.apk");
    expect(detectDownloadPlatform("MovieStreamAndroid/2.1 (Linux; Android)")).toBe("android");
    expect(detectDownloadPlatform("MovieRoomAndroid/2.0 (Linux; Android)")).toBe("android");
    expect(detectDownloadPlatform("Mozilla/5.0 (Windows NT 10.0; Win64)")).toBe("desktop");
  });
});

describe("Android APK download analytics", () => {
  const now = new Date("2026-11-23T15:00:00Z");

  const releases: AndroidAppRelease[] = [
    {
      id: "rel-2",
      app_name: "Movie Room",
      version_name: "2.1.0",
      version_code: 3,
      apk_file_url: "",
      apk_storage_path: "releases/v2.1.0/app.apk",
      apk_storage_provider: "r2",
      apk_file_name: "MovieRoom-v2.1.0.apk",
      apk_file_size: 28_000_000,
      release_notes: "Latest release",
      release_date: "2026-11-23",
      installation_instructions: "",
      is_published: true,
      is_latest: true,
      created_at: "2026-11-23T08:00:00Z",
      updated_at: "2026-11-23T08:00:00Z",
    },
    {
      id: "rel-1",
      app_name: "Movie Room",
      version_name: "2.0.0",
      version_code: 2,
      apk_file_url: "",
      apk_storage_path: "releases/v2.0.0/app.apk",
      apk_storage_provider: "supabase",
      apk_file_name: "MovieRoom-v2.0.0.apk",
      apk_file_size: 26_000_000,
      release_notes: "Initial release",
      release_date: "2026-11-01",
      installation_instructions: "",
      is_published: true,
      is_latest: false,
      created_at: "2026-11-01T08:00:00Z",
      updated_at: "2026-11-01T08:00:00Z",
    },
  ];

  const downloads: AndroidApkDownloadRecord[] = [
    {
      id: "d1",
      release_id: "rel-2",
      version_name: "2.1.0",
      version_code: 3,
      user_agent: "Android",
      platform: "android",
      downloaded_at: "2026-11-23T10:00:00Z", // today
    },
    {
      id: "d2",
      release_id: "rel-2",
      version_name: "2.1.0",
      version_code: 3,
      user_agent: "Android",
      platform: "android",
      downloaded_at: "2026-11-20T12:00:00Z", // this week
    },
    {
      id: "d3",
      release_id: "rel-1",
      version_name: "2.0.0",
      version_code: 2,
      user_agent: "Android",
      platform: "android",
      downloaded_at: "2026-11-05T12:00:00Z", // this month
    },
    {
      id: "d4",
      release_id: "rel-1",
      version_name: "2.0.0",
      version_code: 2,
      user_agent: "Android",
      platform: "android",
      downloaded_at: "2026-09-10T12:00:00Z", // older than 30 days
    },
  ];

  it("computes accurate totals across time ranges and versions", () => {
    const stats = computeDownloadAnalytics(downloads, releases, now);
    expect(stats.totalDownloads).toBe(4);
    expect(stats.downloadsToday).toBe(1);
    expect(stats.downloadsThisWeek).toBe(2);
    expect(stats.downloadsThisMonth).toBe(3);
    expect(stats.latestReleaseStats).toEqual({
      releaseId: "rel-2",
      versionName: "2.1.0",
      versionCode: 3,
      downloads: 2,
      downloadsToday: 1,
      downloadsThisWeek: 2,
    });
    expect(stats.downloadsByVersion[0]).toMatchObject({
      versionName: "2.1.0",
      versionCode: 3,
      downloads: 2,
      isLatest: true,
    });
    expect(stats.downloadsByVersion[1]).toMatchObject({
      versionName: "2.0.0",
      versionCode: 2,
      downloads: 2,
    });
  });
});

describe("Cloudflare R2 SigV4 signing & Bunny CDN cache headers", () => {
  it("generates a valid AWS4-HMAC-SHA256 presigned R2 URL without leaking secret key", () => {
    const cfg = getR2Config({
      R2_ACCOUNT_ID: "acct12345",
      R2_ACCESS_KEY_ID: "AKIAEXAMPLE",
      R2_SECRET_ACCESS_KEY: "super-secret-r2-signing-key",
      R2_BUCKET_NAME: "movieroom-apks",
    });
    expect(cfg).not.toBeNull();

    const signedPut = createR2PresignedUrl({
      config: cfg!,
      method: "PUT",
      objectKey: "releases/v2.1.0/MovieRoom-v2.1.0.apk",
      expiresSeconds: 900,
      now: new Date("2026-11-23T12:00:00Z"),
    });

    const parsed = new URL(signedPut);
    expect(parsed.protocol).toBe("https:");
    expect(parsed.hostname).toBe("acct12345.r2.cloudflarestorage.com");
    expect(parsed.pathname).toBe("/movieroom-apks/releases/v2.1.0/MovieRoom-v2.1.0.apk");
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(parsed.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);
    expect(signedPut).not.toContain("super-secret-r2-signing-key");
  });

  it("enforces strict no-store CDN cache headers on /api/app/download and preview-heartbeat", () => {
    const dlReq = new Request("https://moviestream.uk/api/app/download");
    const dlRes = applyResponseCachePolicy(dlReq, new Response(null, { status: 302 }));
    expect(dlRes.headers.get("cache-control")).toContain("no-store");
    expect(dlRes.headers.get("cdn-cache-control")).toBe("no-store");

    const hbReq = new Request("https://moviestream.uk/api/mobile/preview-heartbeat", {
      method: "POST",
    });
    const hbRes = applyResponseCachePolicy(hbReq, new Response("{}", { status: 200 }));
    expect(hbRes.headers.get("cache-control")).toContain("no-store");
    expect(hbRes.headers.get("cdn-cache-control")).toBe("no-store");
  });
});

describe("Android App schema bootstrap resilience", () => {
  const originalDatabaseUrl = process.env["DATABASE_URL"];

  afterEach(() => {
    _resetAndroidAppSchemaStateForTests();
    vi.restoreAllMocks();
    if (originalDatabaseUrl === undefined) {
      delete process.env["DATABASE_URL"];
    } else {
      process.env["DATABASE_URL"] = originalDatabaseUrl;
    }
  });

  it("prefers Supabase REST without throwing or logging PostgresError when DATABASE_URL is invalid", async () => {
    _resetAndroidAppSchemaStateForTests();
    // Point DATABASE_URL to a closed local port so any PG attempt would fail immediately
    process.env["DATABASE_URL"] = "postgresql://postgres:wrongpass@127.0.0.1:1/postgres";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const first = await ensureAndroidAppSchema();
    const second = await ensureAndroidAppSchema();

    expect(first).toBe(false);
    expect(second).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("includes private android-apks storage bucket setup in ANDROID_APP_SETUP_SQL", () => {
    expect(ANDROID_APP_SETUP_SQL).toContain("storage.buckets");
    expect(ANDROID_APP_SETUP_SQL).toContain("'android-apks'");
  });

  it("returns structured failure when Supabase Storage is unavailable instead of caching a broken state", async () => {
    _resetAndroidAppSchemaStateForTests();
    const res = await ensureSupabaseApkBucket();
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });
});
