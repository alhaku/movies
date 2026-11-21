import { describe, expect, it } from "vitest";
import {
  buildPhoneLookupCandidates,
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
} from "./mobile-auth.server";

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
