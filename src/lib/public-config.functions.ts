import { createServerFn } from "@tanstack/react-start";
import { isSafePublicSupabaseKey } from "./supabase-config";

export type PublicSupabaseRuntimeConfig = {
  url: string | null;
  publishableKey: string | null;
};

/**
 * Returns ONLY public, browser-safe Supabase connection details (project URL + publishable/anon key).
 * Never returns service-role keys, secret keys, or database passwords.
 */
export const getPublicSupabaseRuntimeConfig = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicSupabaseRuntimeConfig> => {
    const { resolveServerSupabaseConfig } = await import("./supabase-url.server");
    const cfg = resolveServerSupabaseConfig();
    const safeKey =
      cfg.publishableKey && isSafePublicSupabaseKey(cfg.publishableKey)
        ? cfg.publishableKey
        : null;
    return {
      url: cfg.url,
      publishableKey: safeKey,
    };
  },
);
