// Server-only MarzPay client. Credentials come from secrets and never reach the browser.
import type { Json } from "@/integrations/supabase/types";
import { getServerEnv } from "./env.server";

const BASE = "https://wallet.wearemarz.com/api/v1";

export class MarzPayError extends Error {
  readonly status: number;
  readonly raw: Json | null;
  readonly fieldErrors: Record<string, string[]>;

  constructor(
    message: string,
    opts: { status: number; raw?: Json | null; fieldErrors?: Record<string, string[]> },
  ) {
    super(message);
    this.name = "MarzPayError";
    this.status = opts.status;
    this.raw = opts.raw ?? null;
    this.fieldErrors = opts.fieldErrors ?? {};
  }
}

function authHeader() {
  const key = getServerEnv("MARZPAY_API_KEY");
  const secret = getServerEnv("MARZPAY_API_SECRET");
  if (!key || !secret) throw new Error("Payments are not configured yet. Please try again later.");
  const encoded =
    typeof Buffer !== "undefined"
      ? Buffer.from(`${key}:${secret}`, "utf8").toString("base64")
      : btoa(`${key}:${secret}`);
  return `Basic ${encoded}`;
}

export function marzpayConfigured() {
  return !!getServerEnv("MARZPAY_API_KEY") && !!getServerEnv("MARZPAY_API_SECRET");
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const match172 = /^172\.(\d+)\./.exec(h);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Validates that a MarzPay callback_url is a public HTTPS URL under 255 characters.
 * Returns undefined if invalid/local so the optional callback_url is safely omitted
 * (payment completion still works via direct server polling against MarzPay).
 */
export function sanitizeMarzCallbackUrl(rawUrl?: string | null): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed || trimmed.length > 255) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return undefined;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return undefined;
    if (isPrivateOrLocalHost(parsed.hostname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function extractFieldErrors(json: Record<string, unknown>): Record<string, string[]> {
  const dataObj =
    json["data"] && typeof json["data"] === "object" && !Array.isArray(json["data"])
      ? (json["data"] as Record<string, unknown>)
      : undefined;
  const candidate =
    json["errors"] ??
    dataObj?.["errors"] ??
    json["validation_errors"] ??
    dataObj?.["validation_errors"] ??
    json["details"] ??
    dataObj?.["details"] ??
    json["error"] ??
    dataObj?.["error"];

  if (!candidate) return {};

  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    return trimmed ? { detail: [trimmed] } : {};
  }

  if (Array.isArray(candidate)) {
    const msgs = candidate.map((v) => String(v).trim()).filter(Boolean);
    return msgs.length ? { detail: msgs } : {};
  }

  if (typeof candidate !== "object") return {};

  const out: Record<string, string[]> = {};
  for (const [field, value] of Object.entries(candidate as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      const msgs = value.map((v) => String(v).trim()).filter(Boolean);
      if (msgs.length) out[field] = msgs;
    } else if (typeof value === "string" && value.trim()) {
      out[field] = [value.trim()];
    }
  }
  return out;
}

function formatMarzPayMessage(
  json: Record<string, unknown>,
  status: number,
  fieldErrors: Record<string, string[]>,
): string {
  const dataObj =
    json["data"] && typeof json["data"] === "object" && !Array.isArray(json["data"])
      ? (json["data"] as Record<string, unknown>)
      : undefined;
  const baseMessage =
    (typeof json["message"] === "string" && json["message"].trim()) ||
    (typeof dataObj?.["message"] === "string" && dataObj["message"].trim()) ||
    `MarzPay request failed (${status})`;
  const entries = Object.entries(fieldErrors);
  if (entries.length === 0) return baseMessage;
  const details = entries
    .map(([field, msgs]) =>
      field === "detail" ? msgs.join(", ") : `${field.replace(/_/g, " ")}: ${msgs.join(", ")}`,
    )
    .join("; ");
  return `${baseMessage} (${details})`;
}

const NON_CALLBACK_FIELDS = new Set(["phone", "phone_number", "amount", "reference", "country", "currency"]);

function shouldRetryWithoutCallback(
  status: number,
  json: Record<string, unknown>,
  message: string,
  fieldErrors: Record<string, string[]>,
): boolean {
  const isErrorEnvelope = json["status"] === "error" || json["success"] === false;
  if (status !== 400 && status !== 422 && !isErrorEnvelope) return false;

  const keys = Object.keys(fieldErrors).map((k) => k.toLowerCase());
  const allMessages = Object.values(fieldErrors).flat().join(" ");
  if (
    keys.some((k) => k.includes("callback") || k.includes("webhook") || k.includes("url")) ||
    /callback|webhook/i.test(allMessages)
  ) {
    return true;
  }

  // Do not retry if MarzPay explicitly identified a non-callback field (e.g. phone_number, amount, reference).
  if (keys.some((k) => NON_CALLBACK_FIELDS.has(k))) {
    return false;
  }

  const errorCode = typeof json["error_code"] === "string" ? json["error_code"] : "";
  if (
    /validation/i.test(errorCode) ||
    /check your input|validation|invalid|callback/i.test(message)
  ) {
    return true;
  }
  return false;
}

async function postMarzCollect(payload: Record<string, unknown>) {
  const res = await fetch(`${BASE}/collect-money`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const json = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return { res, json };
}

export async function marzCollect(input: {
  amount: number;
  phone: string;
  reference: string;
  description: string;
  callbackUrl?: string;
}) {
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount < 500) {
    throw new MarzPayError("Payment amount must be at least UGX 500.", { status: 400 });
  }

  const basePayload: Record<string, unknown> = {
    amount,
    phone_number: input.phone.trim(),
    reference: input.reference.trim(),
    description: input.description.trim().slice(0, 100),
    country: "UG",
  };

  const safeCallback = sanitizeMarzCallbackUrl(input.callbackUrl);
  const initialPayload = safeCallback
    ? { ...basePayload, callback_url: safeCallback }
    : basePayload;

  let { res, json } = await postMarzCollect(initialPayload);
  let retriedWithoutCallback = false;

  if (!res.ok || json["status"] === "error" || json["success"] === false) {
    const fieldErrors = extractFieldErrors(json);
    const rawMsg = typeof json["message"] === "string" ? json["message"] : "";

    // On Vercel/preview domains or strict callback URL checks, retry once without optional callback_url.
    // Checkout & Android clients still settle authoritatively via direct MarzPay status polling.
    if (safeCallback && shouldRetryWithoutCallback(res.status, json, rawMsg, fieldErrors)) {
      retriedWithoutCallback = true;
      console.warn(
        `[MarzPay] Retrying collect-money without callback_url after ${res.status} validation response`,
      );
      ({ res, json } = await postMarzCollect(basePayload));
    }
  }

  if (!res.ok || json["status"] === "error" || json["success"] === false) {
    const fieldErrors = extractFieldErrors(json);
    const message = formatMarzPayMessage(json, res.status, fieldErrors);
    const callbackHost = safeCallback ? new URL(safeCallback).hostname : null;
    console.error("[MarzPay] collect-money rejected", {
      status: res.status,
      errorCode: typeof json["error_code"] === "string" ? json["error_code"] : null,
      fields: Object.keys(fieldErrors),
      amount,
      callbackHost,
      retriedWithoutCallback,
    });
    throw new MarzPayError(message, { status: res.status, raw: json as Json, fieldErrors });
  }

  const dataObj = (json["data"] as Record<string, unknown> | undefined) ?? {};
  const tx = (dataObj["transaction"] as Record<string, unknown> | undefined) ?? dataObj;
  return {
    uuid: (tx["uuid"] ?? dataObj["uuid"] ?? json["uuid"]) as string | undefined,
    status: (tx["status"] ?? dataObj["status"]) as string | undefined,
    providerReference: (tx["provider_reference"] ?? dataObj["provider_reference"]) as
      | string
      | undefined,
    raw: json as Json,
  };
}

/** Fetch the authoritative status of a collection from MarzPay. */
export async function marzGetCollection(uuid: string) {
  const res = await fetch(`${BASE}/collect-money/${encodeURIComponent(uuid)}`, {
    headers: { Authorization: authHeader(), Accept: "application/json" },
  });
  const json = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  if (!res.ok) {
    const fieldErrors = extractFieldErrors(json);
    throw new MarzPayError(formatMarzPayMessage(json, res.status, fieldErrors), {
      status: res.status,
      raw: json as Json,
      fieldErrors,
    });
  }
  const dataObj = (json["data"] as Record<string, unknown> | undefined) ?? {};
  const tx = (dataObj["transaction"] as Record<string, unknown> | undefined) ?? dataObj;
  const txAmount = tx["amount"] as { raw?: unknown } | number | string | undefined;
  const collAmount = (dataObj["collection"] as { amount?: { raw?: unknown } } | undefined)?.amount
    ?.raw;
  const rawAmount =
    typeof txAmount === "object" && txAmount !== null ? txAmount.raw : txAmount ?? collAmount;
  return {
    status: (tx["status"] ?? dataObj["status"]) as string | undefined,
    reference: tx["reference"] as string | undefined,
    amount: Number(rawAmount ?? NaN),
    providerReference: tx["provider_reference"] as string | undefined,
    raw: json as Json,
  };
}
