// Server-only Global AdBlocker Policy service:
// - Stores admin-managed AdBlock Shield settings globally for ALL users.
// - Persists in Postgres/Supabase (`public.ad_blocker_settings` with automatic table bootstrap
//   when DATABASE_URL is configured, fallback via `munowatch_sync_logs`, and in-memory global fallback).
// - Enforces strict domain rule sanitization, bounded list sizes, and server-side admin-only writes.
// SECURITY: Never import this file into client/browser bundles.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  normalizeDomainRule,
  type AdBlockCategoryConfig,
  type AdBlockProtectionLevel,
} from "./ad-shield-store";
import { executeDatabaseSql, getResolvedDatabaseUrl } from "./db.server";
import { resolveServerSupabaseConfig } from "./supabase-url.server";

export const AD_BLOCKER_SETTINGS_SETUP_SQL = `
CREATE TABLE IF NOT EXISTS public.ad_blocker_settings (
  id text PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  enabled boolean NOT NULL DEFAULT true,
  protection_level text NOT NULL DEFAULT 'strict' CHECK (protection_level IN ('strict', 'standard')),
  categories jsonb NOT NULL DEFAULT '{"ads":true,"popups":true,"trackers":true,"clickShield":true,"cosmetic":true}'::jsonb,
  custom_blocked_domains text[] NOT NULL DEFAULT '{}'::text[],
  custom_allowed_domains text[] NOT NULL DEFAULT '{}'::text[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL
);
INSERT INTO public.ad_blocker_settings (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.ad_blocker_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ad_blocker_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ad_blocker_settings TO service_role;
`;

export type PublicGlobalAdBlockerConfig = {
  enabled: boolean;
  protectionLevel: AdBlockProtectionLevel;
  categories: AdBlockCategoryConfig;
  customBlockedDomains: string[];
  customAllowedDomains: string[];
  updatedAt: string;
};

export type AdminGlobalAdBlockerConfig = PublicGlobalAdBlockerConfig & {
  updatedBy: string | null;
  updatedByEmail: string | null;
  storageBackend: "ad_blocker_settings" | "fallback_log" | "local_store";
};

export type GlobalAdBlockerUpdateInput = {
  enabled: boolean;
  protectionLevel: AdBlockProtectionLevel;
  categories: AdBlockCategoryConfig;
  customBlockedDomains: string[];
  customAllowedDomains: string[];
};

const FALLBACK_LOG_TRIGGER = "app_settings_ad_blocker";
const CACHE_TTL_MS = 15_000;
const DB_TIMEOUT_MS = 2_500;
const MAX_CUSTOM_DOMAINS = 100;

const globalStore = globalThis as unknown as {
  __msGlobalAdBlockerCache?: { value: AdminGlobalAdBlockerConfig; loadedAtMs: number } | null;
  __msGlobalAdBlockerFallback?: AdminGlobalAdBlockerConfig | null;
  __msGlobalAdBlockerBootstrapDone?: boolean;
};

const DEFAULT_CATEGORIES: AdBlockCategoryConfig = {
  ads: true,
  popups: true,
  trackers: true,
  clickShield: true,
  cosmetic: true,
};

export function createDefaultGlobalAdBlockerConfig(
  storageBackend: AdminGlobalAdBlockerConfig["storageBackend"] = "ad_blocker_settings",
): AdminGlobalAdBlockerConfig {
  return {
    enabled: true,
    protectionLevel: "strict",
    categories: { ...DEFAULT_CATEGORIES },
    customBlockedDomains: [],
    customAllowedDomains: [],
    updatedAt: new Date().toISOString(),
    updatedBy: null,
    updatedByEmail: null,
    storageBackend,
  };
}

export function sanitizeDomainList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const normalized = normalizeDomainRule(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    clean.push(normalized);
    if (clean.length >= MAX_CUSTOM_DOMAINS) break;
  }
  return clean;
}

