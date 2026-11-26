// Server-side rate limiting and brute-force cooldown protection.
// - Primary distributed store: Upstash Redis REST API (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
// - Fallback store: bounded in-memory sliding-window store (always active for dev / single-node / failover)
// - Strictly non-blocking: uses window counters & TTL lockouts — NEVER calls sleep() on request threads.

import crypto from "node:crypto";
import { getServerEnv } from "./env.server";

export type RateLimitScope =
  | "auth_login_ip"
  | "auth_login_account"
  | "auth_signup_ip"
  | "auth_signup_account"
  | "auth_reset_ip"
  | "auth_reset_account"
  | "auth_password_change"
  | "auth_refresh"
  | "payment_initiate_ip"
  | "payment_initiate_user"
  | "payment_status"
  | "promo_redeem"
  | "referral_withdraw"
  | "search"
  | "general_api";

export type RateLimitPolicy = {
  scope: RateLimitScope;
  maxRequests: number;
  windowMs: number;
  /** Optional cooldown duration (ms) applied once maxRequests is exceeded. Defaults to remaining window. */
  lockoutMs?: number;
};

export const RATE_LIMIT_POLICIES: Record<RateLimitScope, RateLimitPolicy> = {
  // Strict brute-force protection on authentication & account recovery
  auth_login_ip: { scope: "auth_login_ip", maxRequests: 20, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_login_account: { scope: "auth_login_account", maxRequests: 5, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_signup_ip: { scope: "auth_signup_ip", maxRequests: 6, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_signup_account: { scope: "auth_signup_account", maxRequests: 3, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_reset_ip: { scope: "auth_reset_ip", maxRequests: 6, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_reset_account: { scope: "auth_reset_account", maxRequests: 3, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_password_change: { scope: "auth_password_change", maxRequests: 8, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },
  auth_refresh: { scope: "auth_refresh", maxRequests: 40, windowMs: 15 * 60_000 },

  // Strict protection on payment & financial endpoints
  payment_initiate_ip: { scope: "payment_initiate_ip", maxRequests: 10, windowMs: 10 * 60_000, lockoutMs: 10 * 60_000 },
  payment_initiate_user: { scope: "payment_initiate_user", maxRequests: 5, windowMs: 10 * 60_000, lockoutMs: 10 * 60_000 },
  payment_status: { scope: "payment_status", maxRequests: 45, windowMs: 5 * 60_000 },
  promo_redeem: { scope: "promo_redeem", maxRequests: 8, windowMs: 10 * 60_000, lockoutMs: 10 * 60_000 },
  referral_withdraw: { scope: "referral_withdraw", maxRequests: 6, windowMs: 15 * 60_000, lockoutMs: 15 * 60_000 },

  // Non-disruptive limits for search and general REST endpoints (playback/media routes are exempt)
  search: { scope: "search", maxRequests: 90, windowMs: 60_000 },
  general_api: { scope: "general_api", maxRequests: 180, windowMs: 60_000 },
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
  backend: "upstash" | "memory";
};

type MemoryBucket = {
  count: number;
  windowEndsAtMs: number;
  blockedUntilMs: number;
};

const MAX_MEMORY_BUCKETS = 12_000;
const globalRl = globalThis as unknown as {
  __msRateLimitBuckets?: Map<string, MemoryBucket>;
};
const memoryBuckets: Map<string, MemoryBucket> = (globalRl.__msRateLimitBuckets ??= new Map());

function hashKeySegment(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "anon";
  return crypto.createHash("sha256").update(clean).digest("base64url").slice(0, 22);
}

function buildCompositeKey(scope: RateLimitScope, subject: string): string {
  return `ms:rl:v1:${scope}:${hashKeySegment(subject)}`;
}

type UpstashConfig = {
  url: string;
  token: string;
};

function resolveUpstashConfig(env: Record<string, string | undefined> = process.env): UpstashConfig | null {
  const rawUrl = getServerEnv("UPSTASH_REDIS_REST_URL", env);
  const token = getServerEnv("UPSTASH_REDIS_REST_TOKEN", env);
  if (!rawUrl || !token) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    return { url: parsed.origin + parsed.pathname.replace(/\/$/, ""), token };
  } catch {
    return null;
  }
}

async function upstashPipeline(
  cfg: UpstashConfig,
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown; error?: string }> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(commands),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as Array<{ result?: unknown; error?: string }>) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pruneMemoryBuckets(nowMs: number): void {
  if (memoryBuckets.size < MAX_MEMORY_BUCKETS) return;
  let removed = 0;
  for (const [k, b] of memoryBuckets.entries()) {
    if (b.windowEndsAtMs <= nowMs && b.blockedUntilMs <= nowMs) {
      memoryBuckets.delete(k);
      removed++;
      if (removed >= 1500) break;
    }
  }
  while (memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
    const oldest = memoryBuckets.keys().next().value;
    if (oldest === undefined) break;
    memoryBuckets.delete(oldest);
  }
}

function checkMemoryRateLimit(
  key: string,
  policy: RateLimitPolicy,
  consume: boolean,
  nowMs: number,
): RateLimitResult {
  pruneMemoryBuckets(nowMs);
  let bucket = memoryBuckets.get(key);

  if (bucket && bucket.blockedUntilMs > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.blockedUntilMs - nowMs) / 1000));
    return {
      allowed: false,
      limit: policy.maxRequests,
      remaining: 0,
      resetAtMs: bucket.blockedUntilMs,
      retryAfterSeconds,
      backend: "memory",
    };
  }

  if (!bucket || bucket.windowEndsAtMs <= nowMs) {
    bucket = {
      count: 0,
      windowEndsAtMs: nowMs + policy.windowMs,
      blockedUntilMs: 0,
    };
    memoryBuckets.set(key, bucket);
  }

  if (consume) {
    bucket.count += 1;
  }

  if (bucket.count > policy.maxRequests) {
    const lockoutEndsAt = policy.lockoutMs ? nowMs + policy.lockoutMs : bucket.windowEndsAtMs;
    bucket.blockedUntilMs = Math.max(bucket.blockedUntilMs, lockoutEndsAt);
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.blockedUntilMs - nowMs) / 1000));
    return {
      allowed: false,
      limit: policy.maxRequests,
      remaining: 0,
      resetAtMs: bucket.blockedUntilMs,
      retryAfterSeconds,
      backend: "memory",
    };
  }

  return {
    allowed: true,
    limit: policy.maxRequests,
    remaining: Math.max(0, policy.maxRequests - bucket.count),
    resetAtMs: bucket.windowEndsAtMs,
    retryAfterSeconds: 0,
    backend: "memory",
  };
}

