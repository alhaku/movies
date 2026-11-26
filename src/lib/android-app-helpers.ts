// Isomorphic validation, sanitization, and analytics helpers for Movie Stream Android APK releases.
// Safe to import in both browser components and server modules.

export const ANDROID_APP_PACKAGE_NAME = "com.moviestream.app";
export const DEFAULT_ANDROID_APP_NAME = "Movie Stream";
export const MAX_APK_FILE_SIZE_BYTES = 300 * 1024 * 1024; // 300 MB
export const MIN_APK_FILE_SIZE_BYTES = 1024; // 1 KB minimum valid APK archive
export const APK_MIME_TYPE = "application/vnd.android.package-archive";

/** Standard ZIP local file header signature shared by all valid Android APK packages (`PK\x03\x04`). */
export const APK_ZIP_MAGIC_BYTES = [0x50, 0x4b, 0x03, 0x04] as const;

export const DEFAULT_INSTALLATION_INSTRUCTIONS = [
  "1. Tap the Download for Android button to download the official Movie Stream APK file.",
  "2. Open the downloaded APK file from your browser downloads or your device Files app.",
  "3. If prompted, enable Install unknown apps for your browser or file manager in Android Settings.",
  "4. Tap Install and open Movie Stream once installation finishes.",
].join("\n");

export type AndroidAppRelease = {
  id: string;
  app_name: string;
  version_name: string;
  version_code: number;
  apk_file_url: string;
  apk_storage_path: string;
  apk_storage_provider: "r2" | "supabase" | "external";
  apk_file_name: string;
  apk_file_size: number;
  release_notes: string;
  release_date: string;
  installation_instructions: string;
  is_published: boolean;
  is_latest: boolean;
  created_at: string;
  updated_at: string;
};

export type PublicAndroidAppRelease = {
  id: string;
  packageName: string;
  appName: string;
  versionName: string;
  versionCode: number;
  apkFileSize: number;
  apkFileSizeFormatted: string;
  releaseNotes: string;
  releaseDate: string;
  installationInstructions: string;
  downloadUrl: string;
  updatedAt: string;
};

export type AndroidApkDownloadRecord = {
  id: string;
  release_id: string | null;
  version_name: string;
  version_code: number;
  user_agent: string;
  platform: string;
  downloaded_at: string;
};

export type VersionDownloadStat = {
  releaseId: string | null;
  versionName: string;
  versionCode: number;
  downloads: number;
  isPublished: boolean;
  isLatest: boolean;
};

export type AndroidDownloadAnalytics = {
  totalDownloads: number;
  downloadsToday: number;
  downloadsThisWeek: number;
  downloadsThisMonth: number;
  latestReleaseStats: {
    releaseId: string;
    versionName: string;
    versionCode: number;
    downloads: number;
    downloadsToday: number;
    downloadsThisWeek: number;
  } | null;
  downloadsByVersion: VersionDownloadStat[];
};

const SAFE_APK_FILENAME_RE = /^[a-zA-Z0-9._ -]+\.apk$/i;
const VERSION_NAME_RE = /^\d+\.\d+(?:\.\d+){0,2}(?:-[a-zA-Z0-9.-]{1,16})?$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validates that an uploaded file name has a strict `.apk` extension and no path traversal. */
export function validateApkFilename(filename: string): { ok: true; sanitized: string } | { ok: false; error: string } {
  const trimmed = filename.trim();
  if (!trimmed) {
    return { ok: false, error: "Please select an Android .apk file." };
  }
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return { ok: false, error: "Invalid APK file name. Path characters are not allowed." };
  }
  if (!trimmed.toLowerCase().endsWith(".apk")) {
    return { ok: false, error: "Only Android .apk files can be uploaded." };
  }
  if (trimmed.length > 160) {
    return { ok: false, error: "APK file name is too long (maximum 160 characters)." };
  }
  const normalized = trimmed.replace(/[^a-zA-Z0-9._ -]/g, "-");
  if (!SAFE_APK_FILENAME_RE.test(normalized)) {
    return { ok: false, error: "APK file name contains unsupported characters." };
  }
  return { ok: true, sanitized: normalized };
}

