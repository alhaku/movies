// Server-only Drizzle ORM PostgreSQL connection for the user's Supabase database.
// Never import this file in client components or browser routes.
import crypto from "node:crypto";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../drizzle/schema";
import { ensureLocalEnvLoaded } from "./env.server";
import { resolveServerSupabaseConfig } from "./supabase-url.server";

export type DrizzleDb = PostgresJsDatabase<typeof schema>;

let _client: ReturnType<typeof postgres> | undefined;
let _db: DrizzleDb | undefined;
let _resolvedWorkingUrl: string | null = null;
let _lastTestCache: {
  urlHash: string;
  checkedAt: number;
  result: DrizzleConnectionTestResult;
} | null = null;

const TEST_CACHE_TTL_MS = 60_000;

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function encodePasswordSegment(rawPassword: string): string {
  // Only percent-encode characters that break URL parsing (or stray '%' not already encoded)
  return rawPassword
    .replace(/%(?![0-9A-Fa-f]{2})/g, "%25")
    .replace(/@/g, "%40")
    .replace(/#/g, "%23")
    .replace(/\?/g, "%3F")
    .replace(/\//g, "%2F")
    .replace(/\s/g, "%20");
}

function parseRawPostgresParts(cleaned: string): {
  scheme: string;
  user: string;
  password: string | null;
  hostAndRest: string;
} | null {
  const schemeMatch = /^(postgres(?:ql)?):\/\/(.+)$/i.exec(cleaned);
  if (!schemeMatch || !schemeMatch[1] || !schemeMatch[2]) return null;
  const scheme = schemeMatch[1].toLowerCase();
  const remainder = schemeMatch[2];
  const atIndex = remainder.lastIndexOf("@");
  if (atIndex === -1) {
    return { scheme, user: "", password: null, hostAndRest: remainder };
  }
  const userInfo = remainder.slice(0, atIndex);
  const hostAndRest = remainder.slice(atIndex + 1);
  const colonIndex = userInfo.indexOf(":");
  if (colonIndex === -1) {
    return { scheme, user: userInfo, password: null, hostAndRest };
  }
  return {
    scheme,
    user: userInfo.slice(0, colonIndex),
    password: userInfo.slice(colonIndex + 1),
    hostAndRest,
  };
}

/**
 * Normalizes a PostgreSQL connection string:
 * - Strips surrounding quotes and accidental `copy ` prefixes
 * - Percent-encodes unescaped `@`, `#`, `?`, `/`, `%`, or spaces in passwords
 * - Upgrades bare `postgres` username to `postgres.<projectRef>` on Supabase Supavisor pooler hosts
 */
export function normalizeDatabaseUrl(
  raw: string | null | undefined,
  projectRef?: string | null,
): string | null {
  if (!raw) return null;
  const cleaned = stripOuterQuotes(raw).replace(/^copy\s+/i, "").trim();
  const unwrapped = stripOuterQuotes(cleaned);
  if (!unwrapped || !/^postgres(ql)?:\/\//i.test(unwrapped)) return null;

  const parts = parseRawPostgresParts(unwrapped);
  if (!parts) return unwrapped;

  let user = parts.user;
  const hostOnly = parts.hostAndRest.split(/[/?#]/)[0]?.split(":")[0]?.toLowerCase() ?? "";

  // Supabase Supavisor pooler (*.pooler.supabase.com) requires `postgres.<project-ref>`
  if (
    hostOnly.endsWith(".pooler.supabase.com") &&
    user === "postgres" &&
    projectRef &&
    /^[a-z0-9-]+$/i.test(projectRef)
  ) {
    user = `postgres.${projectRef}`;
  }

  const encodedPass = parts.password !== null ? encodePasswordSegment(parts.password) : null;
  const auth = user
    ? encodedPass !== null
      ? `${user}:${encodedPass}@`
      : `${user}@`
    : "";
  return `${parts.scheme}://${auth}${parts.hostAndRest}`;
}

const SUPABASE_DIRECT_HOST_RE = /^db\.([a-z0-9-]+)\.supabase\.co$/i;

// Ordered by highest probability first (Europe/Africa proximity first, then Americas & APAC)
const SUPABASE_POOLER_BATCHES: ReadonlyArray<ReadonlyArray<string>> = [
  ["eu-central-2", "eu-west-2", "eu-west-1", "eu-central-1", "eu-north-1", "eu-west-3"],
  ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "ap-south-1", "ap-southeast-1"],
  ["ap-northeast-1", "ap-southeast-2", "ca-central-1", "sa-east-1", "ap-northeast-2"],
];

const SUPABASE_POOLER_CLUSTER_RE = /^aws-([01])-([a-z0-9-]+)\.pooler\.supabase\.com$/i;

function buildSiblingPoolerUrl(poolerUrl: string): string | null {
  try {
    const parsed = new URL(poolerUrl);
    const match = SUPABASE_POOLER_CLUSTER_RE.exec(parsed.hostname);
    if (!match || !match[1] || !match[2]) return null;
    const siblingCluster = match[1] === "0" ? "1" : "0";
    parsed.hostname = `aws-${siblingCluster}-${match[2].toLowerCase()}.pooler.supabase.com`;
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractHost(connectionString: string): string {
  try {
    return new URL(connectionString).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isSupabaseDirectHost(host: string): boolean {
  return SUPABASE_DIRECT_HOST_RE.test(host);
}

function isSupabasePoolerHost(host: string): boolean {
  return host.endsWith(".pooler.supabase.com");
}

/**
 * Rewrites a direct IPv6-only Supabase URI (`db.<ref>.supabase.co:5432`) into an IPv4-compatible
 * Supavisor Transaction Pooler URI (`aws-<cluster>-<region>.pooler.supabase.com:6543`) while
 * preserving the password, database path, and query parameters.
 */
export function rewriteDirectUrlToPooler(
  directUrl: string,
  region: string,
  cluster: "aws-0" | "aws-1" = "aws-0",
): string | null {
  try {
    const parsed = new URL(directUrl);
    const match = SUPABASE_DIRECT_HOST_RE.exec(parsed.hostname);
    const projectRef = match?.[1];
    if (!projectRef) return null;

    const cleanRegion = region.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(cleanRegion)) return null;

    const copy = new URL(directUrl);
    const currentUser = decodeURIComponent(copy.username || "postgres");
    copy.username = currentUser.includes(".") ? currentUser : `${currentUser}.${projectRef}`;
    copy.hostname = `${cluster}-${cleanRegion}.pooler.supabase.com`;
    copy.port = "6543";
    return copy.toString();
  } catch {
    return null;
  }
}

/**
 * Generates batched IPv4 Supavisor Transaction Pooler candidate URIs for a direct IPv6-only
 * `db.<projectRef>.supabase.co` connection string.
 */
export function buildSupabasePoolerCandidateBatches(
  directUrl: string,
  preferredRegion?: string | null,
): string[][] {
  const host = extractHost(directUrl);
  if (!isSupabaseDirectHost(host)) return [];

  const batches: string[][] = [];
  const seen = new Set<string>();

  const addBatch = (regions: ReadonlyArray<string>) => {
    const urls: string[] = [];
    for (const region of regions) {
      for (const cluster of ["aws-0", "aws-1"] as const) {
        const candidate = rewriteDirectUrlToPooler(directUrl, region, cluster);
        if (candidate && !seen.has(candidate)) {
          seen.add(candidate);
          urls.push(candidate);
        }
      }
    }
    if (urls.length > 0) batches.push(urls);
  };

  if (preferredRegion && /^[a-z0-9-]+$/i.test(preferredRegion.trim())) {
    addBatch([preferredRegion.trim().toLowerCase()]);
  }
  for (const regionBatch of SUPABASE_POOLER_BATCHES) {
    addBatch(regionBatch);
  }
  return batches;
}

export function getDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env === process.env) {
    ensureLocalEnvLoaded();
  }
  const projectRef = resolveServerSupabaseConfig(env).projectRef;
  const rawCandidates = [
    env["DATABASE_POOLER_URL"],
    env["SUPABASE_POOLER_URL"],
    env["DATABASE_URL"],
    env["SUPABASE_DB_URL"],
    env["POSTGRES_PRISMA_URL"],
    env["POSTGRES_URL"],
  ];

  const normalizedCandidates: string[] = [];
  for (const raw of rawCandidates) {
    const normalized = normalizeDatabaseUrl(raw, projectRef);
    if (normalized) normalizedCandidates.push(normalized);
  }
  if (normalizedCandidates.length === 0) return null;

  // Prefer any explicit IPv4 Supavisor pooler URI over an IPv6-only `db.<ref>.supabase.co` URI
  const poolerCandidate = normalizedCandidates.find((c) => isSupabasePoolerHost(extractHost(c)));
  if (poolerCandidate) return poolerCandidate;

  const first = normalizedCandidates[0]!;
  const explicitRegion = env["SUPABASE_DB_REGION"]?.trim();
  if (explicitRegion && isSupabaseDirectHost(extractHost(first))) {
    const rewritten = rewriteDirectUrlToPooler(first, explicitRegion, "aws-0");
    if (rewritten) return rewritten;
  }

  return first;
}

export function getResolvedDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env === process.env && _resolvedWorkingUrl) {
    return _resolvedWorkingUrl;
  }
  return getDatabaseUrl(env);
}

export function isDrizzleDatabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getDatabaseUrl(env) !== null;
}

function isLocalDatabaseHost(connectionString: string): boolean {
  const host = extractHost(connectionString);
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function inspectDatabaseUrlMeta(connectionString: string): {
  host: string;
  port: string;
  user: string;
  isPlaceholderPassword: boolean;
  hasBracketedPassword: boolean;
  withoutBracketPasswordUrl: string | null;
} {
  try {
    const parsed = new URL(connectionString);
    const decodedPass = decodeURIComponent(parsed.password || "");
    const upper = decodedPass.toUpperCase();
    const isPlaceholderPassword =
      upper === "[YOUR-PASSWORD]" ||
      upper === "YOUR-PASSWORD" ||
      upper === "[PASSWORD]" ||
      upper === "YOUR_PASSWORD";
    const hasBracketedPassword =
      !isPlaceholderPassword &&
      decodedPass.length > 2 &&
      decodedPass.startsWith("[") &&
      decodedPass.endsWith("]");
    let withoutBracketPasswordUrl: string | null = null;
    if (hasBracketedPassword) {
      const alt = new URL(connectionString);
      alt.password = decodedPass.slice(1, -1);
      withoutBracketPasswordUrl = alt.toString();
    }
    return {
      host: parsed.hostname,
      port: parsed.port || "5432",
      user: decodeURIComponent(parsed.username || ""),
      isPlaceholderPassword,
      hasBracketedPassword,
      withoutBracketPasswordUrl,
    };
  } catch {
    return {
      host: "database",
      port: "5432",
      user: "postgres",
      isPlaceholderPassword: false,
      hasBracketedPassword: false,
      withoutBracketPasswordUrl: null,
    };
  }
}

function isTenantNotFoundError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("tenant or user not found") ||
    (lower.includes("tenant/user") && lower.includes("not found"))
  );
}

function isNetworkUnreachableError(message: string): boolean {
  if (isTenantNotFoundError(message)) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes("enotfound") ||
    lower.includes("enetunreach") ||
    lower.includes("ehostunreach") ||
    lower.includes("eai_again") ||
    lower.includes("enodata") ||
    lower.includes("eaddrnotavail") ||
    lower.includes("econnrefused") ||
    lower.includes("etimedout") ||
    lower.includes("connect_timeout")
  );
}