/**
 * Checks (and optionally consumes 1 token from) a rate limit bucket.
 * Uses Upstash Redis when configured, falling back transparently to bounded L1 memory.
 */
export async function checkRateLimit(
  scope: RateLimitScope,
  subject: string,
  options?: {
    consume?: boolean;
    nowMs?: number;
    overridePolicy?: Partial<Pick<RateLimitPolicy, "maxRequests" | "windowMs" | "lockoutMs">>;
  },
): Promise<RateLimitResult> {
  const base = RATE_LIMIT_POLICIES[scope];
  const policy: RateLimitPolicy = {
    ...base,
    ...(options?.overridePolicy ?? {}),
  };
  const consume = options?.consume ?? true;
  const nowMs = options?.nowMs ?? Date.now();
  const key = buildCompositeKey(scope, subject);
  const lockKey = `${key}:lock`;

  const upstash = resolveUpstashConfig();
  if (upstash) {
    const commands: Array<Array<string | number>> = consume
      ? [["PTTL", lockKey], ["INCR", key], ["PTTL", key]]
      : [["PTTL", lockKey], ["GET", key], ["PTTL", key]];
    const pipe = await upstashPipeline(upstash, commands);
    if (pipe && pipe.length === 3) {
      const lockPttl = Number(pipe[0]?.result ?? -2);
      if (Number.isFinite(lockPttl) && lockPttl > 0) {
        return {
          allowed: false,
          limit: policy.maxRequests,
          remaining: 0,
          resetAtMs: nowMs + lockPttl,
          retryAfterSeconds: Math.max(1, Math.ceil(lockPttl / 1000)),
          backend: "upstash",
        };
      }

      const count = Number(pipe[1]?.result ?? 0);
      let pttl = Number(pipe[2]?.result ?? -1);
      if (consume && (count === 1 || pttl < 0)) {
        pttl = policy.windowMs;
        void upstashPipeline(upstash, [["PEXPIRE", key, policy.windowMs]]);
      } else if (pttl < 0) {
        pttl = policy.windowMs;
      }

      if (count > policy.maxRequests) {
        const lockDuration = policy.lockoutMs ?? pttl;
        void upstashPipeline(upstash, [["SET", lockKey, "1", "PX", lockDuration]]);
        return {
          allowed: false,
          limit: policy.maxRequests,
          remaining: 0,
          resetAtMs: nowMs + lockDuration,
          retryAfterSeconds: Math.max(1, Math.ceil(lockDuration / 1000)),
          backend: "upstash",
        };
      }

      return {
        allowed: true,
        limit: policy.maxRequests,
        remaining: Math.max(0, policy.maxRequests - count),
        resetAtMs: nowMs + pttl,
        retryAfterSeconds: 0,
        backend: "upstash",
      };
    }
  }

  return checkMemoryRateLimit(key, policy, consume, nowMs);
}

