// Pure, shared pagination, search-sanitization, and single-pass analytics helpers
// used across Admin Console server functions and UI tables.

export type PaginationInput = {
  page?: number | undefined;
  pageSize?: number | undefined;
};

export type NormalizedPagination = {
  page: number;
  pageSize: number;
  from: number;
  to: number;
};

export type PaginatedResult<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
};

export function normalizePagination(
  page?: number,
  pageSize?: number,
  options?: { defaultPageSize?: number; maxPageSize?: number },
): NormalizedPagination {
  const defaultSize = options?.defaultPageSize ?? 25;
  const maxSize = options?.maxPageSize ?? 100;
  const safePage =
    typeof page === "number" && Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  const safePageSize =
    typeof pageSize === "number" && Number.isFinite(pageSize)
      ? Math.max(1, Math.min(maxSize, Math.floor(pageSize)))
      : defaultSize;
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;
  return { page: safePage, pageSize: safePageSize, from, to };
}

export function buildPaginatedResult<T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
): PaginatedResult<T> {
  const safeTotal = Math.max(0, Number.isFinite(total) ? Math.floor(total) : items.length);
  const totalPages = Math.max(1, Math.ceil(safeTotal / Math.max(1, pageSize)));
  const clampedPage = Math.min(Math.max(1, page), totalPages);
  return {
    items,
    total: safeTotal,
    page: clampedPage,
    pageSize,
    totalPages,
    hasNextPage: clampedPage < totalPages,
    hasPrevPage: clampedPage > 1,
  };
}

/**
 * Strips PostgREST logical filter syntax characters (commas, parens, wildcards, quotes)
 * so user search text can be safely interpolated into `.or("col.ilike.%...%")` without
 * risking PostgREST filter injection or unexpected syntax errors.
 */
export function sanitizePostgrestSearch(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .slice(0, 120)
    .replace(/[,()%_*\\'"`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type OverviewDayBucket = {
  day: string;
  revenue: number;
  signups: number;
};

export type OverviewStatsSummary = {
  active: number;
  expired: number;
  revenue: number;
  days: OverviewDayBucket[];
};

/**
 * Single-pass O(N) aggregator for Admin Overview dashboard metrics.
 * Replaces the previous O(14 * (payments + profiles)) nested `.filter()` scans.
 */
export function aggregateOverviewStats(params: {
  subscriptions: Array<{ user_id: string; expires_at: string }>;
  confirmedPayments: Array<{ amount_ugx: number | string | null; created_at: string | null }>;
  recentSignupTimestamps: Array<{ created_at: string | null }>;
  nowMs?: number;
  windowDays?: number;
}): OverviewStatsSummary {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowDays = Math.max(1, Math.min(90, params.windowDays ?? 14));

  // 1. Distinct users' latest subscription expiry -> active vs expired
  const latestByUser = new Map<string, string>();
  for (const s of params.subscriptions) {
    if (!s.user_id || !s.expires_at) continue;
    const prev = latestByUser.get(s.user_id);
    if (!prev || prev < s.expires_at) {
      latestByUser.set(s.user_id, s.expires_at);
    }
  }
  let active = 0;
  for (const exp of latestByUser.values()) {
    if (exp > nowIso) active += 1;
  }
  const expired = latestByUser.size - active;

  // 2. Build O(1) day lookup buckets for the trailing `windowDays`
  const dayKeys: string[] = [];
  const revenueByDay = new Map<string, number>();
  const signupsByDay = new Map<string, number>();
  for (let i = 0; i < windowDays; i++) {
    const key = new Date(nowMs - (windowDays - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    dayKeys.push(key);
    revenueByDay.set(key, 0);
    signupsByDay.set(key, 0);
  }

  // 3. Single pass over confirmed payments
  let revenue = 0;
  for (const p of params.confirmedPayments) {
    const amt = Number(p.amount_ugx ?? 0);
    if (Number.isFinite(amt)) {
      revenue += amt;
      const dayKey = p.created_at?.slice(0, 10);
      if (dayKey && revenueByDay.has(dayKey)) {
        revenueByDay.set(dayKey, (revenueByDay.get(dayKey) ?? 0) + amt);
      }
    }
  }

  // 4. Single pass over trailing-window signups
  for (const u of params.recentSignupTimestamps) {
    const dayKey = u.created_at?.slice(0, 10);
    if (dayKey && signupsByDay.has(dayKey)) {
      signupsByDay.set(dayKey, (signupsByDay.get(dayKey) ?? 0) + 1);
    }
  }

  const days: OverviewDayBucket[] = dayKeys.map((key) => ({
    day: key.slice(5),
    revenue: revenueByDay.get(key) ?? 0,
    signups: signupsByDay.get(key) ?? 0,
  }));

  return { active, expired, revenue, days };
}