function isPasswordAuthError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("password authentication failed") || lower.includes("auth_failed");
}

function sanitizeErrorText(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, "postgresql://***@");
}

export function formatDrizzleConnectionError(err: unknown, connectionString: string): string {
  const rawMessage = sanitizeErrorText(err instanceof Error ? err.message : String(err));
  const lower = rawMessage.toLowerCase();
  const meta = inspectDatabaseUrlMeta(connectionString);

  if (meta.isPlaceholderPassword) {
    return "DATABASE_URL still contains the [YOUR-PASSWORD] placeholder. Replace it with your actual Supabase database password.";
  }

  if (isPasswordAuthError(lower)) {
    const bracketHint = meta.hasBracketedPassword
      ? " Remove the [ ] brackets around your password in DATABASE_URL."
      : "";
    return `Password authentication failed for user "${meta.user}" on ${meta.host}.${bracketHint} Copy the Transaction Pooler URI (port 6543) from Supabase → Connect and verify your database password.`;
  }

  if (isTenantNotFoundError(lower)) {
    return `Supabase pooler rejected user "${meta.user}" on ${meta.host}. Use username postgres.<project-ref> from the Supabase Transaction Pooler URI (port 6543).`;
  }

  if (isNetworkUnreachableError(lower) && isSupabaseDirectHost(meta.host)) {
    return `Direct host ${meta.host} could not be reached (often IPv6-only). Switch DATABASE_URL to Supabase's IPv4-compatible Transaction Pooler URI (*.pooler.supabase.com:6543).`;
  }

  return rawMessage;
}

