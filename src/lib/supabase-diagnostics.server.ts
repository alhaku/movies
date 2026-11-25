// Server-only Supabase & Drizzle PostgreSQL credential and connectivity diagnostics.
// Never import this file in client components or log raw keys/passwords.
import {
  extractProjectRef,
  hasUnexpectedSupabasePath,
  isLovableManagedUrl,
  isOpaqueSupabaseApiKey,
  normalizeSupabaseUrl,
} from "./supabase-config";
import { resolveServerSupabaseConfig } from "./supabase-url.server";
import { getDatabaseUrl, testDrizzleConnection } from "./db.server";

export type KeyMetadata = {
  present: boolean;
  format: "jwt" | "sb_publishable" | "sb_secret" | "unknown" | "missing";
  role: string | null;
  projectRef: string | null;
};

export type SupabaseEnvAudit = {
  mode: "supabase" | "local-fallback";
  resolvedUrl: string | null;
  resolvedProjectRef: string | null;
  projectId: string | null;
  viteProjectId: string | null;
  supabaseUrlOrigin: string | null;
  viteSupabaseUrlOrigin: string | null;
  staleLovableUrlIgnored: boolean;
  publishableKey: KeyMetadata;
  vitePublishableKey: KeyMetadata;
  serviceRoleKey: KeyMetadata;
  drizzleDbConfigured: boolean;
  drizzleDbValidProtocol: boolean;
  issues: string[];
};

export type SupabaseConnectivityReport = SupabaseEnvAudit & {
  authHealthy: boolean;
  authError: string | null;
  browserPublishableHealthy: boolean;
  browserPublishableError: string | null;
  restHealthy: boolean;
  restError: string | null;
  serviceRoleHealthy: boolean;
  serviceRoleError: string | null;
  drizzleHealthy: boolean;
  drizzleError: string | null;
  drizzleResolvedHost?: string | null;
  drizzleUsedPoolerFallback?: boolean;
  discoveredProjectHost: string | null;
  discoveredPublicTables: string[];
};

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function inspectSupabaseKey(raw?: string | null): KeyMetadata {
  const value = raw?.trim();
  if (!value) {
    return { present: false, format: "missing", role: null, projectRef: null };
  }
  const payload = decodeJwtPayload(value);
  if (payload) {
    return {
      present: true,
      format: "jwt",
      role: typeof payload["role"] === "string" ? payload["role"] : null,
      projectRef: typeof payload["ref"] === "string" ? payload["ref"] : null,
    };
  }
  if (value.startsWith("sb_publishable_")) {
    return { present: true, format: "sb_publishable", role: "anon", projectRef: null };
  }
  if (value.startsWith("sb_secret_")) {
    return { present: true, format: "sb_secret", role: "service_role", projectRef: null };
  }
  return { present: true, format: "unknown", role: null, projectRef: null };
}

