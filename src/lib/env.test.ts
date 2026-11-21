import { describe, expect, it } from "vitest";
import {
  EXPECTED_ENV_VARS,
  getEnvPresenceSummary,
  getPublicSiteOrigin,
  getServerEnv,
  hydrateRuntimeEnv,
} from "./env.server";

describe("Server environment configuration helpers", () => {
  it("reads trimmed server environment variables, strips accidental outer quotes, and ignores blank strings", () => {
    const fakeEnv: Record<string, string | undefined> = {
      SUPABASE_URL: "  https://example.supabase.co  ",
      QUOTED_KEY: '"marz_live_key_123"',
      SINGLE_QUOTED_URL: "'https://moviestream.uk'",
      EMPTY_VAR: "   ",
      MISSING_VAR: undefined,
    };
    expect(getServerEnv("SUPABASE_URL", fakeEnv)).toBe("https://example.supabase.co");
    expect(getServerEnv("QUOTED_KEY", fakeEnv)).toBe("marz_live_key_123");
    expect(getServerEnv("SINGLE_QUOTED_URL", fakeEnv)).toBe("https://moviestream.uk");
    expect(getServerEnv("EMPTY_VAR", fakeEnv)).toBeUndefined();
    expect(getServerEnv("MISSING_VAR", fakeEnv)).toBeUndefined();
  });

  it("resolves canonical public origin across PUBLIC_SITE_URL, forwarded headers, and Vercel URLs", () => {
    const req = new Request("http://internal:3000/api/mobile/auth", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "moviestream.ug",
      },
    });
    expect(
      getPublicSiteOrigin(req, { PUBLIC_SITE_URL: "https://watch.moviestream.ug/" }),
    ).toBe("https://watch.moviestream.ug");
    expect(getPublicSiteOrigin(req, {})).toBe("https://moviestream.ug");
    expect(
      getPublicSiteOrigin(undefined, { VERCEL_PROJECT_PRODUCTION_URL: "moviestream.vercel.app" }),
    ).toBe("https://moviestream.vercel.app");
    expect(getPublicSiteOrigin(undefined, { VERCEL_URL: "moviestream-preview.vercel.app" })).toBe(
      "https://moviestream-preview.vercel.app",
    );
    // Stale localhost PUBLIC_SITE_URL should never override a real Vercel host
    const vercelReq = new Request("http://internal/api/payments", {
      headers: {
        "x-forwarded-proto": "http",
        "x-forwarded-host": "moviestream-app.vercel.app:80",
      },
    });
    expect(
      getPublicSiteOrigin(vercelReq, { PUBLIC_SITE_URL: "http://localhost:3000" }),
    ).toBe("https://moviestream-app.vercel.app");
    // Bare hostname and accidentally quoted PUBLIC_SITE_URL normalize to https://
    expect(
      getPublicSiteOrigin(undefined, { PUBLIC_SITE_URL: "watch.moviestream.ug" }),
    ).toBe("https://watch.moviestream.ug");
    expect(
      getPublicSiteOrigin(undefined, { PUBLIC_SITE_URL: '"https://moviestream.uk/"' }),
    ).toBe("https://moviestream.uk");
  });

  it("bridges runtime worker bindings into process.env without overwriting existing secrets", () => {
    const original = process.env["TEST_ENV_BRIDGE_VAR"];
    try {
      process.env["TEST_ENV_BRIDGE_VAR"] = "existing-platform-value";
      hydrateRuntimeEnv({
        TEST_ENV_BRIDGE_VAR: "should-not-overwrite",
        TEST_ENV_BRIDGE_NEW: "bridged-value",
        NON_STRING: 12345,
      });
      expect(process.env["TEST_ENV_BRIDGE_VAR"]).toBe("existing-platform-value");
      expect(process.env["TEST_ENV_BRIDGE_NEW"]).toBe("bridged-value");
    } finally {
      if (original === undefined) delete process.env["TEST_ENV_BRIDGE_VAR"];
      else process.env["TEST_ENV_BRIDGE_VAR"] = original;
      delete process.env["TEST_ENV_BRIDGE_NEW"];
    }
  });

  it("reports strictly boolean presence flags and never leaks secret values", () => {
    const summary = getEnvPresenceSummary({
      SUPABASE_URL: "https://proj.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "super-secret-value-never-returned",
      MARZPAY_API_KEY: "",
    });
    for (const key of EXPECTED_ENV_VARS) {
      expect(typeof summary[key]).toBe("boolean");
    }
    expect(summary.SUPABASE_URL).toBe(true);
    expect(summary.SUPABASE_SERVICE_ROLE_KEY).toBe(true);
    expect(summary.MARZPAY_API_KEY).toBe(false);
    expect(JSON.stringify(summary)).not.toContain("super-secret-value");
  });
});
