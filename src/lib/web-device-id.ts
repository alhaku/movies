// Browser-side stable device identity & metadata helper for Movie Room's 3-device limit.
// Mirrors the device ID across localStorage + IndexedDB + deterministic hardware fallback
// so casual browser storage clearing does not easily create duplicate device records.

import { buildFriendlyDeviceName, normalizeDeviceType, type DeviceType } from "./device-rules";

const LS_KEY = "movieroom_device_id_v1";
const IDB_NAME = "movieroom_device_store";
const IDB_STORE = "meta";
const IDB_KEY = "device_id";
const PENDING_REF_KEY = "movieroom_pending_ref_code";

let cachedDeviceId: string | null = null;

function buildHardwareFallbackId(): string {
  if (typeof window === "undefined") return "web-ssr-device";
  const nav = window.navigator;
  const scr = window.screen;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const raw = [
    nav.platform || "",
    nav.language || "",
    String(nav.hardwareConcurrency || 0),
    String((nav as { deviceMemory?: number }).deviceMemory || 0),
    `${scr?.width || 0}x${scr?.height || 0}x${scr?.colorDepth || 0}`,
    tz,
  ].join("|");

  // Deterministic 64-bit FNV-1a hex fingerprint
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
  return `web-hw-${hex}`;
}

function readFromIndexedDb(): Promise<string | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, "readonly");
          const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
          getReq.onsuccess = () => {
            const val = typeof getReq.result === "string" && getReq.result.length >= 8 ? getReq.result : null;
            db.close();
            resolve(val);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeToIndexedDb(value: string): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, "readwrite");
          tx.objectStore(IDB_STORE).put(value, IDB_KEY);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getOrCreateWebDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  if (typeof window === "undefined") return "web-ssr-device";

  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LS_KEY);
  } catch {
    stored = null;
  }

  if (!stored) {
    stored = await readFromIndexedDb();
  }

  if (!stored || stored.length < 8) {
    const hw = buildHardwareFallbackId();
    const randomPart =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
        : Math.random().toString(36).slice(2, 14);
    stored = `${hw}-${randomPart}`;
  }

  cachedDeviceId = stored;
  try {
    window.localStorage.setItem(LS_KEY, stored);
  } catch {
    // ignore storage quota errors
  }
  void writeToIndexedDb(stored);
  return stored;
}

export function getWebDeviceInfo(): { deviceName: string; deviceType: DeviceType; platform: "web" } {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const deviceType = normalizeDeviceType(null, ua);
  const deviceName = buildFriendlyDeviceName(null, deviceType, ua);
  return { deviceName, deviceType, platform: "web" };
}

export function savePendingReferralCode(code: string | null | undefined): void {
  if (typeof window === "undefined") return;
  const clean = (code ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  try {
    if (clean) {
      window.sessionStorage.setItem(PENDING_REF_KEY, clean);
      window.localStorage.setItem(PENDING_REF_KEY, clean);
    } else {
      window.sessionStorage.removeItem(PENDING_REF_KEY);
      window.localStorage.removeItem(PENDING_REF_KEY);
    }
  } catch {
    // ignore
  }
}

export function readPendingReferralCode(): string {
  if (typeof window === "undefined") return "";
  try {
    return (
      window.sessionStorage.getItem(PENDING_REF_KEY) ||
      window.localStorage.getItem(PENDING_REF_KEY) ||
      ""
    );
  } catch {
    return "";
  }
}
