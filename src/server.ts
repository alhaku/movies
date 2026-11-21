import "./lib/error-capture";

import { ensureLocalEnvLoaded, hydrateRuntimeEnv } from "./lib/env.server";
import { consumeLastCapturedError, isAbortError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

ensureLocalEnvLoaded();

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response, request: Request): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  const captured = consumeLastCapturedError();
  if (isAbortError(captured, request)) {
    return new Response(null, { status: 499 });
  }

  console.error(captured ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

const PRIVATE_PATH_PREFIXES = [
  "/account",
  "/admin",
  "/checkout",
  "/watch",
  "/auth",
  "/forgot-password",
  "/reset-password",
  "/_serverFn",
  "/api/mobile/auth",
  "/api/mobile/account",
  "/api/mobile/payments",
  "/api/mobile/stream",
  "/api/mobile/download",
  "/api/preview/",
  "/api/download",
  "/api/yocinema/play",
  "/api/yocinema/download",
  "/api/public/marzpay/",
  "/api/cron/",
  "/api/local-db",
];

const PUBLIC_STATIC_EXT_RE = /\.(?:svg|ico|png|jpe?g|webp|avif|woff2?|ttf|eot)$/i;

export function applyResponseCachePolicy(request: Request, response: Response): Response {
  const url = new URL(request.url);
  const path = url.pathname;
  const isPrivatePath = PRIVATE_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));

  // Always lock down private, auth, payment, account, and playback/download routes
  if (isPrivatePath || request.headers.has("authorization")) {
    const current = response.headers.get("cache-control") ?? "";
    if (!current.includes("no-store")) {
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
      headers.set("Pragma", "no-cache");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return response;
  }

  // Only add public cache headers to successful GET/HEAD responses without cookies
  if (
    (request.method !== "GET" && request.method !== "HEAD") ||
    response.status !== 200 ||
    response.headers.has("set-cookie")
  ) {
    return response;
  }

  // Respect explicit Cache-Control headers already set by specialized API routes
  const existingCc = response.headers.get("cache-control");
  if (existingCc && existingCc !== "no-cache") {
    return response;
  }

  const headers = new Headers(response.headers);

  if (path.startsWith("/assets/")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  } else if (PUBLIC_STATIC_EXT_RE.test(path) || path === "/robots.txt") {
    headers.set("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400");
  } else {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      // Public catalog SSR HTML: revalidate immediately in browser, allow brief edge SWR cache
      headers.set("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=120");
      headers.set("CDN-Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    } else {
      return response;
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    ensureLocalEnvLoaded();
    hydrateRuntimeEnv(env);
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response, request);
      return applyResponseCachePolicy(request, normalized);
    } catch (error) {
      if (isAbortError(error, request)) {
        return new Response(null, { status: 499 });
      }
      console.error(error);
      const isServerFn =
        request.headers.get("x-tsr-serverfn") === "true" || request.url.includes("/_serverFn");
      if (isServerFn) {
        const msg = error instanceof Error ? error.message : "Server function failed";
        const status = msg.startsWith("Unauthorized") ? 401 : msg === "Forbidden" ? 403 : 500;
        return new Response(msg, {
          status,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
