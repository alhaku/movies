// Reactive client-side store coordinating MovieStream's built-in AdBlock Shield
// across the root-mounted blocker engine, VidSrc Click-Shield overlays, and UI panels.

import { useSyncExternalStore } from "react";

const SHIELD_STORAGE_KEY_LEGACY = "ms_vidsrc_ad_shield_enabled_v1";
const SHIELD_CONFIG_STORAGE_KEY = "ms_adblock_shield_config_v2";
const MAX_RECENT_EVENTS = 40;

export type AdBlockCategory = "ads" | "popups" | "trackers" | "clickShield" | "cosmetic";
export type AdBlockProtectionLevel = "standard" | "strict";

export type AdBlockCategoryConfig = Record<AdBlockCategory, boolean>;
export type AdBlockCategoryCounts = Record<AdBlockCategory, number>;

export interface AdBlockEvent {
  id: string;
  timestamp: number;
  category: AdBlockCategory;
  method: string;
  target: string;
  rule: string;
}

export interface AdShieldSnapshot {
  enabled: boolean;
  protectionLevel: AdBlockProtectionLevel;
  categories: AdBlockCategoryConfig;
  blockedCount: number;
  categoryCounts: AdBlockCategoryCounts;
  recentEvents: readonly AdBlockEvent[];
  customBlockedDomains: readonly string[];
  customAllowedDomains: readonly string[];
}

interface PersistedAdShieldConfig {
  enabled: boolean;
  protectionLevel: AdBlockProtectionLevel;
  categories: AdBlockCategoryConfig;
  customBlockedDomains: string[];
  customAllowedDomains: string[];
}

const DEFAULT_CATEGORIES: AdBlockCategoryConfig = Object.freeze({
  ads: true,
  popups: true,
  trackers: true,
  clickShield: true,
  cosmetic: true,
});

const EMPTY_COUNTS: AdBlockCategoryCounts = Object.freeze({
  ads: 0,
  popups: 0,
  trackers: 0,
  clickShield: 0,
  cosmetic: 0,
});

const SERVER_SNAPSHOT: AdShieldSnapshot = Object.freeze({
  enabled: true,
  protectionLevel: "strict",
  categories: DEFAULT_CATEGORIES,
  blockedCount: 0,
  categoryCounts: EMPTY_COUNTS,
  recentEvents: Object.freeze([]),
  customBlockedDomains: Object.freeze([]),
  customAllowedDomains: Object.freeze([]),
});

export function normalizeDomainRule(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    candidate = candidate.replace(/^[*.\s]+/, "").split("/")[0]?.split(":")[0] ?? "";
  }
  if (!candidate || candidate.length > 253) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(candidate)) {
    return null;
  }
  return candidate;
}

function readInitialConfig(): PersistedAdShieldConfig {
  const fallback: PersistedAdShieldConfig = {
    enabled: true,
    protectionLevel: "strict",
    categories: { ...DEFAULT_CATEGORIES },
    customBlockedDomains: [],
    customAllowedDomains: [],
  };

  if (typeof window === "undefined") return fallback;

  try {
    const rawV2 = window.localStorage.getItem(SHIELD_CONFIG_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<PersistedAdShieldConfig>;
      return {
        enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
        protectionLevel: parsed.protectionLevel === "standard" ? "standard" : "strict",
        categories: {
          ads: parsed.categories?.ads !== false,
          popups: parsed.categories?.popups !== false,
          trackers: parsed.categories?.trackers !== false,
          clickShield: parsed.categories?.clickShield !== false,
          cosmetic: parsed.categories?.cosmetic !== false,
        },
        customBlockedDomains: Array.isArray(parsed.customBlockedDomains)
          ? parsed.customBlockedDomains
              .map((d) => (typeof d === "string" ? normalizeDomainRule(d) : null))
              .filter((d): d is string => Boolean(d))
              .slice(0, 100)
          : [],
        customAllowedDomains: Array.isArray(parsed.customAllowedDomains)
          ? parsed.customAllowedDomains
              .map((d) => (typeof d === "string" ? normalizeDomainRule(d) : null))
              .filter((d): d is string => Boolean(d))
              .slice(0, 100)
          : [],
      };
    }

    const legacy = window.localStorage.getItem(SHIELD_STORAGE_KEY_LEGACY);
    if (legacy === "false") {
      return { ...fallback, enabled: false };
    }
  } catch {
    // Ignore storage read errors
  }

  return fallback;
}

function persistConfig(snap: AdShieldSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    const payload: PersistedAdShieldConfig = {
      enabled: snap.enabled,
      protectionLevel: snap.protectionLevel,
      categories: { ...snap.categories },
      customBlockedDomains: [...snap.customBlockedDomains],
      customAllowedDomains: [...snap.customAllowedDomains],
    };
    window.localStorage.setItem(SHIELD_CONFIG_STORAGE_KEY, JSON.stringify(payload));
    window.localStorage.setItem(SHIELD_STORAGE_KEY_LEGACY, String(snap.enabled));
  } catch {
    // Ignore storage write errors
  }
}

const initialConfig = readInitialConfig();

