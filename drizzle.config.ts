import { defineConfig } from "drizzle-kit";

function resolveMigrationDatabaseUrl(): string {
  const candidates = [
    process.env["DATABASE_URL"],
    process.env["SUPABASE_DB_URL"],
    process.env["POSTGRES_URL"],
  ];
  for (const raw of candidates) {
    const trimmed = raw?.trim().replace(/^copy\s+/i, "").trim();
    if (!trimmed) continue;
    if (/^postgres(ql)?:\/\//i.test(trimmed)) return trimmed;
    console.warn(
      "[Drizzle] Ignoring non-PostgreSQL DATABASE_URL (expected postgres:// or postgresql://, not an https:// API URL).",
    );
  }
  return "";
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./drizzle/schema.ts",
  out: "./drizzle/migrations",
  dbCredentials: {
    url: resolveMigrationDatabaseUrl(),
  },
});