export function normalizeGlobalAdBlockerRow(
  raw: Record<string, unknown> | null | undefined,
  storageBackend: AdminGlobalAdBlockerConfig["storageBackend"],
): AdminGlobalAdBlockerConfig {
  if (!raw) return createDefaultGlobalAdBlockerConfig(storageBackend);

  const protectionLevel: AdBlockProtectionLevel =
    raw["protection_level"] === "standard" || raw["protectionLevel"] === "standard"
      ? "standard"
      : "strict";

  const rawCategories = (raw["categories"] ?? {}) as Partial<Record<keyof AdBlockCategoryConfig, unknown>>;
  const categories: AdBlockCategoryConfig = {
    ads: rawCategories.ads !== false,
    popups: rawCategories.popups !== false,
    trackers: rawCategories.trackers !== false,
    clickShield: rawCategories.clickShield !== false,
    cosmetic: rawCategories.cosmetic !== false,
  };

  const customBlockedDomains = sanitizeDomainList(
    raw["custom_blocked_domains"] ?? raw["customBlockedDomains"],
  );
  const blockedSet = new Set(customBlockedDomains);
  const customAllowedDomains = sanitizeDomainList(
    raw["custom_allowed_domains"] ?? raw["customAllowedDomains"],
  ).filter((d) => !blockedSet.has(d));

  const rawUpdatedAt = raw["updated_at"] ?? raw["updatedAt"];
  const updatedAt =
    typeof rawUpdatedAt === "string" && Number.isFinite(Date.parse(rawUpdatedAt))
      ? new Date(Date.parse(rawUpdatedAt)).toISOString()
      : new Date().toISOString();

  const rawUpdatedBy = raw["updated_by"] ?? raw["updatedBy"];
  const updatedBy =
    typeof rawUpdatedBy === "string" && rawUpdatedBy.trim() ? rawUpdatedBy.trim() : null;

  const rawUpdatedByEmail = raw["updated_by_email"] ?? raw["updatedByEmail"];
  const updatedByEmail =
    typeof rawUpdatedByEmail === "string" && rawUpdatedByEmail.trim()
      ? rawUpdatedByEmail.trim()
      : null;

  return {
    enabled: raw["enabled"] !== false,
    protectionLevel,
    categories,
    customBlockedDomains,
    customAllowedDomains,
    updatedAt,
    updatedBy,
    updatedByEmail,
    storageBackend,
  };
}

export function toPublicGlobalAdBlockerConfig(
  cfg: PublicGlobalAdBlockerConfig | AdminGlobalAdBlockerConfig,
): PublicGlobalAdBlockerConfig {
  return {
    enabled: Boolean(cfg.enabled),
    protectionLevel: cfg.protectionLevel === "standard" ? "standard" : "strict",
    categories: {
      ads: Boolean(cfg.categories.ads),
      popups: Boolean(cfg.categories.popups),
      trackers: Boolean(cfg.categories.trackers),
      clickShield: Boolean(cfg.categories.clickShield),
      cosmetic: Boolean(cfg.categories.cosmetic),
    },
    customBlockedDomains: [...cfg.customBlockedDomains],
    customAllowedDomains: [...cfg.customAllowedDomains],
    updatedAt: cfg.updatedAt,
  };
}

