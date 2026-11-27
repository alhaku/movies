// Client-side middleware that safely attaches the active Supabase access token to server function calls.
// Uses a timeout-bounded, non-throwing lookup so unauthenticated guests and public catalog fetches
// never stall or fail even if browser storage is restricted or a refresh lock is busy.
import { createMiddleware } from "@tanstack/react-start";
import { getSafeAccessToken } from "@/lib/auth-guard";

export const attachSupabaseAuth = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    let token: string | null = null;
    try {
      token = await getSafeAccessToken(2500);
    } catch {
      token = null;
    }
    return next({
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  },
);
