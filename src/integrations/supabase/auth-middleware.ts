// Server-side Supabase authentication middleware for TanStack Start server functions.
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient, type JwtPayload } from "@supabase/supabase-js";
import type { Database } from "./types";
import { createDirectSupabaseFetch } from "@/lib/supabase-config";
import { resolveServerSupabaseConfig } from "@/lib/supabase-url.server";

export const requireSupabaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const config = resolveServerSupabaseConfig();
    const request = getRequest();

    if (!request?.headers) {
      throw new Error("Unauthorized: No request headers available");
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader) {
      throw new Error("Unauthorized: No authorization header provided");
    }
    if (!authHeader.startsWith("Bearer ")) {
      throw new Error("Unauthorized: Only Bearer tokens are supported");
    }

    const token = authHeader.slice(7).trim();
    if (!token || token.split(".").length !== 3) {
      throw new Error("Unauthorized: Invalid token");
    }

    if (!config.url || !config.publishableKey) {
      const { verifyLocalToken } = await import("./local-store.server");
      const { createLocalSupabaseClient } = await import("./local-client");
      const claims = verifyLocalToken(token);
      if (!claims?.sub) {
        throw new Error("Unauthorized: Invalid token");
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const localClaims: JwtPayload = {
        iss: "moviestream-local",
        sub: claims.sub,
        aud: "authenticated",
        exp: nowSec + 86400,
        iat: nowSec,
        role: "authenticated",
        aal: "aal1",
        session_id: "local",
        amr: [],
        is_anonymous: false,
        email: claims.email,
      };
      return next({
        context: {
          supabase: createLocalSupabaseClient(token),
          userId: claims.sub,
          claims: localClaims,
        },
      });
    }

    const supabase = createClient<Database>(config.url, config.publishableKey, {
      global: {
        fetch: createDirectSupabaseFetch(config.publishableKey),
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      auth: {
        storage: undefined,
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const claimsRes = await supabase.auth.getClaims(token);
    if (!claimsRes.error && claimsRes.data?.claims?.sub) {
      return next({
        context: {
          supabase,
          userId: claimsRes.data.claims.sub,
          claims: claimsRes.data.claims,
        },
      });
    }

    // Fallback to Supabase Auth getUser(token) for projects using legacy HS256 JWTs.
    const userRes = await supabase.auth.getUser(token);
    if (userRes.error || !userRes.data?.user?.id) {
      throw new Error("Unauthorized: Invalid token");
    }

    const userId = userRes.data.user.id;
    const nowSec = Math.floor(Date.now() / 1000);
    const fallbackClaims: JwtPayload = {
      iss: config.url,
      sub: userId,
      aud: "authenticated",
      exp: nowSec + 3600,
      iat: nowSec,
      role: userRes.data.user.role ?? "authenticated",
      aal: "aal1",
      session_id: "",
      amr: [],
      is_anonymous: false,
      ...(userRes.data.user.email ? { email: userRes.data.user.email } : {}),
    };

    return next({
      context: {
        supabase,
        userId,
        claims: fallbackClaims,
      },
    });
  },
);