function isUsingLocalFallbackStore(): boolean {
  const cfg = resolveServerSupabaseConfig();
  return !cfg.url || !cfg.serviceRoleKey;
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

async function tryBootstrapAdBlockerTable(): Promise<boolean> {
  if (globalStore.__msGlobalAdBlockerBootstrapDone) return false;
  globalStore.__msGlobalAdBlockerBootstrapDone = true;
  if (!getResolvedDatabaseUrl()) return false;
  try {
    await executeDatabaseSql(AD_BLOCKER_SETTINGS_SETUP_SQL);
    return true;
  } catch {
    return false;
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function lookupAdminEmailSafe(
  db: SupabaseClient<Database>,
  userId: string,
): Promise<string | null> {
  try {
    const res = await db.from("profiles").select("email").eq("id", userId).maybeSingle();
    if (!res.error && res.data?.email) return res.data.email;
  } catch {
    // ignore
  }
  return null;
}

async function loadFromDb(admin?: SupabaseClient<Database>): Promise<AdminGlobalAdBlockerConfig> {
  if (!admin && isUsingLocalFallbackStore()) {
    return (
      globalStore.__msGlobalAdBlockerFallback ?? createDefaultGlobalAdBlockerConfig("local_store")
    );
  }

  const db = admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const primaryRes = await (db as any)
    .from("ad_blocker_settings")
    .select(
      "id, enabled, protection_level, categories, custom_blocked_domains, custom_allowed_domains, updated_at, updated_by",
    )
    .eq("id", "global")
    .maybeSingle();

  if (!primaryRes.error) {
    const rec = normalizeGlobalAdBlockerRow(
      (primaryRes.data ?? null) as Record<string, unknown> | null,
      "ad_blocker_settings",
    );
    if (rec.updatedBy && !rec.updatedByEmail) {
      rec.updatedByEmail = await lookupAdminEmailSafe(db, rec.updatedBy);
    }
    return rec;
  }

  if (isMissingTableError(primaryRes.error)) {
    try {
      const fallbackRes = await db
        .from("munowatch_sync_logs")
        .select("stats_snapshot, started_at")
        .eq("trigger_type", FALLBACK_LOG_TRIGGER)
        .order("started_at", { ascending: false })
        .limit(1);

      if (!fallbackRes.error && fallbackRes.data && fallbackRes.data.length > 0) {
        const snapshot = fallbackRes.data[0]?.stats_snapshot as Record<string, unknown> | null;
        if (snapshot && typeof snapshot === "object") {
          return normalizeGlobalAdBlockerRow(snapshot, "fallback_log");
        }
      }
    } catch {
      // fall through
    }
  }

  return (
    globalStore.__msGlobalAdBlockerFallback ??
    createDefaultGlobalAdBlockerConfig("ad_blocker_settings")
  );
}

export function invalidateGlobalAdBlockerCache(): void {
  globalStore.__msGlobalAdBlockerCache = null;
}

export function resetGlobalAdBlockerForTests(): void {
  globalStore.__msGlobalAdBlockerCache = null;
  globalStore.__msGlobalAdBlockerFallback = null;
  globalStore.__msGlobalAdBlockerBootstrapDone = false;
}

export async function getGlobalAdBlockerConfig(options?: {
  forceRefresh?: boolean;
  admin?: SupabaseClient<Database>;
}): Promise<AdminGlobalAdBlockerConfig> {
  const bypassCache =
    Boolean(options?.forceRefresh) ||
    Boolean(options?.admin) ||
    (typeof process !== "undefined" && Boolean(process.env["VITEST"]));

  if (
    !bypassCache &&
    globalStore.__msGlobalAdBlockerCache &&
    Date.now() - globalStore.__msGlobalAdBlockerCache.loadedAtMs < CACHE_TTL_MS
  ) {
    return globalStore.__msGlobalAdBlockerCache.value;
  }

  try {
    const raced = await withTimeout(loadFromDb(options?.admin), DB_TIMEOUT_MS);
    if (!raced.timedOut) {
      if (!options?.admin) {
        globalStore.__msGlobalAdBlockerCache = {
          value: raced.value,
          loadedAtMs: Date.now(),
        };
      }
      return raced.value;
    }
  } catch {
    // fall back safely
  }

  return (
    globalStore.__msGlobalAdBlockerCache?.value ??
    globalStore.__msGlobalAdBlockerFallback ??
    createDefaultGlobalAdBlockerConfig()
  );
}

export async function updateGlobalAdBlockerConfig(
  input: GlobalAdBlockerUpdateInput,
  actor: { userId: string; email?: string | null },
  admin?: SupabaseClient<Database>,
): Promise<AdminGlobalAdBlockerConfig> {
  const nowIso = new Date().toISOString();
  const protectionLevel: AdBlockProtectionLevel =
    input.protectionLevel === "standard" ? "standard" : "strict";
  const categories: AdBlockCategoryConfig = {
    ads: Boolean(input.categories.ads),
    popups: Boolean(input.categories.popups),
    trackers: Boolean(input.categories.trackers),
    clickShield: Boolean(input.categories.clickShield),
    cosmetic: Boolean(input.categories.cosmetic),
  };

  const customBlockedDomains = sanitizeDomainList(input.customBlockedDomains);
  const blockedSet = new Set(customBlockedDomains);
  const customAllowedDomains = sanitizeDomainList(input.customAllowedDomains).filter(
    (d) => !blockedSet.has(d),
  );

  const upsertPayload = {
    id: "global",
    enabled: Boolean(input.enabled),
    protection_level: protectionLevel,
    categories,
    custom_blocked_domains: customBlockedDomains,
    custom_allowed_domains: customAllowedDomains,
    updated_at: nowIso,
    updated_by: actor.userId,
  };

  if (!admin && isUsingLocalFallbackStore()) {
    const localRecord: AdminGlobalAdBlockerConfig = {
      enabled: upsertPayload.enabled,
      protectionLevel,
      categories,
      customBlockedDomains,
      customAllowedDomains,
      updatedAt: nowIso,
      updatedBy: actor.userId,
      updatedByEmail: actor.email?.trim() || null,
      storageBackend: "local_store",
    };
    globalStore.__msGlobalAdBlockerFallback = localRecord;
    globalStore.__msGlobalAdBlockerCache = { value: localRecord, loadedAtMs: Date.now() };
    return localRecord;
  }

  const db = admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let saveRes = await (db as any)
    .from("ad_blocker_settings")
    .upsert(upsertPayload, { onConflict: "id" })
    .select(
      "id, enabled, protection_level, categories, custom_blocked_domains, custom_allowed_domains, updated_at, updated_by",
    )
    .single();

  if (saveRes.error && isMissingTableError(saveRes.error)) {
    const bootstrapped = await tryBootstrapAdBlockerTable();
    if (bootstrapped) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      saveRes = await (db as any)
        .from("ad_blocker_settings")
        .upsert(upsertPayload, { onConflict: "id" })
        .select(
          "id, enabled, protection_level, categories, custom_blocked_domains, custom_allowed_domains, updated_at, updated_by",
        )
        .single();
    }
  }

  let saved: AdminGlobalAdBlockerConfig;
  if (!saveRes.error) {
    saved = normalizeGlobalAdBlockerRow(
      (saveRes.data ?? upsertPayload) as Record<string, unknown>,
      "ad_blocker_settings",
    );
    saved.updatedByEmail = actor.email?.trim() || (await lookupAdminEmailSafe(db, actor.userId));
  } else if (isMissingTableError(saveRes.error)) {
    const snapshot = {
      ...upsertPayload,
      updated_by_email: actor.email?.trim() || null,
    };
    await db
      .from("munowatch_sync_logs")
      .insert({
        trigger_type: FALLBACK_LOG_TRIGGER,
        status: "completed",
        started_at: nowIso,
        finished_at: nowIso,
        stats_snapshot: snapshot as unknown as Database["public"]["Tables"]["munowatch_sync_logs"]["Insert"]["stats_snapshot"],
      })
      .select("id")
      .maybeSingle();

    saved = normalizeGlobalAdBlockerRow(snapshot, "fallback_log");
  } else {
    throw new Error(saveRes.error.message || "Failed to save global ad-blocker settings.");
  }

  globalStore.__msGlobalAdBlockerFallback = saved;
  globalStore.__msGlobalAdBlockerCache = { value: saved, loadedAtMs: Date.now() };
  return saved;
}