export function auditSupabaseEnvConfig(
  env: Record<string, string | undefined> = process.env,
): SupabaseEnvAudit {
  const resolved = resolveServerSupabaseConfig(env);
  const rawServerUrl = env["SUPABASE_URL"]?.trim();
  const rawViteUrl = env["VITE_SUPABASE_URL"]?.trim();
  const projectId = env["SUPABASE_PROJECT_ID"]?.trim() || null;
  const viteProjectId = env["VITE_SUPABASE_PROJECT_ID"]?.trim() || null;

  const supabaseUrlOrigin = normalizeSupabaseUrl(rawServerUrl);
  const viteSupabaseUrlOrigin = normalizeSupabaseUrl(rawViteUrl);

  const publishableKey = inspectSupabaseKey(env["SUPABASE_PUBLISHABLE_KEY"]);
  const vitePublishableKey = inspectSupabaseKey(env["VITE_SUPABASE_PUBLISHABLE_KEY"]);
  const serviceRoleKey = inspectSupabaseKey(env["SUPABASE_SERVICE_ROLE_KEY"]);

  const rawDbUrl =
    env["DATABASE_URL"]?.trim() ||
    env["SUPABASE_DB_URL"]?.trim() ||
    env["POSTGRES_URL"]?.trim() ||
    "";
  const drizzleDbConfigured = rawDbUrl.length > 0;
  const drizzleDbValidProtocol = getDatabaseUrl(env) !== null;

  const issues: string[] = [];

  if (!resolved.url || (!publishableKey.present && !vitePublishableKey.present && !serviceRoleKey.present)) {
    return {
      mode: "local-fallback",
      resolvedUrl: null,
      resolvedProjectRef: null,
      projectId,
      viteProjectId,
      supabaseUrlOrigin,
      viteSupabaseUrlOrigin,
      staleLovableUrlIgnored: resolved.staleLovableUrlIgnored,
      publishableKey,
      vitePublishableKey,
      serviceRoleKey,
      drizzleDbConfigured,
      drizzleDbValidProtocol,
      issues: [
        "SUPABASE_URL and Supabase keys are not set in environment variables; running in local fallback mode.",
      ],
    };
  }

  if (isLovableManagedUrl(rawServerUrl)) {
    issues.push(
      `SUPABASE_URL still points to a legacy Lovable Cloud proxy (${supabaseUrlOrigin}). Update SUPABASE_URL to ${resolved.url}.`,
    );
  }
  if (isLovableManagedUrl(rawViteUrl)) {
    issues.push(
      `VITE_SUPABASE_URL still points to a legacy Lovable Cloud proxy (${viteSupabaseUrlOrigin}). Update VITE_SUPABASE_URL to ${resolved.url}.`,
    );
  }
  if (hasUnexpectedSupabasePath(rawServerUrl)) {
    issues.push(
      `SUPABASE_URL includes an API path suffix; set it to the project origin only (${supabaseUrlOrigin}).`,
    );
  }
  if (hasUnexpectedSupabasePath(rawViteUrl)) {
    issues.push(
      `VITE_SUPABASE_URL includes an API path suffix (e.g. /rest/v1/); set it to the project origin only (${viteSupabaseUrlOrigin}).`,
    );
  }
  if (
    viteSupabaseUrlOrigin &&
    supabaseUrlOrigin &&
    !isLovableManagedUrl(rawServerUrl) &&
    !isLovableManagedUrl(rawViteUrl) &&
    viteSupabaseUrlOrigin !== supabaseUrlOrigin
  ) {
    issues.push(
      `SUPABASE_URL (${supabaseUrlOrigin}) does not match VITE_SUPABASE_URL (${viteSupabaseUrlOrigin}).`,
    );
  }

  const normalizedProjectId = extractProjectRef(projectId);
  const normalizedViteProjectId = extractProjectRef(viteProjectId);
  if (viteProjectId && viteProjectId.includes("://")) {
    issues.push(
      `VITE_SUPABASE_PROJECT_ID contains a full URL instead of the bare project ref (${normalizedViteProjectId ?? resolved.projectRef ?? "project-ref"}).`,
    );
  }
  if (
    resolved.projectRef &&
    normalizedProjectId &&
    normalizedProjectId !== resolved.projectRef
  ) {
    issues.push(
      `SUPABASE_PROJECT_ID (${normalizedProjectId}) does not match active Supabase project (${resolved.projectRef}).`,
    );
  }

  if (
    env["SUPABASE_PUBLISHABLE_KEY"] &&
    env["VITE_SUPABASE_PUBLISHABLE_KEY"] &&
    env["SUPABASE_PUBLISHABLE_KEY"].trim() !== env["VITE_SUPABASE_PUBLISHABLE_KEY"].trim()
  ) {
    issues.push(
      "VITE_SUPABASE_PUBLISHABLE_KEY does not match SUPABASE_PUBLISHABLE_KEY. Update VITE_SUPABASE_PUBLISHABLE_KEY to your active Supabase project's publishable key so browser auth works.",
    );
  }

  if (publishableKey.role === "service_role" || publishableKey.format === "sb_secret") {
    issues.push(
      "CRITICAL: SUPABASE_PUBLISHABLE_KEY is a privileged service-role/secret key and must NOT be used as a publishable key.",
    );
  }
  if (vitePublishableKey.role === "service_role" || vitePublishableKey.format === "sb_secret") {
    issues.push(
      "CRITICAL: VITE_SUPABASE_PUBLISHABLE_KEY exposes a privileged service-role/secret key in the client bundle.",
    );
  }

  const expectedRef = resolved.projectRef;
  if (expectedRef && publishableKey.projectRef && publishableKey.projectRef !== expectedRef) {
    issues.push(
      `SUPABASE_PUBLISHABLE_KEY belongs to project "${publishableKey.projectRef}", expected "${expectedRef}".`,
    );
  }

  if (!serviceRoleKey.present) {
    issues.push("SUPABASE_SERVICE_ROLE_KEY is missing in server environment secrets.");
  } else {
    if (serviceRoleKey.format === "sb_publishable" || serviceRoleKey.role === "anon") {
      issues.push(
        "SUPABASE_SERVICE_ROLE_KEY is an anon/publishable key instead of a service-role/secret key.",
      );
    }
    if (expectedRef && serviceRoleKey.projectRef && serviceRoleKey.projectRef !== expectedRef) {
      issues.push(
        `Project mismatch: SUPABASE_SERVICE_ROLE_KEY belongs to project "${serviceRoleKey.projectRef}", whereas active Supabase project targets "${expectedRef}".`,
      );
    }
  }

  if (drizzleDbConfigured && !drizzleDbValidProtocol) {
    issues.push(
      "DATABASE_URL is not a valid postgres:// or postgresql:// connection string.",
    );
  }

  return {
    mode: "supabase",
    resolvedUrl: resolved.url,
    resolvedProjectRef: resolved.projectRef,
    projectId,
    viteProjectId,
    supabaseUrlOrigin,
    viteSupabaseUrlOrigin,
    staleLovableUrlIgnored: resolved.staleLovableUrlIgnored,
    publishableKey,
    vitePublishableKey,
    serviceRoleKey,
    drizzleDbConfigured,
    drizzleDbValidProtocol,
    issues,
  };
}

function buildSupabaseHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = { apikey: key };
  if (!isOpaqueSupabaseApiKey(key)) {
    headers["Authorization"] = `Bearer ${key}`;
  }
  return headers;
}

export async function diagnoseSupabaseConnection(): Promise<SupabaseConnectivityReport> {
  const audit = auditSupabaseEnvConfig();
  if (audit.mode === "local-fallback" || !audit.resolvedUrl) {
    return {
      ...audit,
      authHealthy: false,
      authError: "Supabase URL/keys not configured",
      browserPublishableHealthy: false,
      browserPublishableError: "Supabase URL/keys not configured",
      restHealthy: false,
      restError: "Supabase URL/keys not configured",
      serviceRoleHealthy: false,
      serviceRoleError: "Supabase URL/service-role key not configured",
      drizzleHealthy: false,
      drizzleError: "DATABASE_URL not configured",
      discoveredProjectHost: null,
      discoveredPublicTables: [],
    };
  }

  const base = audit.resolvedUrl;
  const serverPubKey = process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ?? "";
  const browserPubKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ?? "";
  const srvKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() ?? "";
  const issues = [...audit.issues];

  let authHealthy = false;
  let authError: string | null = null;
  let browserPublishableHealthy = false;
  let browserPublishableError: string | null = null;
  let restHealthy = false;
  let restError: string | null = null;
  let serviceRoleHealthy = false;
  let serviceRoleError: string | null = null;
  let discoveredProjectHost: string | null = null;
  let discoveredPublicTables: string[] = [];

  if (serverPubKey) {
    try {
      const authRes = await fetch(`${base}/auth/v1/settings`, {
        headers: buildSupabaseHeaders(serverPubKey),
      });
      if (authRes.ok) {
        authHealthy = true;
      } else {
        const txt = await authRes.text().catch(() => "");
        authError = `HTTP ${authRes.status}: ${txt.slice(0, 200)}`;
        issues.push(`Server publishable key auth probe failed (${authError}).`);
      }
    } catch (err) {
      authError = err instanceof Error ? err.message : String(err);
      issues.push(`Auth settings probe network error: ${authError}`);
    }
  } else {
    authError = "SUPABASE_PUBLISHABLE_KEY is not set.";
  }

  if (browserPubKey) {
    if (browserPubKey === serverPubKey && authHealthy) {
      browserPublishableHealthy = true;
    } else {
      try {
        const bRes = await fetch(`${base}/auth/v1/settings`, {
          headers: buildSupabaseHeaders(browserPubKey),
        });
        if (bRes.ok) {
          browserPublishableHealthy = true;
        } else {
          const txt = await bRes.text().catch(() => "");
          browserPublishableError = `HTTP ${bRes.status}: ${txt.slice(0, 200)}`;
          issues.push(
            `Browser VITE_SUPABASE_PUBLISHABLE_KEY was rejected by ${base} (${browserPublishableError}).`,
          );
        }
      } catch (err) {
        browserPublishableError = err instanceof Error ? err.message : String(err);
      }
    }
  } else {
    browserPublishableError = "VITE_SUPABASE_PUBLISHABLE_KEY is not set.";
  }

  if (!srvKey) {
    serviceRoleError = "SUPABASE_SERVICE_ROLE_KEY is missing in server environment.";
  } else {
    try {
      const [srvAuthRes, srvRestRes] = await Promise.all([
        fetch(`${base}/auth/v1/admin/users?per_page=1`, {
          headers: buildSupabaseHeaders(srvKey),
        }),
        fetch(`${base}/rest/v1/`, {
          headers: buildSupabaseHeaders(srvKey),
        }),
      ]);

      if (srvAuthRes.ok) {
        serviceRoleHealthy = true;
      } else {
        const body = (await srvAuthRes.json().catch(() => null)) as {
          message?: unknown;
          error?: unknown;
        } | null;
        const msg =
          (typeof body?.message === "string" && body.message) ||
          (typeof body?.error === "string" && body.error) ||
          srvAuthRes.statusText;
        serviceRoleError = `HTTP ${srvAuthRes.status}: ${msg}`;
        if (!issues.some((i) => i.includes("Project mismatch"))) {
          issues.push(`Service-role authentication failed (${serviceRoleError}).`);
        }
      }

      if (srvRestRes.ok) {
        restHealthy = true;
        const spec = (await srvRestRes.json().catch(() => null)) as {
          host?: unknown;
          paths?: Record<string, unknown>;
        } | null;
        if (typeof spec?.host === "string") discoveredProjectHost = spec.host;
        if (spec?.paths && typeof spec.paths === "object") {
          discoveredPublicTables = Object.keys(spec.paths)
            .filter((p) => p !== "/" && !p.startsWith("/rpc/"))
            .map((p) => p.replace(/^\//, ""));
        }
      } else {
        const txt = await srvRestRes.text().catch(() => "");
        restError = `HTTP ${srvRestRes.status}: ${txt.slice(0, 200)}`;
        issues.push(`REST schema probe failed (${restError}).`);
      }
    } catch (err) {
      serviceRoleError = err instanceof Error ? err.message : String(err);
      issues.push(`Service-role probe network error: ${serviceRoleError}`);
    }
  }

  const drizzleCheck = await testDrizzleConnection();

  return {
    ...audit,
    issues: [...new Set(issues)],
    authHealthy,
    authError,
    browserPublishableHealthy,
    browserPublishableError,
    restHealthy,
    restError,
    serviceRoleHealthy,
    serviceRoleError,
    drizzleHealthy: drizzleCheck.healthy,
    drizzleError: drizzleCheck.error,
    drizzleResolvedHost: drizzleCheck.resolvedHost ?? null,
    drizzleUsedPoolerFallback: Boolean(drizzleCheck.usedPoolerFallback),
    discoveredProjectHost,
    discoveredPublicTables:
      drizzleCheck.tables.length > 0 ? drizzleCheck.tables : discoveredPublicTables,
  };
}
