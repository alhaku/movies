// Structured server-side security event logger with automatic secret & PII redaction.
// Logs failed logins, progressive account lockouts, suspicious IPs, rate-limit violations,
// password/OTP/email-verification events, unauthorized access, admin actions, and payment checks.
// SECURITY: Never logs raw passwords, OTP codes, API keys, JWTs, cookies, tokens, or full PII.

import { redactSecretsFromText } from "./env.server";
import { getClientIpAddress } from "./rate-limit.server";

export type SecurityEventSeverity = "info" | "warn" | "high" | "critical";

export type SecurityEventType =
  | "auth.login_failed"
  | "auth.login_succeeded"
  | "auth.login_lockout"
  | "auth.admin_login_failed"
  | "auth.admin_login_lockout"
  | "auth.account_unlocked"
  | "auth.signup_rate_limited"
  | "auth.password_reset_requested"
  | "auth.password_reset_rate_limited"
  | "auth.otp_failed"
  | "auth.otp_rate_limited"
  | "auth.email_verification_rate_limited"
  | "auth.session_rate_limited"
  | "auth.suspicious_ip"
  | "auth.password_changed"
  | "auth.unauthorized"
  | "auth.forbidden"
  | "admin.role_changed"
  | "admin.mfa_required"
  | "admin.action"
  | "payment.verification_failed"
  | "payment.webhook_invalid_signature"
  | "payment.webhook_replay"
  | "payment.amount_mismatch"
  | "payment.currency_mismatch"
  | "payment.reference_mismatch"
  | "payment.settled"
  | "video.invalid_ticket"
  | "video.entitlement_denied"
  | "api.rate_limited"
  | "api.csrf_blocked"
  | "api.validation_rejected";

export type SecurityLogInput = {
  event: SecurityEventType;
  severity?: SecurityEventSeverity;
  request?: Request | null;
  ipOverride?: string | null;
  userId?: string | null;
  identifier?: string | null;
  path?: string | null;
  statusCode?: number | null;
  reason?: string | null;
  details?: Record<string, unknown>;
};

const SENSITIVE_KEY_RE =
  /(password|passwd|secret|token|authorization|cookie|set-cookie|jwt|api_?key|access_?key|private_?key|card|pan|cvv|cvc|pin|otp|mfa_?code|recovery|signature|session_?id|refresh)/i;

export function maskIpForLog(rawIp: string | null | undefined): string {
  const ip = rawIp?.trim();
  if (!ip || ip === "unknown") return "unknown";
  if (ip.includes(".")) {
    const parts = ip.split(".");
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
  }
  if (ip.includes(":")) {
    const parts = ip.split(":");
    return `${parts.slice(0, 3).join(":")}::/48`;
  }
  return "masked";
}

export function maskIdentifierForLog(raw: string | null | undefined): string | null {
  const clean = raw?.trim();
  if (!clean) return null;
  if (clean.includes("@")) {
    const [local, domain] = clean.split("@");
    const safeLocal = local && local.length > 1 ? `${local[0]}***` : "***";
    return domain ? `${safeLocal}@${domain}` : "***";
  }
  const digits = clean.replace(/\D/g, "");
  if (digits.length >= 6) {
    return `${digits.slice(0, 3)}***${digits.slice(-2)}`;
  }
  return "***";
}

export function redactLogValue(
  value: unknown,
  depth = 0,
  env: Record<string, string | undefined> = process.env,
): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactSecretsFromText(value, env).slice(0, 300);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactLogValue(item, depth + 1, env));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else if (/^(email|phone|phone_number|identifier)$/i.test(k) && typeof v === "string") {
        out[k] = maskIdentifierForLog(v);
      } else {
        out[k] = redactLogValue(v, depth + 1, env);
      }
    }
    return out;
  }
  return "[UNSUPPORTED]";
}

