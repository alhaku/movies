// Pure Supabase URL & fetch configuration helpers shared by client and server.
// Contains no secrets and no third-party managed proxy logic.

const SUPABASE_API_PATH_SUFFIX = /\/(?:rest|auth|storage|realtime|functions)\/v1\/?$/i;

export function isLovableManagedUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim().replace(/^copy\s+/i, ""));
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith(".lovable.cloud") ||
      host.endsWith(".lovable.dev") ||
      host.endsWith(".lovableproject.com")
    );
  } catch {
    return /lovable\.cloud/i.test(raw);
  }
}

/**
 * Normalizes a Supabase project URL to its bare origin (e.g. https://<ref>.supabase.co).
 * Strips accidental copy-paste prefixes ("Copy ") and trailing API paths ("/rest/v1/").
 */
export function normalizeSupabaseUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^copy\s+/i, "").trim();
  const match = cleaned.match(/https?:\/\/[^\s"'<>]+/i);
  const candidate = match ? match[0] : cleaned;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    // Supabase JS expects the project origin, never a /rest/v1 or /auth/v1 subpath.
    if (SUPABASE_API_PATH_SUFFIX.test(parsed.pathname) || parsed.pathname === "/") {
      return parsed.origin;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Returns true when a configured Supabase URL accidentally includes a subpath like /rest/v1/.
 */
export function hasUnexpectedSupabasePath(raw?: string | null): boolean {
  if (!raw) return false;
  const cleaned = raw.trim().replace(/^copy\s+/i, "").trim();
  try {
    const parsed = new URL(cleaned);
    return parsed.pathname !== "/" && parsed.pathname !== "";
  } catch {
    return false;
  }
}

/**
 * Extracts a Supabase project ref from either a bare ref ("cbeqcxecafbuzupjoppj")
 * or a Supabase URL ("https://cbeqcxecafbuzupjoppj.supabase.co").
 */
export function extractProjectRef(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^copy\s+/i, "").trim();
  if (!trimmed) return null;
  if (/^[a-z0-9]{12,32}$/i.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.endsWith(".supabase.co")) {
      return parsed.hostname.split(".")[0] ?? null;
    }
  } catch {
    // not a URL
  }
  return null;
}

export function isOpaqueSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

/**
 * Returns true ONLY for keys that are safe to expose to browser clients
 * (sb_publishable_* keys or JWTs with role === "anon").
 * Explicitly rejects sb_secret_* and service_role JWTs.
 */
export function isSafePublicSupabaseKey(raw?: string | null): boolean {
  const value = raw?.trim();
  if (!value) return false;
  if (value.startsWith("sb_secret_")) return false;
  if (value.startsWith("sb_publishable_")) return true;
  const parts = value.split(".");
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded =
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(decoded) as { role?: unknown };
    return payload.role === "anon";
  } catch {
    return false;
  }
}

const DEFAULT_SUPABASE_FETCH_TIMEOUT_MS = 20_000;

/**
 * Standard fetch wrapper for Supabase JS clients that properly handles both
 * legacy JWT keys and modern opaque sb_publishable_ / sb_secret_ API keys,
 * and enforces a bounded default timeout so stalled upstream connections cannot hang indefinitely.
 */
export function createDirectSupabaseFetch(supabaseKey: string): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    // Modern opaque Supabase keys are passed in `apikey`, not as Bearer JWTs.
    if (
      isOpaqueSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);

    if (init?.signal || typeof AbortController === "undefined") {
      return fetch(input, { ...init, headers });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_SUPABASE_FETCH_TIMEOUT_MS);
    try {
      return await fetch(input, { ...init, headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}
