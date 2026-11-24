import { createFileRoute } from "@tanstack/react-router";
import {
  ANDROID_APP_PACKAGE_NAME,
  DEFAULT_ANDROID_APP_NAME,
  isNewerAndroidVersion,
} from "@/lib/android-app-helpers";
import { getLatestPublishedAndroidRelease, toPublicAndroidRelease } from "@/lib/android-app.server";
import {
  buildWeakEtag,
  getCatalogCacheVersion,
  matchesIfNoneMatch,
} from "@/lib/cache.server";
import {
  getMobileRequestOrigin,
  mobileJson,
  mobileOptions,
} from "@/lib/mobile-auth.server";

function parseClientVersionCode(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

export const Route = createFileRoute("/api/mobile/app-update")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const clientVersionCode = parseClientVersionCode(url.searchParams.get("versionCode"));
        const origin = getMobileRequestOrigin(request);

        try {
          const latest = await getLatestPublishedAndroidRelease();

          const payload = latest
            ? (() => {
                const downloadUrl = `${origin}/api/app/download`;
                const downloadPageUrl = `${origin}/app`;
                const pub = toPublicAndroidRelease(latest, downloadUrl);
                return {
                  available: true,
                  updateAvailable: isNewerAndroidVersion(pub.versionCode, clientVersionCode),
                  packageName: ANDROID_APP_PACKAGE_NAME,
                  appName: pub.appName,
                  versionName: pub.versionName,
                  versionCode: pub.versionCode,
                  releaseDate: pub.releaseDate,
                  apkFileSize: pub.apkFileSize,
                  apkFileSizeFormatted: pub.apkFileSizeFormatted,
                  releaseNotes: pub.releaseNotes,
                  installationInstructions: pub.installationInstructions,
                  downloadUrl,
                  downloadPageUrl,
                  updatedAt: pub.updatedAt,
                };
              })()
            : {
                available: false,
                updateAvailable: false,
                packageName: ANDROID_APP_PACKAGE_NAME,
                appName: DEFAULT_ANDROID_APP_NAME,
                versionName: null,
                versionCode: 0,
                releaseDate: null,
                apkFileSize: 0,
                apkFileSizeFormatted: null,
                releaseNotes: "",
                installationInstructions: "",
                downloadUrl: null,
                downloadPageUrl: `${origin}/app`,
                updatedAt: null,
              };

          const json = JSON.stringify(payload);
          const etag = buildWeakEtag(json, getCatalogCacheVersion());
          const headers = new Headers(mobileJson({}, 200, request).headers);
          headers.set("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
          headers.set(
            "CDN-Cache-Control",
            "public, max-age=300, stale-while-revalidate=600, stale-if-error=3600",
          );
          headers.set(
            "Vercel-CDN-Cache-Control",
            "public, max-age=300, stale-while-revalidate=600, stale-if-error=3600",
          );
          headers.set("ETag", etag);
          headers.append("Vary", "Accept-Encoding");

          if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
            return new Response(null, { status: 304, headers });
          }

          return new Response(json, { status: 200, headers });
        } catch (err) {
          console.error("[/api/mobile/app-update] error:", err);
          return mobileJson(
            {
              available: false,
              updateAvailable: false,
              error: "Unable to check for Android app updates right now.",
            },
            503,
            request,
          );
        }
      },
    },
  },
});
