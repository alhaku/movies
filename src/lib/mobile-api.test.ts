import { describe, expect, it } from "vitest";
import { mobileJson, mobileOptions, resolveMobileAssetUrl } from "./mobile-auth.server";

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

  it("sets no-store cache headers and JSON content type on mobileJson responses", async () => {
    const res = mobileJson({ ok: true, count: 3 }, 200);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, count: 3 });
  });

  it("handles CORS preflight OPTIONS responses", () => {
    const res = mobileOptions();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toContain("authorization");
  });
});
