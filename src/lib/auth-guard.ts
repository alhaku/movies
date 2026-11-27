// Centralized authentication guard, session validation, safe redirect sanitization,
// and pending movie-intent preservation shared across route guards, Watch Now CTAs, and /auth.

import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const PENDING_INTENT_KEY = "ms:pending-auth-intent";
const PENDING_INTENT_TTL_MS = 1000 * 60 * 30; // 30 minutes
const SESSION_EXPIRY_LEEWAY_SEC = 15;

const AUTH_LOOP_PREFIXES = [
  "/auth",
  "/register",
  "/forgot-password",
  "/reset-password",
];

export type PendingAuthIntent = {
  redirect: string;
  movieId?: string | undefined;
  title?: string | undefined;
  savedAt: number;
};

export type VerifiedAuthResult =
  | { authenticated: true; userId: string; session: Session }
  | { authenticated: false; reason: "unauthenticated" | "expired" | "error" };

function parseJwtExpSec(token: string | null | undefined): number | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json =
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp
      : null;
  } catch {
    return null;
  }
}

/**
 * Returns true only if the Supabase session has a user, an access token,
 * and has not expired (with a small safety margin).
 */
export function isSessionUsable(session: Session | null | undefined): session is Session {
  if (!session?.user?.id || !session.access_token) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec =
    typeof session.expires_at === "number" && Number.isFinite(session.expires_at)
      ? session.expires_at
      : parseJwtExpSec(session.access_token);
  if (expSec !== null && expSec <= nowSec + SESSION_EXPIRY_LEEWAY_SEC) {
    return false;
  }
  return true;
}

/**
 * Strictly validates an internal post-login redirect target.
 * Rejects external origins, protocol-relative URLs, dangerous schemes, and auth-loop paths
 * (`/auth`, `/register`, `/forgot-password`, `/reset-password`).
 */