let snapshot: AdShieldSnapshot = {
  enabled: initialConfig.enabled,
  protectionLevel: initialConfig.protectionLevel,
  categories: initialConfig.categories,
  blockedCount: 0,
  categoryCounts: { ...EMPTY_COUNTS },
  recentEvents: [],
  customBlockedDomains: initialConfig.customBlockedDomains,
  customAllowedDomains: initialConfig.customAllowedDomains,
};

let eventSeq = 0;
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function getAdShieldSnapshot(): AdShieldSnapshot {
  return snapshot;
}

export function getServerAdShieldSnapshot(): AdShieldSnapshot {
  return SERVER_SNAPSHOT;
}

export function subscribeAdShield(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setAdShieldEnabled(enabled: boolean): void {
  if (snapshot.enabled === enabled) return;
  snapshot = { ...snapshot, enabled };
  persistConfig(snapshot);
  emitChange();
}

export function setAdShieldProtectionLevel(protectionLevel: AdBlockProtectionLevel): void {
  if (snapshot.protectionLevel === protectionLevel) return;
  snapshot = {
    ...snapshot,
    protectionLevel,
    categories:
      protectionLevel === "strict"
        ? { ads: true, popups: true, trackers: true, clickShield: true, cosmetic: true }
        : snapshot.categories,
  };
  persistConfig(snapshot);
  emitChange();
}

export function setAdShieldCategory(category: AdBlockCategory, enabled: boolean): void {
  if (snapshot.categories[category] === enabled) return;
  snapshot = {
    ...snapshot,
    categories: {
      ...snapshot.categories,
      [category]: enabled,
    },
  };
  persistConfig(snapshot);
  emitChange();
}

export function recordAdShieldBlock(input: {
  category: AdBlockCategory;
  method: string;
  target: string;
  rule: string;
}): void {
  eventSeq += 1;
  const event: AdBlockEvent = {
    id: `blk_${Date.now()}_${eventSeq}`,
    timestamp: Date.now(),
    category: input.category,
    method: input.method,
    target: input.target.slice(0, 180),
    rule: input.rule,
  };

  snapshot = {
    ...snapshot,
    blockedCount: snapshot.blockedCount + 1,
    categoryCounts: {
      ...snapshot.categoryCounts,
      [input.category]: (snapshot.categoryCounts[input.category] ?? 0) + 1,
    },
    recentEvents: [event, ...snapshot.recentEvents].slice(0, MAX_RECENT_EVENTS),
  };
  emitChange();
}

export function incrementAdShieldBlockedCount(
  category: AdBlockCategory = "popups",
  method = "guard",
  target = "Blocked ad or popup attempt",
  rule = "Built-in Shield",
): void {
  recordAdShieldBlock({ category, method, target, rule });
}

export function resetAdShieldBlockedCount(): void {
  if (snapshot.blockedCount === 0 && snapshot.recentEvents.length === 0) return;
  snapshot = {
    ...snapshot,
    blockedCount: 0,
    categoryCounts: { ...EMPTY_COUNTS },
    recentEvents: [],
  };
  emitChange();
}

export function clearAdShieldEvents(): void {
  if (snapshot.recentEvents.length === 0) return;
  snapshot = {
    ...snapshot,
    recentEvents: [],
  };
  emitChange();
}

export function addCustomBlockedDomain(rawDomain: string): boolean {
  const normalized = normalizeDomainRule(rawDomain);
  if (!normalized) return false;
  if (snapshot.customBlockedDomains.includes(normalized)) return true;

  snapshot = {
    ...snapshot,
    customBlockedDomains: [normalized, ...snapshot.customBlockedDomains].slice(0, 100),
    customAllowedDomains: snapshot.customAllowedDomains.filter((d) => d !== normalized),
  };
  persistConfig(snapshot);
  emitChange();
  return true;
}

export function removeCustomBlockedDomain(domain: string): void {
  const next = snapshot.customBlockedDomains.filter((d) => d !== domain);
  if (next.length === snapshot.customBlockedDomains.length) return;
  snapshot = { ...snapshot, customBlockedDomains: next };
  persistConfig(snapshot);
  emitChange();
}

export function addCustomAllowedDomain(rawDomain: string): boolean {
  const normalized = normalizeDomainRule(rawDomain);
  if (!normalized) return false;
  if (snapshot.customAllowedDomains.includes(normalized)) return true;

  snapshot = {
    ...snapshot,
    customAllowedDomains: [normalized, ...snapshot.customAllowedDomains].slice(0, 100),
    customBlockedDomains: snapshot.customBlockedDomains.filter((d) => d !== normalized),
  };
  persistConfig(snapshot);
  emitChange();
  return true;
}

export function removeCustomAllowedDomain(domain: string): void {
  const next = snapshot.customAllowedDomains.filter((d) => d !== domain);
  if (next.length === snapshot.customAllowedDomains.length) return;
  snapshot = { ...snapshot, customAllowedDomains: next };
  persistConfig(snapshot);
  emitChange();
}

export function useAdShieldState(): AdShieldSnapshot {
  return useSyncExternalStore(
    subscribeAdShield,
    getAdShieldSnapshot,
    getServerAdShieldSnapshot,
  );
}