export function getDrizzleDb(): DrizzleDb {
  if (_db) return _db;
  const url = _resolvedWorkingUrl || getDatabaseUrl();
  if (!url) {
    throw new Error(
      "DATABASE_URL is not configured. Set a valid PostgreSQL connection string (postgresql://...) from your Supabase project settings.",
    );
  }

  // prepare: false ensures compatibility with Supabase Transaction Pooler (Supavisor port 6543)
  // as well as direct PostgreSQL connections (port 5432).
  _client = postgres(url, {
    prepare: false,
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: isLocalDatabaseHost(url) ? false : "require",
  });
  _db = drizzle(_client, { schema });
  return _db;
}

export const db: DrizzleDb = new Proxy({} as DrizzleDb, {
  get(_, prop, receiver) {
    return Reflect.get(getDrizzleDb(), prop, receiver);
  },
});

export type DrizzleConnectionTestResult = {
  configured: boolean;
  healthy: boolean;
  database: string | null;
  tables: string[];
  error: string | null;
  resolvedHost?: string | null;
  usedPoolerFallback?: boolean;
};

async function runSinglePgProbe(
  url: string,
  connectTimeoutSec = 6,
): Promise<{
  database: string | null;
  tables: string[];
}> {
  const sqlClient = postgres(url, {
    prepare: false,
    max: 1,
    connect_timeout: connectTimeoutSec,
    idle_timeout: 4,
    ssl: isLocalDatabaseHost(url) ? false : "require",
  });
  try {
    const [meta] = await sqlClient<{ current_database: string }[]>`
      SELECT current_database()
    `;
    const tableRows = await sqlClient<{ table_name: string }[]>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `;
    return {
      database: meta?.current_database ?? null,
      tables: tableRows.map((r) => r.table_name),
    };
  } finally {
    await sqlClient.end({ timeout: 2 }).catch(() => {});
  }
}

async function discoverWorkingSupavisorPooler(directUrl: string): Promise<{
  url: string;
  database: string | null;
  tables: string[];
} | null> {
  // Never perform live internet region sweeps inside unit test runs
  if (process.env["VITEST"] || process.env["NODE_ENV"] === "test") {
    return null;
  }

  const preferredRegion = process.env["SUPABASE_DB_REGION"] ?? null;
  const batches = buildSupabasePoolerCandidateBatches(directUrl, preferredRegion);
  if (batches.length === 0) return null;

  let authFailedCandidateUrl: string | null = null;
  let authFailedErr: unknown = null;

  for (const batch of batches) {
    try {
      const winner = await Promise.any(
        batch.map(async (candidateUrl) => {
          try {
            const res = await runSinglePgProbe(candidateUrl, 4);
            return { url: candidateUrl, database: res.database, tables: res.tables };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (isPasswordAuthError(msg)) {
              // Tenant WAS matched on this exact regional pooler! Try bracket-stripped password once.
              const alt = inspectDatabaseUrlMeta(candidateUrl).withoutBracketPasswordUrl;
              if (alt) {
                try {
                  const res = await runSinglePgProbe(alt, 4);
                  return { url: alt, database: res.database, tables: res.tables };
                } catch (altErr) {
                  authFailedCandidateUrl = candidateUrl;
                  authFailedErr = altErr;
                  throw altErr;
                }
              }
              authFailedCandidateUrl = candidateUrl;
              authFailedErr = err;
            }
            throw err;
          }
        }),
      );
      return winner;
    } catch {
      // If we matched the tenant region but authentication failed, stop scanning other regions
      if (authFailedCandidateUrl && authFailedErr) {
        throw new Error(formatDrizzleConnectionError(authFailedErr, authFailedCandidateUrl));
      }
    }
  }

  return null;
}

function resetDrizzleSingletonIfUrlChanged(newUrl: string): void {
  if (_resolvedWorkingUrl === newUrl) return;
  _resolvedWorkingUrl = newUrl;
  const oldClient = _client;
  _client = undefined;
  _db = undefined;
  if (oldClient) {
    void oldClient.end({ timeout: 2 }).catch(() => {});
  }
}

export async function testDrizzleConnection(
  options?: { force?: boolean },
): Promise<DrizzleConnectionTestResult> {
  const url = getDatabaseUrl();
  if (!url) {
    return {
      configured: false,
      healthy: false,
      database: null,
      tables: [],
      error: "DATABASE_URL is not set in server environment variables.",
    };
  }

  const meta = inspectDatabaseUrlMeta(url);
  if (meta.isPlaceholderPassword) {
    return {
      configured: true,
      healthy: false,
      database: null,
      tables: [],
      error: formatDrizzleConnectionError(new Error("placeholder"), url),
    };
  }

  const urlHash = crypto.createHash("sha256").update(url).digest("hex");
  if (
    !options?.force &&
    _lastTestCache &&
    _lastTestCache.urlHash === urlHash &&
    Date.now() - _lastTestCache.checkedAt < TEST_CACHE_TTL_MS
  ) {
    return _lastTestCache.result;
  }

  // If we already discovered a working IPv4 pooler URL for this process, probe it directly first
  const primaryUrl = _resolvedWorkingUrl || url;
  const startedWithFallback = Boolean(_resolvedWorkingUrl && _resolvedWorkingUrl !== url);

  try {
    const res = await runSinglePgProbe(primaryUrl);
    resetDrizzleSingletonIfUrlChanged(primaryUrl);
    const result: DrizzleConnectionTestResult = {
      configured: true,
      healthy: true,
      database: res.database,
      tables: res.tables,
      error: null,
      resolvedHost: extractHost(primaryUrl),
      usedPoolerFallback: startedWithFallback,
    };
    _lastTestCache = { urlHash, checkedAt: Date.now(), result };
    return result;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);

    // 1. Bracketed password retry (`[my-pass]` accidentally left from `[YOUR-PASSWORD]` template)
    if (meta.withoutBracketPasswordUrl && isPasswordAuthError(rawMsg)) {
      try {
        const retryRes = await runSinglePgProbe(meta.withoutBracketPasswordUrl);
        resetDrizzleSingletonIfUrlChanged(meta.withoutBracketPasswordUrl);
        const result: DrizzleConnectionTestResult = {
          configured: true,
          healthy: true,
          database: retryRes.database,
          tables: retryRes.tables,
          error: null,
          resolvedHost: extractHost(meta.withoutBracketPasswordUrl),
          usedPoolerFallback: false,
        };
        _lastTestCache = { urlHash, checkedAt: Date.now(), result };
        return result;
      } catch {
        // Fall through
      }
    }

    // 1b. Supavisor cluster swap (aws-0 <-> aws-1) when a pooler URI hits tenant/user not found
    if (
      isTenantNotFoundError(rawMsg) &&
      !(process.env["VITEST"] || process.env["NODE_ENV"] === "test")
    ) {
      const siblingUrl = buildSiblingPoolerUrl(primaryUrl);
      if (siblingUrl) {
        try {
          const retryRes = await runSinglePgProbe(siblingUrl, 5);
          resetDrizzleSingletonIfUrlChanged(siblingUrl);
          const result: DrizzleConnectionTestResult = {
            configured: true,
            healthy: true,
            database: retryRes.database,
            tables: retryRes.tables,
            error: null,
            resolvedHost: extractHost(siblingUrl),
            usedPoolerFallback: true,
          };
          _lastTestCache = { urlHash, checkedAt: Date.now(), result };
          return result;
        } catch {
          // Fall through
        }
      }
    }

    // 2. IPv6-only direct Supabase host (`db.<projectRef>.supabase.co`) -> automatically discover
    //    the matching IPv4-compatible Supavisor Transaction Pooler host (`*.pooler.supabase.com:6543`)!
    if (isSupabaseDirectHost(meta.host) && isNetworkUnreachableError(rawMsg)) {
      try {
        const discovered = await discoverWorkingSupavisorPooler(url);
        if (discovered) {
          resetDrizzleSingletonIfUrlChanged(discovered.url);
          const result: DrizzleConnectionTestResult = {
            configured: true,
            healthy: true,
            database: discovered.database,
            tables: discovered.tables,
            error: null,
            resolvedHost: extractHost(discovered.url),
            usedPoolerFallback: true,
          };
          _lastTestCache = { urlHash, checkedAt: Date.now(), result };
          return result;
        }
      } catch (poolerErr) {
        const result: DrizzleConnectionTestResult = {
          configured: true,
          healthy: false,
          database: null,
          tables: [],
          error: poolerErr instanceof Error ? poolerErr.message : String(poolerErr),
        };
        _lastTestCache = { urlHash, checkedAt: Date.now(), result };
        return result;
      }
    }

    const result: DrizzleConnectionTestResult = {
      configured: true,
      healthy: false,
      database: null,
      tables: [],
      error: formatDrizzleConnectionError(err, url),
    };
    _lastTestCache = { urlHash, checkedAt: Date.now(), result };
    return result;
  }
}

/**
 * Executes idempotent PostgreSQL DDL/setup SQL using the resolved working connection string
 * (including automatic bracketed-password retry and IPv4 Supavisor pooler fallback for IPv6-only
 * `db.<ref>.supabase.co` hosts).
 */
export async function executeDatabaseSql(sqlText: string): Promise<{
  ok: boolean;
  error: string | null;
  usedPoolerFallback: boolean;
}> {
  const configuredUrl = getDatabaseUrl();
  if (!configuredUrl) {
    return {
      ok: false,
      error:
        "DATABASE_URL is not configured on the server. Set your Supabase Transaction Pooler URI or run the setup SQL once in Supabase SQL Editor.",
      usedPoolerFallback: false,
    };
  }

  let targetUrl = _resolvedWorkingUrl || configuredUrl;
  let usedPoolerFallback = Boolean(_resolvedWorkingUrl && _resolvedWorkingUrl !== configuredUrl);

  const runSql = async (url: string) => {
    const sqlClient = postgres(url, {
      prepare: false,
      max: 1,
      connect_timeout: 8,
      idle_timeout: 5,
      ssl: isLocalDatabaseHost(url) ? false : "require",
    });
    try {
      await sqlClient.unsafe(sqlText);
    } finally {
      await sqlClient.end({ timeout: 2 }).catch(() => {});
    }
  };

  try {
    await runSql(targetUrl);
    resetDrizzleSingletonIfUrlChanged(targetUrl);
    return { ok: true, error: null, usedPoolerFallback };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const meta = inspectDatabaseUrlMeta(targetUrl);

    if (meta.withoutBracketPasswordUrl && isPasswordAuthError(rawMsg)) {
      try {
        await runSql(meta.withoutBracketPasswordUrl);
        resetDrizzleSingletonIfUrlChanged(meta.withoutBracketPasswordUrl);
        return { ok: true, error: null, usedPoolerFallback };
      } catch (retryErr) {
        return {
          ok: false,
          error: formatDrizzleConnectionError(retryErr, meta.withoutBracketPasswordUrl),
          usedPoolerFallback,
        };
      }
    }

    if (
      isTenantNotFoundError(rawMsg) &&
      !(process.env["VITEST"] || process.env["NODE_ENV"] === "test")
    ) {
      const siblingUrl = buildSiblingPoolerUrl(targetUrl);
      if (siblingUrl) {
        try {
          await runSql(siblingUrl);
          resetDrizzleSingletonIfUrlChanged(siblingUrl);
          return { ok: true, error: null, usedPoolerFallback: true };
        } catch {
          // Fall through
        }
      }
    }

    if (isSupabaseDirectHost(meta.host) && isNetworkUnreachableError(rawMsg)) {
      try {
        const discovered = await discoverWorkingSupavisorPooler(configuredUrl);
        if (discovered) {
          targetUrl = discovered.url;
          usedPoolerFallback = true;
          await runSql(targetUrl);
          resetDrizzleSingletonIfUrlChanged(targetUrl);
          return { ok: true, error: null, usedPoolerFallback: true };
        }
      } catch (poolerErr) {
        return {
          ok: false,
          error: poolerErr instanceof Error ? poolerErr.message : String(poolerErr),
          usedPoolerFallback: true,
        };
      }
    }

    return {
      ok: false,
      error: formatDrizzleConnectionError(err, targetUrl),
      usedPoolerFallback,
    };
  }
}

export function _resetDrizzleTestCacheForTests(): void {
  _lastTestCache = null;
  _resolvedWorkingUrl = null;
}

export { schema };
