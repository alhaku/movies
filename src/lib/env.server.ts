// Unified server-only environment variable loader and origin resolver.
// Works seamlessly across local development (.env.local / .env), Google AI Studio Secrets,
// Node production servers, Vercel Functions, and Cloudflare Workers.
// SECURITY: Never import this module in client/browser code and never log secret values.
import fs from "node:fs";
import path from "node:path";

let localEnvHydrated = false;

function parseEnvFile(raw: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Z0-9_]+$/i.test(key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

/**
 * Loads `.env.local` and `.env` into `process.env` for local Node development
 * without ever overwriting variables already provided by the hosting platform
 * (Google AI Studio Secrets, Vercel, Cloudflare, Docker, or shell).
 */
export function ensureLocalEnvLoaded(cwd: string = typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : ""): void {
  if (localEnvHydrated) return;
  if (typeof process === "undefined" || !process.env) return;
  if (process.env["VITEST"]) return;

  localEnvHydrated = true;
  if (!cwd) return;

  // `.env.local` takes precedence over `.env`, and existing `process.env` beats both.
  for (const file of [".env.local", ".env"]) {
    try {
      const fullPath = path.resolve(cwd, file);
      if (!fs.existsSync(fullPath)) continue;
      const entries = parseEnvFile(fs.readFileSync(fullPath, "utf8"));
      for (const [key, value] of Object.entries(entries)) {
        const current = process.env[key]?.trim();
        if (!current && value.trim()) {
          process.env[key] = value;
        }
      }
    } catch {
      // Edge/serverless runtimes (Vercel Edge, Cloudflare Workers) may not allow fs reads; ignore.
    }
  }
}

/**
 * Bridges edge/worker `env` bindings (e.g. Cloudflare Workers `fetch(request, env, ctx)`)
 * into `process.env` when not already set.
 */
export function hydrateRuntimeEnv(bindingEnv: unknown): void {
  if (!bindingEnv || typeof bindingEnv !== "object") return;
  if (typeof process === "undefined" || !process.env) return;
  for (const [key, value] of Object.entries(bindingEnv as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed && !process.env[key]?.trim()) {
      process.env[key] = trimmed;
    }
  }
}

/**
 * Reads a trimmed server-side environment variable.
 * Automatically hydrates `.env.local` / `.env` in local Node dev while always
 * prioritizing platform-injected `process.env` values.
 */
export function getServerEnv(
  name: string,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env === process.env) {
    ensureLocalEnvLoaded();
  }
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Resolves the canonical public origin for webhooks (MarzPay), auth email redirects,
 * and absolute mobile API asset URLs across local dev, AI Studio, Vercel, and Cloudflare.
 */
export function getPublicSiteOrigin(
  request?: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = getServerEnv("PUBLIC_SITE_URL", env)?.replace(/\/+$/, "");
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;

  if (request) {
    try {
      const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
      const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
      if (forwardedHost) {
        return `${forwardedProto}://${forwardedHost}`.replace(/\/+$/, "");
      }
      return new URL(request.url).origin.replace(/\/+$/, "");
    } catch {
      // fall through
    }
  }

  const vercelProd = getServerEnv("VERCEL_PROJECT_PRODUCTION_URL", env);
  if (vercelProd) {
    return /^https?:\/\//i.test(vercelProd) ? vercelProd.replace(/\/+$/, "") : `https://${vercelProd.replace(/\/+$/, "")}`;
  }

  const vercelUrl = getServerEnv("VERCEL_URL", env);
  if (vercelUrl) {
    return /^https?:\/\//i.test(vercelUrl) ? vercelUrl.replace(/\/+$/, "") : `https://${vercelUrl.replace(/\/+$/, "")}`;
  }

  return "http://localhost:3000";
}

export const EXPECTED_ENV_VARS = [
  "SUPABASE_PROJECT_ID",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "VITE_SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "DATABASE_URL",
  "YOCINEMA_API_KEY",
  "YOCINEMA_API_BASE_URL",
  "MARZPAY_API_KEY",
  "MARZPAY_API_SECRET",
  "BUNNY_STREAM_LIBRARY_ID",
  "BUNNY_STREAM_API_KEY",
  "BUNNY_STREAM_CDN_HOSTNAME",
  "PUBLIC_SITE_URL",
  "CRON_SECRET",
  "YOCINEMA_TICKET_SECRET",
  "DOWNLOAD_TICKET_SECRET",
] as const;

export type ExpectedEnvVar = (typeof EXPECTED_ENV_VARS)[number];

/**
 * Returns strictly boolean configuration presence per expected variable name.
 * NEVER exposes or returns secret values.
 */
export function getEnvPresenceSummary(
  env: Record<string, string | undefined> = process.env,
): Record<ExpectedEnvVar, boolean> {
  if (env === process.env) {
    ensureLocalEnvLoaded();
  }
  const summary = {} as Record<ExpectedEnvVar, boolean>;
  for (const key of EXPECTED_ENV_VARS) {
    summary[key] = Boolean(env[key]?.trim());
  }
  return summary;
}

/** Test-only helper to reset the one-time hydration flag. */
export function _resetLocalEnvCacheForTests(): void {
  localEnvHydrated = false;
}
