import { createFileRoute } from "@tanstack/react-router";
import { isAbortError } from "@/lib/error-capture";
import { fetchYocinemaAsset, isAllowedYocinemaImagePath } from "@/lib/yocinema.server";

export const Route = createFileRoute("/api/yocinema/image")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const u = new URL(request.url);
        const path = u.searchParams.get("path") ?? "";
        if (!isAllowedYocinemaImagePath(path)) {
          return new Response("Invalid image path", { status: 400 });
        }

        try {
          const upstream = await fetchYocinemaAsset(path, {}, request.signal);
          if (!upstream.ok || !upstream.body) {
            return new Response("Image unavailable", { status: upstream.status || 502 });
          }
          const headers = new Headers();
          headers.set("Content-Type", upstream.headers.get("content-type") || "image/jpeg");
          headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=3600");
          const len = upstream.headers.get("content-length");
          if (len) headers.set("Content-Length", len);
          return new Response(upstream.body, { status: 200, headers });
        } catch (err) {
          if (isAbortError(err, request)) {
            return new Response(null, { status: 499 });
          }
          console.error("[YOCINEMA image proxy] error:", err);
          return new Response("Image proxy error", { status: 502 });
        }
      },
    },
  },
});