export type StructuredSecurityEvent = {
  id: string;
  ts: string;
  kind: "security_event";
  event: SecurityEventType;
  severity: SecurityEventSeverity;
  path: string;
  method: string;
  ipHint: string;
  userId: string | null;
  identifierHint: string | null;
  statusCode: number | null;
  reason: string | null;
  details: Record<string, unknown>;
};

const MAX_RECENT_MEMORY_EVENTS = 500;
const globalSecLog = globalThis as unknown as {
  __msRecentSecurityEvents?: StructuredSecurityEvent[];
};
const recentMemoryEvents: StructuredSecurityEvent[] = (globalSecLog.__msRecentSecurityEvents ??= []);

export function buildStructuredSecurityEvent(
  input: SecurityLogInput,
  env: Record<string, string | undefined> = process.env,
): StructuredSecurityEvent {
  let path = input.path ?? "";
  let method = "";
  let ipHint = input.ipOverride ? maskIpForLog(input.ipOverride) : "unknown";

  if (input.request) {
    try {
      path = path || new URL(input.request.url).pathname;
    } catch {
      // ignore invalid URL
    }
    method = input.request.method.toUpperCase();
    if (!input.ipOverride) {
      ipHint = maskIpForLog(getClientIpAddress(input.request, env));
    }
  }

  return {
    id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ts: new Date().toISOString(),
    kind: "security_event",
    event: input.event,
    severity: input.severity ?? "warn",
    path,
    method,
    ipHint,
    userId: input.userId ? input.userId.slice(0, 64) : null,
    identifierHint: maskIdentifierForLog(input.identifier),
    statusCode: input.statusCode ?? null,
    reason: input.reason ? redactSecretsFromText(input.reason, env).slice(0, 240) : null,
    details: (redactLogValue(input.details ?? {}, 0, env) as Record<string, unknown>) ?? {},
  };
}

/**
 * Emits a structured, redacted security event to server logs, keeps a bounded in-memory buffer,
 * and persists authentication, rate-limit, payment, and high-severity events to `public.security_audit_events`.
 */
export function logSecurityEvent(input: SecurityLogInput): StructuredSecurityEvent {
  const entry = buildStructuredSecurityEvent(input);

  // Store redacted entry in bounded in-memory buffer for instant admin inspection fallback
  recentMemoryEvents.unshift(entry);
  if (recentMemoryEvents.length > MAX_RECENT_MEMORY_EVENTS) {
    recentMemoryEvents.length = MAX_RECENT_MEMORY_EVENTS;
  }

  const serialized = JSON.stringify(entry);

  if (!process.env["VITEST"]) {
    if (entry.severity === "critical" || entry.severity === "high") {
      console.error(serialized);
    } else if (entry.severity === "warn") {
      console.warn(serialized);
    } else {
      console.info(serialized);
    }
  }

  const shouldPersist =
    entry.severity === "high" ||
    entry.severity === "critical" ||
    entry.event.startsWith("auth.") ||
    entry.event.startsWith("payment.") ||
    entry.event === "api.rate_limited" ||
    entry.event === "api.csrf_blocked";

  if (!process.env["VITEST"] && shouldPersist) {
    void persistSecurityAuditEvent(entry).catch(() => {});
  }

  return entry;
}

export function getRecentInMemorySecurityEvents(limit = 200): StructuredSecurityEvent[] {
  return recentMemoryEvents.slice(0, Math.max(1, Math.min(limit, MAX_RECENT_MEMORY_EVENTS)));
}

export function _resetSecurityEventsForTests(): void {
  recentMemoryEvents.length = 0;
}

async function persistSecurityAuditEvent(entry: StructuredSecurityEvent): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabaseAdmin as any).from("security_audit_events").insert({
      event_type: entry.event,
      severity: entry.severity,
      actor_user_id: entry.userId,
      identifier_hint: entry.identifierHint ?? "",
      ip_hint: entry.ipHint,
      request_path: entry.path,
      status_code: entry.statusCode,
      reason: entry.reason ?? "",
      details: entry.details,
    });
  } catch {
    // Non-fatal if migration hasn't been applied yet
  }
}
