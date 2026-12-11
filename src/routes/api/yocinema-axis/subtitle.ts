import { createFileRoute } from "@tanstack/react-router";
import { AXIS_NON_TRANSLATED_ENABLED, HIDE_ALL_PUBLIC_CATALOG } from "@/lib/catalog";
import { isAllowedAxisMediaUrl, srtToVtt } from "@/lib/yocinema-axis.server";

async function handleSubtitleRequest(request: Request, headOnly: boolean): Promise<Response> {
  if (HIDE_ALL_PUBLIC_CATALOG || !AXIS_NON_TRANSLATED_ENABLED) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: "Non-Translated subtitle service is disabled.",
        code: "API_DISCONNECTED",
      }),
      {
        status: 410,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      },
    );
  }

  const reqUrl = new URL(request.url);
  const rawTarget = reqUrl.searchParams.get("url")?.trim() ?? "";
  if (!rawTarget || !isAllowedAxisMediaUrl(rawTarget)) {
    return new Response("Invalid subtitle URL", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (headOnly) {
    return new Response(null, {
      status: 200,
      headers: {
        "content-type": "text/vtt; charset=utf-8",
        "cache-control": "public, max-age=1800",
        "x-content-type-options": "nosniff",
      },
    });
  }

  try {
    const upstream = await fetch(rawTarget, {
      method: "GET",
      headers: { Accept: "text/plain, text/vtt, application/x-subrip, */*" },
      signal: AbortSignal.timeout(15_000),
    });

    if (!upstream.ok) {
      return new Response("Subtitle unavailable", {
        status: upstream.status === 410 ? 410 : 502,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }

    const rawText = await upstream.text();
    const body = rawText.trimStart().startsWith("WEBVTT") ? rawText : srtToVtt(rawText);

    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "text/vtt; charset=utf-8",
        "cache-control": "public, max-age=1800, s-maxage=1800",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("Subtitle fetch timed out", {
      status: 504,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
}

export const Route = createFileRoute("/api/yocinema-axis/subtitle")({
  server: {
    handlers: {
      GET: async ({ request }) => handleSubtitleRequest(request, false),
      HEAD: async ({ request }) => handleSubtitleRequest(request, true),
    },
  },
});