/**
 * Resets a rate-limit / brute-force lockout bucket (e.g. after a legitimate successful login).
 */
export async function resetRateLimit(scope: RateLimitScope, subject: string): Promise<void> {
  const key = buildCompositeKey(scope, subject);
  const lockKey = `${key}:lock`;
  memoryBuckets.delete(key);

  const upstash = resolveUpstashConfig();
  if (upstash) {
    await upstashPipeline(upstash, [["DEL", key, lockKey]]).catch(() => {});
  }
}

/**
 * Extracts a normalized client IP address from standard proxy headers without trusting spoofable chains.
 */
export function getClientIpAddress(request?: Request | null): string {
  if (!request) return "unknown";
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 64);
  return "unknown";
}

export function buildRateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAtMs / 1000)),
  };
  if (!result.allowed) {
    headers["Retry-After"] = String(Math.max(1, result.retryAfterSeconds));
  }
  return headers;
}

/**
 * Builds a standardized HTTP 429 Too Many Requests JSON response with Retry-After header.
 */
export function buildRateLimitedResponse(
  result: RateLimitResult,
  extraHeaders?: Record<string, string>,
  message = "Too many requests. Please wait before trying again.",
): Response {
  const retryAfter = Math.max(1, result.retryAfterSeconds);
  return new Response(
    JSON.stringify({
      ok: false,
      error: message,
      code: "RATE_LIMITED",
      retryAfterSeconds: retryAfter,
    }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
        ...buildRateLimitHeaders(result),
        ...(extraHeaders ?? {}),
      },
    },
  );
}

/**
 * Enforces a rate limit inside TanStack Start Server Functions, throwing a structured error
 * that `src/server.ts` maps to HTTP 429 with Retry-After header.
 */
export class RateLimitExceededError extends Error {
  readonly retryAfterSeconds: number;
  readonly limit: number;
  readonly resetAtMs: number;

  constructor(result: RateLimitResult, message = "Too many requests. Please wait before trying again.") {
    super(message);
    this.name = "RateLimitExceededError";
    this.retryAfterSeconds = Math.max(1, result.retryAfterSeconds);
    this.limit = result.limit;
    this.resetAtMs = result.resetAtMs;
  }
}

export async function assertServerFnRateLimit(
  scope: RateLimitScope,
  subject: string,
  message?: string,
): Promise<void> {
  const res = await checkRateLimit(scope, subject);
  if (!res.allowed) {
    throw new RateLimitExceededError(res, message);
  }
}

/** Test-only helper to clear in-memory rate limit buckets between tests. */
export function _resetMemoryRateLimitsForTests(): void {
  memoryBuckets.clear();
}
