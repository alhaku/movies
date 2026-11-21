// Server-only MarzPay client. Credentials come from secrets and never reach the browser.
import { getServerEnv } from "./env.server";

const BASE = "https://wallet.wearemarz.com/api/v1";

function authHeader() {
  const key = getServerEnv("MARZPAY_API_KEY");
  const secret = getServerEnv("MARZPAY_API_SECRET");
  if (!key || !secret) throw new Error("Payments are not configured yet. Please try again later.");
  return `Basic ${btoa(`${key}:${secret}`)}`;
}

export function marzpayConfigured() {
  return !!getServerEnv("MARZPAY_API_KEY") && !!getServerEnv("MARZPAY_API_SECRET");
}

export async function marzCollect(input: {
  amount: number;
  phone: string;
  reference: string;
  description: string;
  callbackUrl: string;
}) {
  const res = await fetch(`${BASE}/collect-money`, {
    method: "POST",
    headers: { Authorization: authHeader(), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      amount: input.amount,
      phone_number: input.phone,
      reference: input.reference,
      description: input.description,
      callback_url: input.callbackUrl,
      country: "UG",
    }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || json?.status === "error") {
    throw new Error(json?.message || `MarzPay request failed (${res.status})`);
  }
  const tx = json?.data?.transaction ?? {};
  return { uuid: tx.uuid as string | undefined, status: tx.status as string | undefined, providerReference: tx.provider_reference as string | undefined, raw: json };
}

/** Fetch the authoritative status of a collection from MarzPay. */
export async function marzGetCollection(uuid: string) {
  const res = await fetch(`${BASE}/collect-money/${encodeURIComponent(uuid)}`, {
    headers: { Authorization: authHeader(), Accept: "application/json" },
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new Error(json?.message || `MarzPay lookup failed (${res.status})`);
  const tx = json?.data?.transaction ?? json?.data ?? {};
  return {
    status: (tx.status ?? json?.data?.status) as string | undefined,
    reference: tx.reference as string | undefined,
    amount: Number(tx?.amount?.raw ?? tx?.amount ?? json?.data?.collection?.amount?.raw ?? NaN),
    providerReference: tx.provider_reference as string | undefined,
    raw: json,
  };
}
