// Server-side Supabase client with service role key (bypasses RLS).
// SECURITY: Only use in trusted server functions, API routes, and .server.ts modules.
// Never import this file into client components or expose SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { createLocalSupabaseClient } from "./local-client";
import { createDirectSupabaseFetch } from "@/lib/supabase-config";
import { resolveServerSupabaseConfig } from "@/lib/supabase-url.server";

function createSupabaseAdminClient() {
  const config = resolveServerSupabaseConfig();

  if (!config.url || !config.serviceRoleKey) {
    if (!process.env["VITEST"]) {
      console.warn(
        "[Supabase Admin] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured — using local fallback store.",
      );
    }
    return createLocalSupabaseClient();
  }

  return createClient<Database>(config.url, config.serviceRoleKey, {
    global: {
      fetch: createDirectSupabaseFetch(config.serviceRoleKey),
    },
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

let _supabaseAdmin: ReturnType<typeof createSupabaseAdminClient> | undefined;

export function resetSupabaseAdminClient() {
  _supabaseAdmin = undefined;
}

export const supabaseAdmin = new Proxy({} as ReturnType<typeof createSupabaseAdminClient>, {
  get(_, prop, receiver) {
    if (!_supabaseAdmin) _supabaseAdmin = createSupabaseAdminClient();
    return Reflect.get(_supabaseAdmin, prop, receiver);
  },
});
