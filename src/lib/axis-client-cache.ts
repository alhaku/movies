// Client-side last-successful snapshot cache for public YoCinema catalogue & search data.
// Enables instant SWR display on mount while TanStack Query refreshes fresh data in the background.
// SECURITY: Only store public catalogue, filter, trending, and search data here — never private user data or stream URLs.

const PREFIX = "ms_axis_snap_v1:";
const INDEX_KEY = `${PREFIX}__index`;
const MAX_SNAPSHOTS = 24;
const MAX_ENTRY_CHARS = 350_000;

type StoredSnapshot<T> = {
  updatedAt: number;
  data: T;
};

type SnapshotIndexEntry = {
  key: string;
  updatedAt: number;
};

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readIndex(storage: Storage): SnapshotIndexEntry[] {
  try {
    const raw = storage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (e): e is SnapshotIndexEntry =>
            Boolean(e) && typeof e.key === "string" && typeof e.updatedAt === "number",
        )
      : [];
  } catch {
    return [];
  }
}

export function normalizeSearchCacheKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

export function readAxisSnapshot<T>(key: string, maxAgeMs = 24 * 60 * 60 * 1000): StoredSnapshot<T> | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSnapshot<T>> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.updatedAt !== "number" ||
      !("data" in parsed)
    ) {
      return null;
    }
    if (Date.now() - parsed.updatedAt > maxAgeMs) {
      return null;
    }
    return {
      updatedAt: parsed.updatedAt,
      data: parsed.data as T,
    };
  } catch {
    return null;
  }
}

export function writeAxisSnapshot<T>(key: string, data: T): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const payload: StoredSnapshot<T> = {
      updatedAt: Date.now(),
      data,
    };
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_ENTRY_CHARS) return;

    const index = readIndex(storage).filter((entry) => entry.key !== key);
    index.push({ key, updatedAt: payload.updatedAt });
    while (index.length > MAX_SNAPSHOTS) {
      const oldest = index.shift();
      if (oldest) {
        storage.removeItem(`${PREFIX}${oldest.key}`);
      }
    }

    storage.setItem(`${PREFIX}${key}`, serialized);
    storage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    // Ignore storage quota or private-mode errors silently
  }
}
