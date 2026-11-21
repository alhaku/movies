// Server-only Supabase project & credential resolver.
// Ensures all backend database and auth operations target the user's own Supabase
// PostgreSQL project directly and never route through legacy managed proxies.
import {
  extractProjectRef,
  hasUnexpectedSupabasePath,
  isLovableManagedUrl,
  normalizeSupabaseUrl,
} from "./supabase-config";
import { ensureLocalEnvLoaded } from "./env.server";

export type ResolvedServerSupabaseConfig = {
  url: string | null;
  projectRef: string | null;
  publishableKey: string | null;
  serviceRoleKey: string | null;
  staleLovableUrlIgnored: boolean;
  normalizedUrlPathStripped: boolean;
  source: "SUPABASE_URL" | "VITE_SUPABASE_URL" | "SERVICE_ROLE_JWT_REF" | "unconfigured";
};

function decodeJwtRef(token?: string | null): string | null {
  const value = token?.trim();
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      ref?: unknown;
    };
    return typeof payload.ref === "string" && payload.ref.trim() ? payload.ref.trim() : null;
  } catch {
    return null;
  }
}

let loggedProxyWarning = false;

export function resolveServerSupabaseConfig(
  env: Record<string, string | undefined> = process.env,
): ResolvedServerSupabaseConfig {
  if (env === process.env) {
    ensureLocalEnvLoaded();
  }
  const rawServerUrl = env["SUPABASE_URL"]?.trim() || null;
  const rawViteUrl = env["VITE_SUPABASE_URL"]?.trim() || null;
  const publishableKey =
    env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    null;
  const serviceRoleKey = env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() || null;

  const serverUrl = normalizeSupabaseUrl(rawServerUrl);
  const viteUrl = normalizeSupabaseUrl(rawViteUrl);
  const serverIsLovable = isLovableManagedUrl(rawServerUrl);
  const viteIsLovable = isLovableManagedUrl(rawViteUrl);
  const jwtRef = decodeJwtRef(serviceRoleKey);

  let url: string | null = null;
  let source: ResolvedServerSupabaseConfig["source"] = "unconfigured";
  let staleLovableUrlIgnored = false;
  let normalizedUrlPathStripped = false;

  if (serverUrl && !serverIsLovable) {
    url = serverUrl;
    source = "SUPABASE_URL";
    normalizedUrlPathStripped = hasUnexpectedSupabasePath(rawServerUrl);
  } else if (viteUrl && !viteIsLovable) {
    url = viteUrl;
    source = "VITE_SUPABASE_URL";
    staleLovableUrlIgnored = serverIsLovable;
    normalizedUrlPathStripped = hasUnexpectedSupabasePath(rawViteUrl);
  } else if (jwtRef) {
    url = `https://${jwtRef}.supabase.co`;
    source = "SERVICE_ROLE_JWT_REF";
    staleLovableUrlIgnored = serverIsLovable || viteIsLovable;
  }

  if (staleLovableUrlIgnored && !loggedProxyWarning && !env["VITEST"]) {
    loggedProxyWarning = true;
    console.warn(
      `[Supabase] Ignoring legacy Lovable proxy URL in SUPABASE_URL; routing directly to ${url}. Update SUPABASE_URL in environment settings.`,
    );
  }

  const projectRef =
    extractProjectRef(url) ||
    jwtRef ||
    extractProjectRef(env["VITE_SUPABASE_PROJECT_ID"]) ||
    (!serverIsLovable ? extractProjectRef(env["SUPABASE_PROJECT_ID"]) : null);

  return {
    url,
    projectRef,
    publishableKey,
    serviceRoleKey,
    staleLovableUrlIgnored,
    normalizedUrlPathStripped,
    source,
  };
}
