// Server-only Drizzle ORM PostgreSQL connection for the user's Supabase database.
// Never import this file in client components or browser routes.
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../drizzle/schema";
import { ensureLocalEnvLoaded } from "./env.server";

export type DrizzleDb = PostgresJsDatabase<typeof schema>;

let _client: ReturnType<typeof postgres> | undefined;
let _db: DrizzleDb | undefined;

export function getDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env === process.env) {
    ensureLocalEnvLoaded();
  }
  const candidates = [env["DATABASE_URL"], env["SUPABASE_DB_URL"], env["POSTGRES_URL"]];
  for (const raw of candidates) {
    const trimmed = raw?.trim().replace(/^copy\s+/i, "").trim();
    if (!trimmed) continue;
    if (/^postgres(ql)?:\/\//i.test(trimmed)) return trimmed;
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

export function getDrizzleDb(): DrizzleDb {
  if (_db) return _db;
  const url = getDatabaseUrl();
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

export async function testDrizzleConnection(): Promise<DrizzleConnectionTestResult> {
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

  try {
    const sqlClient = postgres(url, {
      prepare: false,
      max: 1,
      connect_timeout: 8,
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
        configured: true,
        healthy: true,
        database: meta?.current_database ?? null,
        tables: tableRows.map((r) => r.table_name),
        error: null,
      };
    } finally {
      await sqlClient.end({ timeout: 3 }).catch(() => {});
    }
  } catch (err) {
    return {
      configured: true,
      healthy: false,
      database: null,
      tables: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export { schema };