/** Validates APK file size bounds (must be non-empty and <= 300 MB). */
export function validateApkFileSize(sizeBytes: number): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: "APK file appears to be empty." };
  }
  if (sizeBytes < MIN_APK_FILE_SIZE_BYTES) {
    return { ok: false, error: "File is too small to be a valid Android APK package." };
  }
  if (sizeBytes > MAX_APK_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: `APK file exceeds the ${formatFileSize(MAX_APK_FILE_SIZE_BYTES)} maximum size limit.`,
    };
  }
  return { ok: true };
}

/** Verifies the first 4 bytes match the ZIP/APK signature (`PK\x03\x04`). */
export function hasValidApkMagicBytes(bytes: Uint8Array | ArrayBuffer): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.byteLength < 4) return false;
  return (
    view[0] === APK_ZIP_MAGIC_BYTES[0] &&
    view[1] === APK_ZIP_MAGIC_BYTES[1] &&
    view[2] === APK_ZIP_MAGIC_BYTES[2] &&
    view[3] === APK_ZIP_MAGIC_BYTES[3]
  );
}

/** Validates semantic/Android app version names like `1.0.0`, `2.1`, or `2.1.0-beta.1`. */
export function validateVersionName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/^v/i, "");
  if (!trimmed || trimmed.length > 32 || !VERSION_NAME_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Version must use numbers like 1.0.0 or 2.1.0.",
    };
  }
  return { ok: true, value: trimmed };
}

/** Validates positive integer Android versionCode values. */
export function validateVersionCode(raw: number): { ok: true; value: number } | { ok: false; error: string } {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 2_100_000_000) {
    return { ok: false, error: "Version code must be a whole number greater than 0." };
  }
  return { ok: true, value: num };
}

/** Validates YYYY-MM-DD release dates, falling back to today's ISO date when empty. */
export function normalizeReleaseDate(raw?: string | null): string {
  const trimmed = (raw ?? "").trim().slice(0, 10);
  if (ISO_DATE_RE.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) return trimmed;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Strips HTML tags, script/style blocks, and unsafe control characters from release notes
 * and installation instructions so stored copy is always clean plain text.
 */
export function sanitizeReleaseText(raw: string | null | undefined, maxLength = 4000): string {
  if (!raw) return "";
  const withoutScripts = raw
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "");
  // Keep tabs and newlines while removing non-printable control characters
  const cleaned = Array.from(withoutScripts)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join("")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  return cleaned.slice(0, maxLength);
}

