import { createFileRoute } from "@tanstack/react-router";
import {
  getLatestPublishedAndroidRelease,
  getPublishedAndroidReleaseById,
  recordApkDownloadRequest,
  resolvePublishedApkDownloadUrl,
} from "@/lib/android-app.server";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
  "CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
};

async function handleApkDownload(request: Request, isHead: boolean): Promise<Response> {
  try {
    const url = new URL(request.url);
    const releaseId = url.searchParams.get("releaseId")?.trim() ?? "";
    if (releaseId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(releaseId)) {
      return new Response(JSON.stringify({ error: "Invalid releaseId parameter." }), {
        status: 400,
        headers: {
          "Content-Type": "application/json",
          ...NO_STORE_HEADERS,
        },
      });
    }

    // Strictly fetch published releases only; unpublished drafts are never accessible
    const release = releaseId
      ? await getPublishedAndroidReleaseById(releaseId)
      : await getLatestPublishedAndroidRelease();

    if (!release || !release.is_published) {
      return new Response(
        JSON.stringify({ error: "No published Android APK release is currently available." }),
        {
          status: 404,
          headers: {
            "Content-Type": "application/json",
            ...NO_STORE_HEADERS,
          },
        },
      );
    }

    const { downloadUrl, filename } = await resolvePublishedApkDownloadUrl(release);

    // Record confirmed download requests on GET (ignore HEAD probes)
    if (!isHead) {
      await recordApkDownloadRequest(release, request);
    }

    const headers = new Headers(NO_STORE_HEADERS);
    headers.set("Location", downloadUrl);
    headers.set("Content-Disposition", `attachment; filename="${filename}"`);
    headers.set("X-MovieRoom-Version", release.version_name);
    headers.set("X-MovieRoom-Version-Code", String(release.version_code));
    headers.set("X-Content-Type-Options", "nosniff");

    return new Response(null, { status: 302, headers });
  } catch (err) {
    console.error("[/api/app/download] error:", err);
    return new Response(
      JSON.stringify({
        error: "Could not prepare the Android APK download right now. Please try again shortly.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          ...NO_STORE_HEADERS,
        },
      },
    );
  }
}

export const Route = createFileRoute("/api/app/download")({
  server: {
    handlers: {
      GET: async ({ request }) => handleApkDownload(request, false),
      HEAD: async ({ request }) => handleApkDownload(request, true),
    },
  },
});
