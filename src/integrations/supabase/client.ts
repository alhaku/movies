// Direct Supabase browser & SSR client.
// Connects directly to the configured Supabase project using standard Supabase Auth persistence.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { createLocalSupabaseClient } from "./local-client";
import {
  createDirectSupabaseFetch,
  isLovableManagedUrl,
  isSafePublicSupabaseKey,
  normalizeSupabaseUrl,
} from "@/lib/supabase-config";

type PublicWindowConfig = {
  url?: string | null;
  publishableKey?: string | null;
};

declare global {
  interface Window {
    __MOVIESTREAM_SUPABASE__?: PublicWindowConfig;
  }
}

function resolvePublicSupabaseConfig(): { url: string | null; publishableKey: string | null } {
  const isBrowser = typeof window !== "undefined";
  const viteUrl = normalizeSupabaseUrl(import.meta.env["VITE_SUPABASE_URL"]);
  const viteKey =
    (import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined)?.trim() || null;

  if (isBrowser) {
    // Prefer server-injected public Supabase runtime config (guaranteed to match the active
    // non-Lovable project and strictly verified as a public publishable/anon key).
    const runtime = window.__MOVIESTREAM_SUPABASE__;
    const runtimeUrl = normalizeSupabaseUrl(runtime?.url);
    const runtimeKey =
      runtime?.publishableKey && isSafePublicSupabaseKey(runtime.publishableKey)
        ? runtime.publishableKey.trim()
        : null;

    const url =
      (runtimeUrl && !isLovableManagedUrl(runtime?.url) ? runtimeUrl : null) ||
      (viteUrl && !isLovableManagedUrl(import.meta.env["VITE_SUPABASE_URL"]) ? viteUrl : null);

    const publishableKey =
      runtimeKey || (viteKey && isSafePublicSupabaseKey(viteKey) ? viteKey : null);

    return { url, publishableKey };
  }

  // Server-side rendering: prefer direct non-Lovable Supabase URL and server publishable key.
  const rawServerUrl = typeof process !== "undefined" ? process.env["SUPABASE_URL"] : undefined;
  const serverUrl = normalizeSupabaseUrl(rawServerUrl);
  const serverKey =
    (typeof process !== "undefined" ? process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() : undefined) ||
    null;

  const url =
    (serverUrl && !isLovableManagedUrl(rawServerUrl) ? serverUrl : null) ||
    (viteUrl && !isLovableManagedUrl(import.meta.env["VITE_SUPABASE_URL"]) ? viteUrl : null);

  const safeServerKey = serverKey && isSafePublicSupabaseKey(serverKey) ? serverKey : null;
  const safeViteKey = viteKey && isSafePublicSupabaseKey(viteKey) ? viteKey : null;

  return {
    url,
    publishableKey: safeServerKey || safeViteKey,
  };
}

function createSupabaseClient() {
  const { url, publishableKey } = resolvePublicSupabaseConfig();

  if (!url || !publishableKey) {
    if (typeof process !== "undefined" && !process.env["VITEST"]) {
      console.warn(
        "[Supabase] Public Supabase URL or publishable key is not configured — using local fallback store.",
      );
    }
    return createLocalSupabaseClient();
  }

  return createClient<Database>(url, publishableKey, {
    global: {
      fetch: createDirectSupabaseFetch(publishableKey),
    },
    auth: {
      persistSession: typeof window !== "undefined",
      autoRefreshToken: typeof window !== "undefined",
      detectSessionInUrl: typeof window !== "undefined",
    },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
