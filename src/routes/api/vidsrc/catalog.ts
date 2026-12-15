// VidSrc Movies Catalog API Endpoint: GET /api/vidsrc/catalog
//
// Exposes the VidSrc browse catalog (defaulting to movies-only for MovieStream VIP
// Mobile & Android TV apps) with categories, genre filters, search, and pagination.

import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import {
  buildRateLimitedResponse,
  checkRateLimit,
  getClientIpAddress,
} from "@/lib/rate-limit.server";
import {
  TMDB_CATEGORY_OPTIONS,
  TMDB_MOVIE_GENRES,
  type TmdbMediaCategory,
} from "@/lib/tmdb-categories";
import { getVidSrcCatalog } from "@/lib/vidsrc.server";

const ALLOWED_CATEGORIES = new Set<TmdbMediaCategory>([
  "trending",
  "popular",
  "top_rated",
  "new_releases",
]);

function catalogJson(body: unknown, status: number, request: Request, cacheable = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheable
        ? "public, max-age=60, s-maxage=180, stale-while-revalidate=300"
        : "no-store",
      ...buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    },
  });
}

export async function handleVidSrcCatalogRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
    });
  }

  const url = new URL(request.url);
  const rawCategory = (url.searchParams.get("category") ?? "trending").trim().toLowerCase();
  const category: TmdbMediaCategory = ALLOWED_CATEGORIES.has(rawCategory as TmdbMediaCategory)
    ? (rawCategory as TmdbMediaCategory)
    : "trending";

  const rawGenre = (url.searchParams.get("genre") ?? "").trim().slice(0, 48);
  const cleanQuery = (url.searchParams.get("query") ?? url.searchParams.get("q") ?? "")
    .trim()
    .slice(0, 120);

  const rawPage = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(rawPage) ? Math.min(500, Math.max(1, rawPage)) : 1;

  if (cleanQuery) {
    const clientIp = getClientIpAddress(request);
    const rl = await checkRateLimit("search", clientIp);
    if (!rl.allowed) {
      return buildRateLimitedResponse(
        rl,
        buildStrictCorsHeaders(request, ["GET", "OPTIONS"]),
        "Too many search requests. Please wait a moment and try again.",
      );
    }
  }

  try {
    // MovieStream VIP catalog strictly serves VidSrc movies only.
    const result = await getVidSrcCatalog({
      tab: "movie",
      category,
      genre: rawGenre,
      query: cleanQuery,
      page,
    });

    const moviesOnly = result.items.filter(
      (item) => item.mediaType === "movie" && item.itemKind === "movie",
    );

    return catalogJson(
      {
        ...result,
        items: moviesOnly,
        categories: TMDB_CATEGORY_OPTIONS,
        genres: TMDB_MOVIE_GENRES,
      },
      200,
      request,
      !cleanQuery,
    );
  } catch {
    return catalogJson(
      {
        error: "Unable to load VidSrc movies catalog right now.",
        items: [],
        page,
        hasMorePages: false,
      },
      502,
      request,
      false,
    );
  }
}

export const Route = createFileRoute("/api/vidsrc/catalog")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleVidSrcCatalogRequest(request),
      GET: async ({ request }) => handleVidSrcCatalogRequest(request),
    },
  },
});
