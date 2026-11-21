import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "drizzle-kit";

function loadLocalEnvFiles() {
  for (const file of [".env.local", ".env"]) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        value = value.slice(1, -1);
      }
      if (key && !process.env[key]?.trim() && value.trim()) {
        process.env[key] = value;
      }
    }
  }
}

loadLocalEnvFiles();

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
