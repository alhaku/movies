/** Pure business rules for subscriptions & payments (kept framework-free so they can be unit tested). */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A new paid period starts when the user's current access ends (if still active),
 * otherwise right now. Returns the start and expiry of the new period.
 */
export function computeSubscriptionPeriod(
  latestExpiry: Date | null,
  now: Date,
  durationDays: number,
): { startsAt: Date; expiresAt: Date } {
  const startsAt = latestExpiry && latestExpiry.getTime() > now.getTime() ? latestExpiry : now;
  return { startsAt, expiresAt: new Date(startsAt.getTime() + durationDays * DAY_MS) };
}

export function isSubscriptionActive(expiresAt: Date | string | null | undefined, now = new Date()) {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() > now.getTime();
}

export type PaymentStatus = "pending" | "successful" | "failed";

/** Map a MarzPay transaction status string to our payment status. Unknown values stay pending. */
export function mapMarzPayStatus(status: string | null | undefined): PaymentStatus {
  const s = (status ?? "").toLowerCase();
  if (["successful", "success", "completed", "complete", "paid"].includes(s)) return "successful";
  if (["failed", "failure", "cancelled", "canceled", "declined", "rejected", "expired", "reversed"].includes(s))
    return "failed";
  return "pending";
}

/** Normalise a Ugandan phone number to +256XXXXXXXXX, or null if invalid. */
export function normaliseUgPhone(input: string): string | null {
  const digits = input.replace(/[^\d]/g, "");
  let local: string;
  if (digits.startsWith("256")) local = digits.slice(3);
  else if (digits.startsWith("0")) local = digits.slice(1);
  else local = digits;
  if (local.startsWith("0") && local.length === 10) local = local.slice(1);
  if (!/^7\d{8}$/.test(local)) return null;
  return `+256${local}`;
}

/** Non-subscribers may watch this many seconds of free preview (30 minutes). */
export const FREE_PREVIEW_SECONDS = 30 * 60;
/** Max seconds a single heartbeat may add (client reports every ~10s). */
export const MAX_BEAT_SECONDS = 15;

/**
 * Seconds of free preview used after a heartbeat. Counts real elapsed time since the
 * previous heartbeat (capped), so a client can't skip ahead or claim less than wall time.
 */
export function nextPreviewUsage(used: number, lastBeat: Date | null, now: Date): number {
  const elapsed = lastBeat ? Math.max(0, (now.getTime() - lastBeat.getTime()) / 1000) : 0;
  return Math.min(FREE_PREVIEW_SECONDS, used + Math.min(MAX_BEAT_SECONDS, Math.round(elapsed)));
}

/** Whole days of access left (rounded up); 0 once expired. */
export function remainingDays(expiresAt: Date | string, now = new Date()): number {
  const ms = new Date(expiresAt).getTime() - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / DAY_MS);
}

export type DurationUnit = "days" | "weeks" | "months" | "years";
export function durationToDays(amount: number, unit: DurationUnit): number {
  const per = { days: 1, weeks: 7, months: 30, years: 365 }[unit];
  return Math.max(1, Math.round(amount * per));
}
/** Best human unit for a stored day count (for editing). */
export function daysToDuration(days: number): { amount: number; unit: DurationUnit } {
  if (days % 365 === 0) return { amount: days / 365, unit: "years" };
  if (days % 30 === 0) return { amount: days / 30, unit: "months" };
  if (days % 7 === 0) return { amount: days / 7, unit: "weeks" };
  return { amount: days, unit: "days" };
}
