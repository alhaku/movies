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

export function getDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env === process.env) {
    ensureLocalEnvLoaded();
  }
  const projectRef = resolveServerSupabaseConfig(env).projectRef;
  const candidates = [env["DATABASE_URL"], env["SUPABASE_DB_URL"], env["POSTGRES_URL"]];
  for (const raw of candidates) {
    const normalized = normalizeDatabaseUrl(raw, projectRef);
    if (normalized) return normalized;
  }
  return null;
}

export function isDrizzleDatabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getDatabaseUrl(env) !== null;
}

function isLocalDatabaseHost(connectionString: string): boolean {
  try {
    const host = new URL(connectionString).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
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

  if (lower.includes("password authentication failed") || lower.includes("auth_failed")) {
    const bracketHint = meta.hasBracketedPassword
      ? " Remove the [ ] brackets around your password in DATABASE_URL."
      : "";
    return `Password authentication failed for user "${meta.user}" on ${meta.host}.${bracketHint} Copy the Transaction Pooler URI (port 6543) from Supabase → Connect and verify your database password.`;
  }

  if (lower.includes("tenant or user not found")) {
    return `Supabase pooler rejected user "${meta.user}" on ${meta.host}. Use username postgres.<project-ref> from the Supabase Transaction Pooler URI (port 6543).`;
  }

  if (
    (lower.includes("enotfound") ||
      lower.includes("enetunreach") ||
      lower.includes("eai_again") ||
      lower.includes("econnrefused") ||
      lower.includes("etimedout") ||
      lower.includes("connect_timeout")) &&
    /^db\.[a-z0-9-]+\.supabase\.co$/i.test(meta.host)
  ) {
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
};

async function runSinglePgProbe(url: string): Promise<{
  database: string | null;
  tables: string[];
}> {
  const sqlClient = postgres(url, {
    prepare: false,
    max: 1,
    connect_timeout: 6,
    idle_timeout: 5,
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

  try {
    const res = await runSinglePgProbe(url);
    _resolvedWorkingUrl = url;
    const result: DrizzleConnectionTestResult = {
      configured: true,
      healthy: true,
      database: res.database,
      tables: res.tables,
      error: null,
    };
    _lastTestCache = { urlHash, checkedAt: Date.now(), result };
    return result;
  } catch (err) {
    // If the password was accidentally wrapped in `[...]` from Supabase's `[YOUR-PASSWORD]` template,
    // try once without the outer brackets before reporting an error.
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (
      meta.withoutBracketPasswordUrl &&
      (rawMsg.toLowerCase().includes("password authentication failed") ||
        rawMsg.toLowerCase().includes("auth_failed"))
    ) {
      try {
        const retryRes = await runSinglePgProbe(meta.withoutBracketPasswordUrl);
        _resolvedWorkingUrl = meta.withoutBracketPasswordUrl;
        const result: DrizzleConnectionTestResult = {
          configured: true,
          healthy: true,
          database: retryRes.database,
          tables: retryRes.tables,
          error: null,
        };
        _lastTestCache = { urlHash, checkedAt: Date.now(), result };
        return result;
      } catch {
        // Fall through to formatted original error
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

export function _resetDrizzleTestCacheForTests(): void {
  _lastTestCache = null;
  _resolvedWorkingUrl = null;
}

export { schema };