/** Formats byte counts into readable MB / KB / GB labels. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  const decimals = idx === 0 ? 0 : idx === 1 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

/** Formats an ISO date string (`YYYY-MM-DD`) cleanly for display. */
export function formatReleaseDate(dateStr: string): string {
  const normalized = dateStr.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(normalized)) return dateStr;
  const d = new Date(`${normalized}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return normalized;
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Builds a clean download attachment filename such as `MovieStream-v2.1.0.apk`. */
export function buildApkDownloadFilename(appName: string, versionName: string): string {
  const safeApp = (appName || DEFAULT_ANDROID_APP_NAME)
    .replace(/[^a-zA-Z0-9]+/g, "")
    .slice(0, 32) || "MovieStream";
  const safeVer = versionName.replace(/[^a-zA-Z0-9.-]+/g, "").slice(0, 24) || "latest";
  return `${safeApp}-v${safeVer}.apk`;
}

/** Returns true strictly when the published server release has a higher Android versionCode. */
export function isNewerAndroidVersion(latestVersionCode: number, clientVersionCode: number): boolean {
  if (!Number.isInteger(latestVersionCode) || latestVersionCode < 1) return false;
  if (!Number.isInteger(clientVersionCode) || clientVersionCode < 0) return true;
  return latestVersionCode > clientVersionCode;
}

/** Detects whether a request came from an Android device based on User-Agent. */
export function detectDownloadPlatform(userAgent: string | null | undefined): "android" | "ios" | "desktop" | "other" {
  const ua = (userAgent ?? "").toLowerCase();
  if (!ua) return "other";
  if (ua.includes("android") || ua.includes("moviestreamandroid") || ua.includes("movieroomandroid")) {
    return "android";
  }
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ios")) return "ios";
  if (ua.includes("windows") || ua.includes("macintosh") || ua.includes("linux") || ua.includes("x11")) {
    return "desktop";
  }
  return "other";
}

/**
 * Aggregates real APK download request analytics across time windows and app versions.
 * Counts confirmed download requests served by the backend (distinct from device installations).
 */
export function computeDownloadAnalytics(
  downloads: AndroidApkDownloadRecord[],
  releases: AndroidAppRelease[],
  now: Date = new Date(),
): AndroidDownloadAnalytics {
  const nowMs = now.getTime();
  const startOfTodayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const weekCutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const monthCutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000;

  let totalDownloads = 0;
  let downloadsToday = 0;
  let downloadsThisWeek = 0;
  let downloadsThisMonth = 0;

  const byKey = new Map<string, VersionDownloadStat>();
  const releaseById = new Map<string, AndroidAppRelease>();

  for (const rel of releases) {
    releaseById.set(rel.id, rel);
    const key = `${rel.version_code}:${rel.version_name}`;
    byKey.set(key, {
      releaseId: rel.id,
      versionName: rel.version_name,
      versionCode: rel.version_code,
      downloads: 0,
      isPublished: rel.is_published,
      isLatest: rel.is_latest,
    });
  }

  const latestPublished =
    releases.find((r) => r.is_published && r.is_latest) ??
    releases
      .filter((r) => r.is_published)
      .sort((a, b) => b.version_code - a.version_code)[0] ??
    null;

  let latestTotal = 0;
  let latestToday = 0;
  let latestWeek = 0;

  for (const dl of downloads) {
    totalDownloads++;
    const ts = new Date(dl.downloaded_at).getTime();
    const isToday = Number.isFinite(ts) && ts >= startOfTodayUtc;
    const isWeek = Number.isFinite(ts) && ts >= weekCutoffMs;
    const isMonth = Number.isFinite(ts) && ts >= monthCutoffMs;

    if (isToday) downloadsToday++;
    if (isWeek) downloadsThisWeek++;
    if (isMonth) downloadsThisMonth++;

    const linkedRelease = dl.release_id ? releaseById.get(dl.release_id) : undefined;
    const verCode = linkedRelease?.version_code ?? dl.version_code;
    const verName = linkedRelease?.version_name ?? dl.version_name;
    const key = `${verCode}:${verName}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.downloads++;
    } else {
      byKey.set(key, {
        releaseId: dl.release_id,
        versionName: verName,
        versionCode: verCode,
        downloads: 1,
        isPublished: linkedRelease?.is_published ?? false,
        isLatest: linkedRelease?.is_latest ?? false,
      });
    }

    if (
      latestPublished &&
      (dl.release_id === latestPublished.id ||
        (dl.version_code === latestPublished.version_code &&
          dl.version_name === latestPublished.version_name))
    ) {
      latestTotal++;
      if (isToday) latestToday++;
      if (isWeek) latestWeek++;
    }
  }

  const downloadsByVersion = Array.from(byKey.values()).sort(
    (a, b) => b.versionCode - a.versionCode || b.downloads - a.downloads,
  );

  return {
    totalDownloads,
    downloadsToday,
    downloadsThisWeek,
    downloadsThisMonth,
    latestReleaseStats: latestPublished
      ? {
          releaseId: latestPublished.id,
          versionName: latestPublished.version_name,
          versionCode: latestPublished.version_code,
          downloads: latestTotal,
          downloadsToday: latestToday,
          downloadsThisWeek: latestWeek,
        }
      : null,
    downloadsByVersion,
  };
}