export function sanitizeAuthRedirect(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  if (/[\r\n\0\\]/.test(trimmed)) return undefined;

  try {
    const parsed = new URL(trimmed, "http://moviestream.local");
    if (parsed.origin !== "http://moviestream.local") return undefined;
    const pathname = parsed.pathname || "/";
    if (
      AUTH_LOOP_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
      )
    ) {
      return undefined;
    }
    return `${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return undefined;
  }
}

/** Sanitizes an optional movie/episode identifier carried in auth redirect state. */
export function sanitizeMovieIntentId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120) return undefined;
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) return undefined;
  return trimmed;
}

/** Sanitizes an optional display title carried in auth redirect state. */
export function sanitizeMovieIntentTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120);
  return cleaned || undefined;
}

export function buildAuthRedirectSearch(intent: {
  redirect?: string | undefined;
  movieId?: string | undefined;
  title?: string | undefined;
}): {
  redirect?: string | undefined;
  movie?: string | undefined;
  title?: string | undefined;
} {
  const redirect = sanitizeAuthRedirect(intent.redirect);
  const movie = sanitizeMovieIntentId(intent.movieId);
  const title = sanitizeMovieIntentTitle(intent.title);
  return {
    ...(redirect ? { redirect } : {}),
    ...(movie ? { movie } : {}),
    ...(title ? { title } : {}),
  };
}

export function savePendingAuthIntent(intent: {
  redirect: string;
  movieId?: string | undefined;
  title?: string | undefined;
}): void {
  if (typeof window === "undefined") return;
  const redirect = sanitizeAuthRedirect(intent.redirect);
  if (!redirect) return;
  const payload: PendingAuthIntent = {
    redirect,
    movieId: sanitizeMovieIntentId(intent.movieId),
    title: sanitizeMovieIntentTitle(intent.title),
    savedAt: Date.now(),
  };
  try {
    window.sessionStorage.setItem(PENDING_INTENT_KEY, JSON.stringify(payload));
  } catch {
    // Private browsing or strict storage settings — URL search params remain authoritative
  }
}

export function readPendingAuthIntent(): PendingAuthIntent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingAuthIntent>;
    const redirect = sanitizeAuthRedirect(parsed?.redirect);
    if (!redirect) {
      clearPendingAuthIntent();
      return null;
    }
    if (
      typeof parsed?.savedAt === "number" &&
      Date.now() - parsed.savedAt > PENDING_INTENT_TTL_MS
    ) {
      clearPendingAuthIntent();
      return null;
    }
    return {
      redirect,
      movieId: sanitizeMovieIntentId(parsed?.movieId),
      title: sanitizeMovieIntentTitle(parsed?.title),
      savedAt: typeof parsed?.savedAt === "number" ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearPendingAuthIntent(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_INTENT_KEY);
  } catch {
    // Ignore storage errors
  }
}

/** Races an async operation against a bounded timeout so auth checks never hang indefinitely. */
export async function withAuthTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Safely reads the current local Supabase session with a strict timeout.
 * Never throws and never stalls page loads or public catalog fetches.
 */
export async function getSafeSessionSnapshot(timeoutMs = 3500): Promise<Session | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await withAuthTimeout(
      supabase.auth.getSession(),
      timeoutMs,
      { data: { session: null }, error: null } as Awaited<
        ReturnType<typeof supabase.auth.getSession>
      >,
    );
    return res?.data?.session ?? null;
  } catch {
    return null;
  }
}

/**
 * Returns a valid, unexpired Bearer access token for attaching to server functions,
 * or `null` for unauthenticated guests. Never blocks public catalog calls.
 */
export async function getSafeAccessToken(timeoutMs = 2500): Promise<string | null> {
  const session = await getSafeSessionSnapshot(timeoutMs);
  if (!session?.access_token) return null;
  if (!isSessionUsable(session)) {
    return null;
  }
  return session.access_token;
}

let inFlightVerification: Promise<VerifiedAuthResult> | null = null;

async function performSessionVerification(): Promise<VerifiedAuthResult> {
  if (typeof window === "undefined") {
    return { authenticated: false, reason: "unauthenticated" };
  }

  // Step 1: Fast local session read (<2ms when unauthenticated or valid)
  const session = await getSafeSessionSnapshot(3500);

  // Guest with no stored session: immediately unauthenticated.
  // Never call getUser() or signOut() for guests — doing so causes network stalls and
  // fires spurious SIGNED_OUT router invalidations mid-navigation!
  if (!session) {
    return { authenticated: false, reason: "unauthenticated" };
  }

  // Capture refresh token availability before type-guard narrowing
  const hasRefreshToken = Boolean(session.refresh_token);

  // Active, unexpired session: allow immediate navigation (server functions independently verify JWT).
  if (isSessionUsable(session)) {
    return { authenticated: true, userId: session.user.id, session };
  }

  // Step 2: Session exists locally but is expired or near expiry — try refreshing once cleanly.
  if (hasRefreshToken && typeof supabase.auth.refreshSession === "function") {
    try {
      const refreshed = await withAuthTimeout(
        supabase.auth.refreshSession(),
        5000,
        { data: { session: null, user: null }, error: null } as Awaited<
          ReturnType<typeof supabase.auth.refreshSession>
        >,
      );
      const nextSession = refreshed?.data?.session ?? null;
      if (isSessionUsable(nextSession)) {
        return { authenticated: true, userId: nextSession.user.id, session: nextSession };
      }
    } catch {
      // Fall through to local cleanup
    }
  }

  // Step 3: Stored session could not be refreshed — clear ONLY local storage silently (no network hang).
  try {
    await withAuthTimeout(
      supabase.auth.signOut({ scope: "local" }),
      1500,
      { error: null } as Awaited<ReturnType<typeof supabase.auth.signOut>>,
    );
  } catch {
    // Ignore cleanup errors
  }

  return { authenticated: false, reason: "expired" };
}

/**
 * Centralized, deduplicated authentication check for protected routes and Watch Now buttons.
 * - Resolves in ~1ms for guests (no hanging network call or spurious signOut).
 * - Resolves in ~1ms for valid signed-in users.
 * - Gracefully refreshes or clears expired sessions without deadlocks or infinite loops.
 */
export function verifyAuthenticatedSession(): Promise<VerifiedAuthResult> {
  if (!inFlightVerification) {
    inFlightVerification = performSessionVerification().finally(() => {
      inFlightVerification = null;
    });
  }
  return inFlightVerification;
}

/** Returns true if an error from a server function or API indicates an expired/missing session. */
export function isUnauthorizedAuthError(error: unknown): boolean {
  if (!error) return false;
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";
  return /\bunauthorized\b|\bsession expired\b|\binvalid token\b|\b401\b/i.test(msg);
}

/** Test-only helper to clear any cached verification state. */
export function _resetAuthGuardForTests(): void {
  inFlightVerification = null;
}
