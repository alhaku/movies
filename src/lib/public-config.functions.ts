import { createServerFn } from "@tanstack/react-start";
import { isSafePublicSupabaseKey } from "./supabase-config";

export type PublicSupabaseRuntimeConfig = {
  url: string | null;
  publishableKey: string | null;
  bunnyCdnOrigin?: string | null;
  cfImageResizing?: boolean;
};

/**
 * Returns ONLY public, browser-safe runtime details (Supabase project URL + publishable/anon key,
 * optional public Bunny.net Pull Zone CDN hostname, and Cloudflare Image Resizing toggle).
 * Never returns service-role keys, secret keys, or database passwords.
 */
export const getPublicSupabaseRuntimeConfig = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicSupabaseRuntimeConfig> => {
    const [
      { resolveServerSupabaseConfig },
      { getBunnyCdnOriginServer, isCloudflareImageResizingEnabledServer },
    ] = await Promise.all([import("./supabase-url.server"), import("./env.server")]);
    const cfg = resolveServerSupabaseConfig();
    const safeKey =
      cfg.publishableKey && isSafePublicSupabaseKey(cfg.publishableKey)
        ? cfg.publishableKey
        : null;
    return {
      url: cfg.url,
      publishableKey: safeKey,
      bunnyCdnOrigin: getBunnyCdnOriginServer(),
      cfImageResizing: isCloudflareImageResizingEnabledServer(),
    };
  },
);
