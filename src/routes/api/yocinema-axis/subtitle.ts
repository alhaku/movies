// Server-side SRT-to-WebVTT subtitle proxy for YoCinema Axis captions.
// Validates URL strictly against documented HTTPS subtitle/media hosts to prevent SSRF.
import { createFileRoute } from "@tanstack/react-router";
import { isAllowedAxisMediaUrl, srtToVtt } from "@/lib/yocinema-axis.server";

async function handleSubtitle(request: Request): Promise<Response> {
  const u = new URL(request.url);
  const rawUrl = u.searchParams.get("url")?.trim() ?? "";

  if (!rawUrl || !isAllowedAxisMediaUrl(rawUrl)) {
    return new Response("Invalid subtitle source", {
      status: 400,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  try {
    const init: RequestInit = {
      method: "GET",
      redirect: "follow",
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(15_000);
    }
    const res = await fetch(rawUrl, init);

    if (!res.ok) {
      return new Response("Subtitle unavailable", {
        status: res.status === 410 ? 410 : 502,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    // Cap subtitle payload to 4 MB to avoid memory exhaustion
    const contentLength = Number(res.headers.get("content-length") ?? "0");
    if (contentLength > 4 * 1024 * 1024) {
      await res.body?.cancel().catch(() => {});
      return new Response("Subtitle file too large", { status: 413 });
    }

    const rawText = await res.text();
    if (rawText.length > 4 * 1024 * 1024) {
      return new Response("Subtitle file too large", { status: 413 });
    }

    const trimmed = rawText.trimStart();
    const vtt = trimmed.startsWith("WEBVTT") ? rawText : srtToVtt(rawText);

    return new Response(request.method === "HEAD" ? null : vtt, {
      status: 200,
      headers: {
        "content-type": "text/vtt; charset=utf-8",
        "cache-control": "private, max-age=1800",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("Subtitle unavailable", {
      status: 502,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
}

export const Route = createFileRoute("/api/yocinema-axis/subtitle")({
  server: {
    handlers: {
      GET: async ({ request }) => handleSubtitle(request),
      HEAD: async ({ request }) => handleSubtitle(request),
    },
  },
});
