import { describe, expect, it } from "vitest";
import {
  buildPhoneLookupCandidates,
  getMobileRequestOrigin,
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
} from "./mobile-auth.server";
import {
  getPrimaryYocinemaCategory,
  groupMoviesByYocinemaCategories,
  sortMoviesByYocinemaCategory,
} from "./catalog.functions";
import type { Movie } from "./catalog";

function makeTestMovie(
  id: string,
  title: string,
  year: number,
  rating: number,
  genres: Array<{ id: string; name: string; slug: string }>,
): Movie {
  return {
    id,
    slug: id,
    title,
    description: "",
    release_year: year,
    duration_minutes: 100,
    age_rating: "PG-13",
    rating,
    imdb_rating_count: 100,
    country: "UG",
    vj_name: "VJ Junior",
    cast_members: [],
    cast_details: [],
    crew: {},
    director: "",
    poster_url: "",
    backdrop_url: "",
    stills_url: "",
    trailer_url: "",
    qualities: ["720p"],
    is_featured: false,
    view_count: 10,
    published: true,
    yocinema_id: id,
    yocinema_synced_at: null,
    created_at: `2025-01-0${id.length % 9 || 1}T00:00:00Z`,
    genres,
    categories: [],
  };
}

describe("MovieStream Mobile REST API helpers", () => {
  it("resolves relative media and stream paths to absolute URLs for Coil and ExoPlayer", () => {
    const req = new Request("https://moviestream.ug/api/mobile/catalog");
    expect(resolveMobileAssetUrl("/api/yocinema/image?id=123", req)).toBe(
      "https://moviestream.ug/api/yocinema/image?id=123",
    );
    expect(resolveMobileAssetUrl("/api/yocinema/play?ticket=abc", req)).toBe(
      "https://moviestream.ug/api/yocinema/play?ticket=abc",
    );
    expect(resolveMobileAssetUrl("https://cdn.example.com/poster.jpg", req)).toBe(
      "https://cdn.example.com/poster.jpg",
    );
    expect(resolveMobileAssetUrl("", req)).toBe("");
    expect(resolveMobileAssetUrl(null, req)).toBe("");
  });

  it("prefers the connected request host over PUBLIC_SITE_URL for mobile asset and playback URLs", () => {
    const prevSiteUrl = process.env["PUBLIC_SITE_URL"];
    process.env["PUBLIC_SITE_URL"] = "https://unreachable-domain.example";
    try {
      const vercelReq = new Request("http://127.0.0.1:3000/api/mobile/stream", {
        headers: {
          "x-forwarded-host": "my-moviestream.vercel.app",
          "x-forwarded-proto": "https",
        },
      });
      expect(getMobileRequestOrigin(vercelReq)).toBe("https://my-moviestream.vercel.app");
      expect(resolveMobileAssetUrl("/api/yocinema/play?ticket=xyz", vercelReq)).toBe(
        "https://my-moviestream.vercel.app/api/yocinema/play?ticket=xyz",
      );

      const localReq = new Request("http://localhost:3000/api/mobile/catalog", {
        headers: { host: "localhost:3000" },
      });
      expect(getMobileRequestOrigin(localReq)).toBe("http://localhost:3000");
      expect(resolveMobileAssetUrl("/api/yocinema/image?id=9", localReq)).toBe(
        "http://localhost:3000/api/yocinema/image?id=9",
      );
    } finally {
      if (prevSiteUrl === undefined) {
        delete process.env["PUBLIC_SITE_URL"];
      } else {
        process.env["PUBLIC_SITE_URL"] = prevSiteUrl;
      }
    }
  });

  it("routes eligible Android poster URLs through BUNNY_CDN_URL on deployed hosts while keeping playback/downloads on origin", () => {
    const prevCdn = process.env["BUNNY_CDN_URL"];
    process.env["BUNNY_CDN_URL"] = "movieroom.b-cdn.net";
    try {
      const deployedReq = new Request("https://movie-room-2.vercel.app/api/mobile/catalog");
      expect(resolveMobileAssetUrl("/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F1%2Fposter", deployedReq)).toBe(
        "https://movieroom.b-cdn.net/api/yocinema/image?path=%2Fapi%2Fv1%2Fmovies%2F1%2Fposter",
      );
      expect(resolveMobileAssetUrl("/images/backdrop-nightfall.jpg", deployedReq)).toBe(
        "https://movieroom.b-cdn.net/images/backdrop-nightfall.jpg",
      );
      // Playback and download tickets MUST stay on Vercel origin, never Bunny CDN
      expect(resolveMobileAssetUrl("/api/yocinema/play?ticket=abc", deployedReq)).toBe(
        "https://movie-room-2.vercel.app/api/yocinema/play?ticket=abc",
      );
      expect(resolveMobileAssetUrl("/api/download?ticket=def", deployedReq)).toBe(
        "https://movie-room-2.vercel.app/api/download?ticket=def",
      );
      // Third-party YoCinema streaming URLs MUST NOT be rewritten through Bunny CDN
      expect(resolveMobileAssetUrl("https://stream.yocinema.example/hls/1/master.m3u8", deployedReq)).toBe(
        "https://stream.yocinema.example/hls/1/master.m3u8",
      );

      // Localhost dev requests keep local origin so local dev works without a reachable Pull Zone
      const localReq = new Request("http://localhost:3000/api/mobile/catalog");
      expect(resolveMobileAssetUrl("/api/yocinema/image?id=5", localReq)).toBe(
        "http://localhost:3000/api/yocinema/image?id=5",
      );
    } finally {
      if (prevCdn === undefined) delete process.env["BUNNY_CDN_URL"];
      else process.env["BUNNY_CDN_URL"] = prevCdn;
    }
  });

  it("builds normalized Uganda phone lookup candidates for login", () => {
    const fromLocal = buildPhoneLookupCandidates("0772 123 456");
    expect(fromLocal).toContain("+256772123456");
    expect(fromLocal).toContain("256772123456");
    expect(fromLocal).toContain("0772123456");

    const fromIntl = buildPhoneLookupCandidates("+256701998877");
    expect(fromIntl).toContain("+256701998877");
    expect(fromIntl).toContain("256701998877");
    expect(fromIntl).toContain("0701998877");

    expect(buildPhoneLookupCandidates("   ")).toEqual([]);
  });

  it("sets no-store cache headers, JSON content type, and avoids wildcard CORS", async () => {
    const res = mobileJson({ ok: true, count: 3 }, 200);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("cdn-cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(await res.json()).toEqual({ ok: true, count: 3 });
  });

  it("echoes CORS origin only for trusted same-origin requests and blocks untrusted origins", () => {
    const sameOriginReq = new Request("https://moviestream.ug/api/mobile/auth", {
      headers: { origin: "https://moviestream.ug" },
    });
    const okRes = mobileOptions(sameOriginReq);
    expect(okRes.status).toBe(204);
    expect(okRes.headers.get("access-control-allow-origin")).toBe("https://moviestream.ug");
    expect(okRes.headers.get("access-control-allow-methods")).toContain("POST");
    expect(okRes.headers.get("access-control-allow-headers")).toContain("authorization");

    const untrustedReq = new Request("https://moviestream.ug/api/mobile/auth", {
      headers: { origin: "https://evil.example" },
    });
    const blockedRes = mobileOptions(untrustedReq);
    expect(blockedRes.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("YoCinema API category sorting and grouping", () => {
  const action = { id: "g-action", name: "Action", slug: "action" };
  const comedy = { id: "g-comedy", name: "Comedy", slug: "comedy" };
  const drama = { id: "g-drama", name: "Drama", slug: "drama" };
  const empty = { id: "g-western", name: "Western", slug: "western" };

  const m1 = makeTestMovie("m1", "Drama Old", 2020, 7.1, [drama]);
  const m2 = makeTestMovie("m2", "Action Hit", 2024, 8.5, [action, drama]);
  const m3 = makeTestMovie("m3", "Comedy Night", 2023, 7.8, [comedy]);
  const m4 = makeTestMovie("m4", "Action Classic", 2019, 8.9, [action]);
  const m5 = makeTestMovie("m5", "Untagged Film", 2022, 6.0, []);
  const movies: Movie[] = [m1, m2, m3, m4, m5];

  it("sorts movies by primary YoCinema category then newest year", () => {
    expect(getPrimaryYocinemaCategory(m2)).toBe("Action");
    expect(getPrimaryYocinemaCategory(m5)).toBe("Uncategorized");

    const sorted = sortMoviesByYocinemaCategory(movies);
    expect(sorted.map((m) => m.id)).toEqual(["m2", "m4", "m3", "m1", "m5"]);
  });

  it("groups movies by synced YoCinema categories ordered by count descending and omits empty ones", () => {
    const rows = groupMoviesByYocinemaCategories(movies, [action, comedy, drama, empty], 10);
    expect(rows.map((r) => `${r.slug}:${r.count}`)).toEqual([
      "action:2",
      "drama:2",
      "comedy:1",
    ]);
    // Inside Action, newer movie (2024) comes before older movie (2019)
    expect(rows[0]?.movies.map((m) => m.id)).toEqual(["m2", "m4"]);
  });
});

