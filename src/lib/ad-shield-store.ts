// Reactive client-side store coordinating Ad Shield enabled state & intercepted counters
// between the root-mounted origin ad blocker and the inline TheaterPlayer UI.

import { useSyncExternalStore } from "react";

const SHIELD_STORAGE_KEY = "ms_vidsrc_ad_shield_enabled_v1";

type AdShieldSnapshot = {
  enabled: boolean;
  blockedCount: number;
};

let snapshot: AdShieldSnapshot = {
  enabled: readInitialEnabled(),
  blockedCount: 0,
};

const listeners = new Set<() => void>();

function readInitialEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(SHIELD_STORAGE_KEY);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function getAdShieldSnapshot(): AdShieldSnapshot {
  return snapshot;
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
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SHIELD_STORAGE_KEY, String(enabled));
    } catch {
      // Ignore storage failures
    }
  }
  emitChange();
}

export function incrementAdShieldBlockedCount(): void {
  snapshot = { ...snapshot, blockedCount: snapshot.blockedCount + 1 };
  emitChange();
}

export function resetAdShieldBlockedCount(): void {
  if (snapshot.blockedCount === 0) return;
  snapshot = { ...snapshot, blockedCount: 0 };
  emitChange();
}

const SERVER_SNAPSHOT: AdShieldSnapshot = Object.freeze({
  enabled: true,
  blockedCount: 0,
});

export function getServerAdShieldSnapshot(): AdShieldSnapshot {
  return SERVER_SNAPSHOT;
}

export function useAdShieldState(): AdShieldSnapshot {
  return useSyncExternalStore(
    subscribeAdShield,
    getAdShieldSnapshot,
    getServerAdShieldSnapshot,
  );
}
