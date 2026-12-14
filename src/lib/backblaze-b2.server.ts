// Server-only Backblaze B2 Object Storage Client (S3-Compatible API + Native B2 API).
//
// Supports BOTH:
// 1. Backblaze B2 S3-Compatible API (`AWS4-HMAC-SHA256`, pure `node:crypto`, zero extra deps)
//    for standard 25-char Application Keys (`00...` + `K00...`).
// 2. Backblaze B2 Native API (`b2_authorize_account` / `b2_get_upload_url` / `b2_upload_file`)
//    automatically when a 12-char Master Application Key is configured (since Backblaze's S3 API
//    rejects Master Keys with `InvalidAccessKeyId: Malformed Access Key Id`) or if S3 rejects
//    an otherwise valid Native B2 key.
//
// Also automatically normalizes accidental whitespace/quotes/label prefixes and detects swapped
// `B2_KEY_ID` / `B2_APPLICATION_KEY` pairs in memory.
//
// SECURITY:
// - Reads credentials strictly from server-side environment variables (`B2_KEY_ID`,
//   `B2_APPLICATION_KEY`, `B2_BUCKET_NAME`, `B2_ENDPOINT`, `B2_REGION`, `B2_PUBLIC_URL`).
// - Never logs or returns `keyId` or `applicationKey` in any response.
// - Validates all endpoints against HTTPS public Backblaze/S3 origins (blocks SSRF to
//   loopback, private networks, link-local metadata endpoints, and embedded credentials).
// - Strictly sanitizes object keys to block path traversal (`..`).

import crypto from "node:crypto";
import { getServerEnv, sanitizeServerError } from "./env.server";

export type BackblazeKeyFormat =
  | "app-key"
  | "master-key"
  | "invalid-format"
  | "missing";

export type BackblazeTransport = "s3" | "native-b2";

export type BackblazeB2Config = {
  keyId: string;
  applicationKey: string;
  keyFormat: BackblazeKeyFormat;
  transport: BackblazeTransport;
  bucketName: string;
  endpointOrigin: string;
  region: string;
  publicUrl: string | null;
  prefix: string;
};

export type BackblazeB2PublicStatus = {
  configured: boolean;
  bucketName: string | null;
  endpointHost: string | null;
  region: string | null;
  publicUrl: string | null;
  prefix: string;
  missingVars: string[];
  autoDiscoveryAvailable: boolean;
  keyFormat: BackblazeKeyFormat;
  transport: BackblazeTransport;
  credentialWarning?: string | null;
};

export type BackblazeB2ConnectionTestResult = {
  ok: boolean;
  configured: boolean;
  bucketName: string | null;
  endpointHost: string | null;
  region: string | null;
  publicUrl: string | null;
  prefix: string;
  transport?: BackblazeTransport;
  objectCountSample: number;
  sampleKeys: string[];
  latencyMs: number;
  error?: string;
};

type NativeB2AuthSession = {
  keyFingerprint: string;
  accountId: string;
  authorizationToken: string;
  apiUrl: string;
  downloadUrl: string;
  s3ApiUrl: string | null;
  allowedBucketId: string | null;
  allowedBucketName: string | null;
  bucketIdByName: Map<string, string>;
  expiresAt: number;
};

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|127\.\d+\.\d+\.\d+|::1|\[::1\]|0\.0\.0\.0|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

const B2_REQUEST_TIMEOUT_MS = 15_000;
const B2_AUTH_CACHE_TTL_MS = 1000 * 60 * 30;

// Backblaze B2 official key formats:
// - Application Key ID: 25 hex chars starting with 00x (e.g., 005a1b2c3d4e5f60000000001)
// - Master Application Key ID (Account ID): 12 hex chars (e.g., a1b2c3d4e5f6)
// - Application Key secret: 31 chars starting with K00x (e.g., K005...)
const B2_APP_KEY_ID_RE = /^00[0-9][0-9a-f]{22}$/i;
const B2_MASTER_KEY_ID_RE = /^[0-9a-f]{12}$/i;
const B2_APP_KEY_SECRET_RE = /^K00[0-9][A-Za-z0-9+/=_-]{20,40}$/;

let cachedNativeSession: NativeB2AuthSession | null = null;

export function clearBackblazeB2Caches(): void {
  cachedNativeSession = null;
}

function firstEnv(
  names: readonly string[],
  env: Record<string, string | undefined>,
): string | undefined {
  for (const name of names) {
    const val = getServerEnv(name, env);
    if (val) return val;
  }
  return undefined;
}

function cleanCredentialValue(raw: string | undefined): string {
  if (!raw) return "";
  let v = raw.trim().replace(/^['"`]+|['"`]+$/g, "").trim();
  // Strip accidental copied label prefixes like `keyID: 005...` or `applicationKey=K005...`
  v = v.replace(
    /^(?:key\s*id|application\s*key\s*id|b2_key_id|access\s*key\s*id|application\s*key|secret\s*access\s*key|b2_application_key)\s*[:=]\s*/i,
    "",
  );
  v = v.replace(/^['"`]+|['"`]+$/g, "").trim();
  return v;
}

/**
 * Normalizes `B2_KEY_ID` and `B2_APPLICATION_KEY`, auto-swapping if the user accidentally
 * reversed the two values, and classifies the key format safely without ever exposing secrets.
 */
export function normalizeBackblazeCredentials(
  rawKeyId: string | undefined,
  rawAppKey: string | undefined,
): {
  keyId: string;
  applicationKey: string;
  keyFormat: BackblazeKeyFormat;
  swapped: boolean;
  warning: string | null;
} {
  let keyId = cleanCredentialValue(rawKeyId);
  let applicationKey = cleanCredentialValue(rawAppKey);
  let swapped = false;

  if (!keyId || !applicationKey) {
    return {
      keyId,
      applicationKey,
      keyFormat: "missing",
      swapped: false,
      warning: null,
    };
  }

  // Detect accidentally swapped B2_KEY_ID and B2_APPLICATION_KEY
  if (
    B2_APP_KEY_SECRET_RE.test(keyId) &&
    (B2_APP_KEY_ID_RE.test(applicationKey) || B2_MASTER_KEY_ID_RE.test(applicationKey))
  ) {
    const tmp = keyId;
    keyId = applicationKey;
    applicationKey = tmp;
    swapped = true;
  }

  if (B2_APP_KEY_ID_RE.test(keyId)) {
    return {
      keyId,
      applicationKey,
      keyFormat: "app-key",
      swapped,
      warning: swapped
        ? "Detected swapped B2_KEY_ID and B2_APPLICATION_KEY values and auto-corrected them."
        : null,
    };
  }

  if (B2_MASTER_KEY_ID_RE.test(keyId)) {
    return {
      keyId,
      applicationKey,
      keyFormat: "master-key",
      swapped,
      warning:
        "Master Application Key (12-char Account ID) detected — using Backblaze Native B2 API automatically.",
    };
  }

  // Helpful, secret-safe format hint (never includes secret characters)
  let warning: string;
  if (B2_APP_KEY_SECRET_RE.test(keyId)) {
    warning =
      "B2_KEY_ID appears to contain an Application Key secret (starts with K00...) instead of the 25-character keyID (starts with 00...).";
  } else if (/^[0-9a-f]{24}$/i.test(keyId)) {
    warning =
      "B2_KEY_ID is 24 hex characters (which looks like a Bucket ID). Use the 25-character Application keyID (starts with 00...) from Backblaze App Keys.";
  } else {
    warning = `B2_KEY_ID (length ${keyId.length}) does not match a Backblaze keyID (25 hex chars starting with 00..., or 12-char Account ID). Make sure you copied the keyID, not the keyName.`;
  }

  return {
    keyId,
    applicationKey,
    keyFormat: "invalid-format",
    swapped,
    warning,
  };
}

/**
 * Sanitizes a Backblaze bucket name (S3 / B2 rules: 3-63 chars, alphanumeric + hyphens).
 */
export function normalizeSafeB2BucketName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"`]+|['"`]+$/g, "").trim();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Validates and normalizes a Backblaze B2 S3 endpoint URL (strict HTTPS, public host only).
 */
export function normalizeSafeB2Endpoint(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"`]+|['"`]+$/g, "").trim().replace(/\/+$/, "");
  if (!cleaned) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned) && !/^https:\/\//i.test(cleaned)) {
    return null;
  }
  const candidate = /^https:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      !host.includes(".") ||
      PRIVATE_OR_LOCAL_HOST_RE.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Validates an optional Backblaze public bucket/CDN base URL (e.g. `https://f005.backblazeb2.com/file/my-bucket`
 * or a custom Cloudflare CDN domain fronting B2).
 */
export function normalizeSafeB2PublicUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"`]+|['"`]+$/g, "").trim().replace(/\/+$/, "");
  if (!cleaned) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned) && !/^https:\/\//i.test(cleaned)) {
    return null;
  }
  const candidate = /^https:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      !host.includes(".") ||
      PRIVATE_OR_LOCAL_HOST_RE.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return cleanPath && cleanPath !== "/" ? `${parsed.origin}${cleanPath}` : parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Extracts Backblaze B2 region (e.g., `us-west-004`, `us-east-005`, `eu-central-003`)
 * from an S3 endpoint such as `https://s3.us-west-004.backblazeb2.com`.
 */
export function extractB2RegionFromEndpoint(endpointOrigin: string): string | null {
  try {
    const host = new URL(endpointOrigin).hostname.toLowerCase();
    const m = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(host);
    if (m?.[1]) return m[1].toLowerCase();
  } catch {
    // ignore
  }
  return null;
}

/**
 * Sanitizes a safe B2 key prefix (default `"rivestream"`).
 */
export function sanitizeB2Prefix(raw: string | null | undefined): string {
  const cleaned = (raw ?? "rivestream")
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-zA-Z0-9/_-]/g, "");
  if (!cleaned || cleaned.includes("..")) return "rivestream";
  return cleaned.replace(/\/{2,}/g, "/");
}

/**
 * Validates and normalizes an object key inside the bucket, blocking traversal and invalid chars.
 */
export function sanitizeB2ObjectKey(rawKey: string): string | null {
  const trimmed = rawKey.trim().replace(/^\/+/, "");
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.includes("..") || trimmed.includes("\\")) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 31 || code === 127) return null;
  }
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === "." || seg === ".." || !/^[a-zA-Z0-9._-]+$/.test(seg)) {
      return null;
    }
  }
  return segments.join("/");
}

/**
 * Returns non-sensitive Backblaze B2 configuration status safe for Admin dashboards.
 * NEVER exposes `B2_KEY_ID` or `B2_APPLICATION_KEY`.
 */
export function getBackblazeB2ConfigStatus(
  env: Record<string, string | undefined> = process.env,
): BackblazeB2PublicStatus {
  const rawKeyId = firstEnv(
    ["B2_KEY_ID", "B2_APPLICATION_KEY_ID", "BACKBLAZE_KEY_ID", "BACKBLAZE_B2_KEY_ID"],
    env,
  );
  const rawAppKey = firstEnv(
    ["B2_APPLICATION_KEY", "BACKBLAZE_APPLICATION_KEY", "BACKBLAZE_B2_APPLICATION_KEY"],
    env,
  );
  const creds = normalizeBackblazeCredentials(rawKeyId, rawAppKey);

  const bucketName = normalizeSafeB2BucketName(
    firstEnv(["B2_BUCKET_NAME", "BACKBLAZE_BUCKET_NAME", "BACKBLAZE_B2_BUCKET_NAME"], env),
  );
  const rawRegion = firstEnv(["B2_REGION", "BACKBLAZE_REGION", "BACKBLAZE_B2_REGION"], env)
    ?.trim()
    .toLowerCase();
  const explicitEndpoint = normalizeSafeB2Endpoint(
    firstEnv(["B2_ENDPOINT", "B2_S3_ENDPOINT", "BACKBLAZE_ENDPOINT", "BACKBLAZE_B2_ENDPOINT"], env),
  );
  const derivedEndpoint =
    explicitEndpoint ??
    (rawRegion && /^[a-z0-9-]{3,32}$/.test(rawRegion)
      ? `https://s3.${rawRegion}.backblazeb2.com`
      : null);
  const region =
    (derivedEndpoint ? extractB2RegionFromEndpoint(derivedEndpoint) : null) ??
    (rawRegion && /^[a-z0-9-]{3,32}$/.test(rawRegion) ? rawRegion : null);
  const publicUrl = normalizeSafeB2PublicUrl(
    firstEnv(["B2_PUBLIC_URL", "BACKBLAZE_PUBLIC_URL", "BACKBLAZE_B2_PUBLIC_URL"], env),
  );
  const prefix = sanitizeB2Prefix(firstEnv(["B2_RIVESTREAM_PREFIX"], env));

  const missingVars: string[] = [];
  if (!creds.keyId) missingVars.push("B2_KEY_ID");
  if (!creds.applicationKey) missingVars.push("B2_APPLICATION_KEY");
  if (!bucketName) missingVars.push("B2_BUCKET_NAME");

  const autoDiscoveryAvailable = Boolean(creds.keyId && creds.applicationKey && !derivedEndpoint);
  const transport: BackblazeTransport =
    creds.keyFormat === "master-key" ? "native-b2" : "s3";

  const endpointHost = derivedEndpoint
    ? (() => {
        try {
          return new URL(derivedEndpoint).hostname;
        } catch {
          return null;
        }
      })()
    : null;

  return {
    configured: Boolean(creds.keyId && creds.applicationKey && bucketName),
    bucketName,
    endpointHost,
    region,
    publicUrl,
    prefix,
    missingVars,
    autoDiscoveryAvailable,
    keyFormat: creds.keyFormat,
    transport,
    credentialWarning: creds.warning,
  };
}

// ---------------------------------------------------------------------------
// Backblaze Native B2 API (`b2_authorize_account`, upload, list, download)
// ---------------------------------------------------------------------------

async function authorizeNativeB2(
  keyId: string,
  applicationKey: string,
  fetchImpl: typeof fetch = fetch,
  forceRefresh = false,
): Promise<NativeB2AuthSession> {
  const keyFingerprint = crypto
    .createHash("sha256")
    .update(`${keyId}:${applicationKey.slice(0, 8)}`)
    .digest("hex")
    .slice(0, 16);

  const now = Date.now();
  if (
    !forceRefresh &&
    cachedNativeSession &&
    cachedNativeSession.keyFingerprint === keyFingerprint &&
    cachedNativeSession.expiresAt > now
  ) {
    return cachedNativeSession;
  }

  const basic = Buffer.from(`${keyId}:${applicationKey}`, "utf8").toString("base64");
  const res = await fetchImpl("https://api.backblazeb2.com/b2api/v2/b2_authorize_account", {
    method: "GET",
    headers: {
      Authorization: `Basic ${basic}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const credsCheck = normalizeBackblazeCredentials(keyId, applicationKey);
    const hint = credsCheck.warning
      ? ` ${credsCheck.warning}`
      : " Check that B2_KEY_ID is your Backblaze Application keyID (25 hex chars starting with 00...) and B2_APPLICATION_KEY is the matching applicationKey (starts with K00...).";
    throw new Error(`Backblaze B2 authorization failed (HTTP ${res.status}).${hint}`);
  }

  const json = (await res.json()) as {
    accountId?: unknown;
    authorizationToken?: unknown;
    apiUrl?: unknown;
    downloadUrl?: unknown;
    s3ApiUrl?: unknown;
    allowed?: { bucketId?: unknown; bucketName?: unknown } | null;
  };

  const apiUrl = normalizeSafeB2Endpoint(typeof json.apiUrl === "string" ? json.apiUrl : null);
  const downloadUrl = normalizeSafeB2PublicUrl(
    typeof json.downloadUrl === "string" ? json.downloadUrl : null,
  );
  const s3ApiUrl = normalizeSafeB2Endpoint(
    typeof json.s3ApiUrl === "string" ? json.s3ApiUrl : null,
  );
  const authorizationToken =
    typeof json.authorizationToken === "string" ? json.authorizationToken.trim() : "";
  const accountId = typeof json.accountId === "string" ? json.accountId.trim() : "";

  if (!apiUrl && !s3ApiUrl) {
    throw new Error("Backblaze B2 authorization did not return a valid API endpoint.");
  }

  const allowedBucketId =
    typeof json.allowed?.bucketId === "string" && json.allowed.bucketId.trim()
      ? json.allowed.bucketId.trim()
      : null;
  const allowedBucketName = normalizeSafeB2BucketName(
    typeof json.allowed?.bucketName === "string" ? json.allowed.bucketName : null,
  );

  const bucketIdByName = new Map<string, string>();
  if (allowedBucketId && allowedBucketName) {
    bucketIdByName.set(allowedBucketName.toLowerCase(), allowedBucketId);
  }

  const session: NativeB2AuthSession = {
    keyFingerprint,
    accountId,
    authorizationToken,
    apiUrl: apiUrl ?? s3ApiUrl!,
    downloadUrl: downloadUrl ?? apiUrl ?? s3ApiUrl!,
    s3ApiUrl,
    allowedBucketId,
    allowedBucketName,
    bucketIdByName,
    expiresAt: now + B2_AUTH_CACHE_TTL_MS,
  };

  cachedNativeSession = session;
  return session;
}

async function resolveNativeBucketId(
  session: NativeB2AuthSession,
  bucketName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const cached = session.bucketIdByName.get(bucketName.toLowerCase());
  if (cached) return cached;

  if (
    session.allowedBucketId &&
    (!session.allowedBucketName ||
      session.allowedBucketName.toLowerCase() === bucketName.toLowerCase())
  ) {
    session.bucketIdByName.set(bucketName.toLowerCase(), session.allowedBucketId);
    return session.allowedBucketId;
  }

  const res = await fetchImpl(`${session.apiUrl}/b2api/v2/b2_list_buckets`, {
    method: "POST",
    headers: {
      Authorization: session.authorizationToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      accountId: session.accountId,
      bucketName,
    }),
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(
      `Backblaze B2 could not look up bucket "${bucketName}" (HTTP ${res.status}). Check B2_BUCKET_NAME and key permissions.`,
    );
  }

  const json = (await res.json()) as {
    buckets?: Array<{ bucketId?: unknown; bucketName?: unknown }>;
  };
  const match = Array.isArray(json.buckets)
    ? json.buckets.find(
        (b) =>
          typeof b.bucketName === "string" &&
          b.bucketName.toLowerCase() === bucketName.toLowerCase() &&
          typeof b.bucketId === "string",
      )
    : undefined;

  if (!match || typeof match.bucketId !== "string") {
    throw new Error(`Backblaze B2 bucket "${bucketName}" was not found for this account/key.`);
  }

  session.bucketIdByName.set(bucketName.toLowerCase(), match.bucketId);
  return match.bucketId;
}

function encodeB2NativeFileName(cleanKey: string): string {
  return cleanKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

async function nativeB2HeadObject(
  config: BackblazeB2Config,
  cleanKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ exists: boolean; contentLength: number | null; contentType: string | null; etag: string | null }> {
  try {
    const session = await authorizeNativeB2(config.keyId, config.applicationKey, fetchImpl);
    const bucketId = await resolveNativeBucketId(session, config.bucketName, fetchImpl);
    const res = await fetchImpl(`${session.apiUrl}/b2api/v2/b2_list_file_names`, {
      method: "POST",
      headers: {
        Authorization: session.authorizationToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        bucketId,
        startFileName: cleanKey,
        prefix: cleanKey,
        maxFileCount: 1,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      return { exists: false, contentLength: null, contentType: null, etag: null };
    }
    const json = (await res.json()) as {
      files?: Array<{
        fileName?: unknown;
        contentLength?: unknown;
        contentType?: unknown;
        contentSha1?: unknown;
      }>;
    };
    const file = Array.isArray(json.files)
      ? json.files.find((f) => f.fileName === cleanKey)
      : undefined;
    if (!file) {
      return { exists: false, contentLength: null, contentType: null, etag: null };
    }
    return {
      exists: true,
      contentLength: typeof file.contentLength === "number" ? file.contentLength : null,
      contentType: typeof file.contentType === "string" ? file.contentType : null,
      etag: typeof file.contentSha1 === "string" ? file.contentSha1 : null,
    };
  } catch {
    return { exists: false, contentLength: null, contentType: null, etag: null };
  }
}

async function nativeB2PutObject(params: {
  config: BackblazeB2Config;
  cleanKey: string;
  bodyBytes: Uint8Array;
  contentType: string;
  cacheControl?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; objectKey: string; publicUrl: string | null; etag: string | null }> {
  const activeFetch = params.fetchImpl ?? fetch;
  const session = await authorizeNativeB2(
    params.config.keyId,
    params.config.applicationKey,
    activeFetch,
  );
  const bucketId = await resolveNativeBucketId(session, params.config.bucketName, activeFetch);

  const upRes = await activeFetch(`${session.apiUrl}/b2api/v2/b2_get_upload_url`, {
    method: "POST",
    headers: {
      Authorization: session.authorizationToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ bucketId }),
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!upRes.ok) {
    throw new Error(`Backblaze B2 failed to obtain upload URL (HTTP ${upRes.status}).`);
  }

  const upJson = (await upRes.json()) as {
    uploadUrl?: unknown;
    authorizationToken?: unknown;
  };
  const uploadUrl =
    typeof upJson.uploadUrl === "string" ? upJson.uploadUrl.trim() : "";
  const uploadAuth =
    typeof upJson.authorizationToken === "string" ? upJson.authorizationToken.trim() : "";
  if (!uploadUrl || !uploadAuth || !normalizeSafeB2Endpoint(uploadUrl)) {
    throw new Error("Backblaze B2 returned an invalid upload URL.");
  }

  const sha1 = crypto.createHash("sha1").update(params.bodyBytes).digest("hex");
  const headers: Record<string, string> = {
    Authorization: uploadAuth,
    "X-Bz-File-Name": encodeB2NativeFileName(params.cleanKey),
    "Content-Type": params.contentType.split(";")[0]?.trim() || "b2/x-auto",
    "X-Bz-Content-Sha1": sha1,
  };
  if (params.cacheControl) {
    headers["X-Bz-Info-b2-cache-control"] = encodeURIComponent(params.cacheControl);
  }

  const putRes = await activeFetch(uploadUrl, {
    method: "POST",
    headers,
    body: new Uint8Array(params.bodyBytes),
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!putRes.ok) {
    const errSnippet = (await putRes.text().catch(() => "")).slice(0, 220);
    throw new Error(
      sanitizeServerError(
        `Backblaze B2 Native upload failed for ${params.cleanKey} (HTTP ${putRes.status}): ${errSnippet || putRes.statusText}`,
      ),
    );
  }

  return {
    ok: true,
    objectKey: params.cleanKey,
    publicUrl: buildBackblazePublicObjectUrl(params.config, params.cleanKey),
    etag: sha1,
  };
}

async function nativeB2GetJson<T>(
  config: BackblazeB2Config,
  cleanKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<T | null> {
  try {
    const session = await authorizeNativeB2(config.keyId, config.applicationKey, fetchImpl);
    const url = `${session.downloadUrl}/file/${encodeURIComponent(config.bucketName)}/${encodeB2NativeFileName(cleanKey)}`;
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: session.authorizationToken },
      signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function nativeB2ListObjects(params: {
  config: BackblazeB2Config;
  prefix?: string;
  maxKeys?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ keys: string[]; isTruncated: boolean }> {
  const activeFetch = params.fetchImpl ?? fetch;
  const session = await authorizeNativeB2(
    params.config.keyId,
    params.config.applicationKey,
    activeFetch,
  );
  const bucketId = await resolveNativeBucketId(session, params.config.bucketName, activeFetch);
  const maxFileCount = Math.max(1, Math.min(1000, params.maxKeys ?? 50));

  const res = await activeFetch(`${session.apiUrl}/b2api/v2/b2_list_file_names`, {
    method: "POST",
    headers: {
      Authorization: session.authorizationToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      bucketId,
      prefix: params.prefix ?? "",
      maxFileCount,
    }),
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Backblaze B2 Native list failed (HTTP ${res.status}).`);
  }

  const json = (await res.json()) as {
    files?: Array<{ fileName?: unknown }>;
    nextFileName?: unknown;
  };
  const keys = Array.isArray(json.files)
    ? json.files
        .map((f) => (typeof f.fileName === "string" ? f.fileName : ""))
        .filter(Boolean)
    : [];

  return {
    keys,
    isTruncated: Boolean(json.nextFileName),
  };
}

/**
 * Resolves the full server-only Backblaze B2 configuration (auto-discovering endpoint
 * and automatically selecting Native B2 transport for Master Keys).
 */
export async function resolveBackblazeB2Config(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<BackblazeB2Config> {
  const rawKeyId = firstEnv(
    ["B2_KEY_ID", "B2_APPLICATION_KEY_ID", "BACKBLAZE_KEY_ID", "BACKBLAZE_B2_KEY_ID"],
    env,
  );
  const rawAppKey = firstEnv(
    ["B2_APPLICATION_KEY", "BACKBLAZE_APPLICATION_KEY", "BACKBLAZE_B2_APPLICATION_KEY"],
    env,
  );
  const creds = normalizeBackblazeCredentials(rawKeyId, rawAppKey);
  if (!creds.keyId || !creds.applicationKey) {
    throw new Error(
      "Backblaze B2 credentials are not configured (missing B2_KEY_ID or B2_APPLICATION_KEY).",
    );
  }

  let bucketName = normalizeSafeB2BucketName(
    firstEnv(["B2_BUCKET_NAME", "BACKBLAZE_BUCKET_NAME", "BACKBLAZE_B2_BUCKET_NAME"], env),
  );
  const rawRegion = firstEnv(["B2_REGION", "BACKBLAZE_REGION", "BACKBLAZE_B2_REGION"], env)
    ?.trim()
    .toLowerCase();
  let endpointOrigin =
    normalizeSafeB2Endpoint(
      firstEnv(
        ["B2_ENDPOINT", "B2_S3_ENDPOINT", "BACKBLAZE_ENDPOINT", "BACKBLAZE_B2_ENDPOINT"],
        env,
      ),
    ) ??
    (rawRegion && /^[a-z0-9-]{3,32}$/.test(rawRegion)
      ? `https://s3.${rawRegion}.backblazeb2.com`
      : null);

  const explicitPublicUrl = normalizeSafeB2PublicUrl(
    firstEnv(["B2_PUBLIC_URL", "BACKBLAZE_PUBLIC_URL", "BACKBLAZE_B2_PUBLIC_URL"], env),
  );

  // Use Native B2 transport automatically for 12-char Master Keys (since B2 S3 rejects Master Keys),
  // or authorize Native B2 if endpoint/bucketName need auto-discovery or key format looks unusual.
  let transport: BackblazeTransport = creds.keyFormat === "master-key" ? "native-b2" : "s3";

  if (!endpointOrigin || !bucketName || creds.keyFormat === "invalid-format") {
    const session = await authorizeNativeB2(creds.keyId, creds.applicationKey, fetchImpl);
    if (!endpointOrigin) endpointOrigin = session.s3ApiUrl ?? session.apiUrl;
    if (!bucketName && session.allowedBucketName) {
      bucketName = session.allowedBucketName;
    }
    if (creds.keyFormat !== "app-key") {
      transport = "native-b2";
    }
  }

  if (!bucketName) {
    throw new Error("Backblaze B2 bucket name is not configured (missing B2_BUCKET_NAME).");
  }
  if (!endpointOrigin) {
    throw new Error(
      "Backblaze B2 S3 endpoint could not be resolved (set B2_ENDPOINT or B2_REGION).",
    );
  }

  const region =
    extractB2RegionFromEndpoint(endpointOrigin) ??
    (rawRegion && /^[a-z0-9-]{3,32}$/.test(rawRegion) ? rawRegion : "us-west-004");
  const prefix = sanitizeB2Prefix(firstEnv(["B2_RIVESTREAM_PREFIX"], env));

  return {
    keyId: creds.keyId,
    applicationKey: creds.applicationKey,
    keyFormat: creds.keyFormat,
    transport,
    bucketName,
    endpointOrigin,
    region,
    publicUrl: explicitPublicUrl,
    prefix,
  };
}

// ---------------------------------------------------------------------------
// AWS Signature Version 4 (AWS4-HMAC-SHA256) for Backblaze B2 S3 API
// ---------------------------------------------------------------------------

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeS3ObjectPath(bucketName: string, objectKey?: string): string {
  const bucketPart = rfc3986Encode(bucketName);
  if (!objectKey) return `/${bucketPart}`;
  const keyPart = objectKey
    .split("/")
    .map((seg) => rfc3986Encode(seg))
    .join("/");
  return `/${bucketPart}/${keyPart}`;
}

function sha256Hex(data: Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

export function signBackblazeS3Request(params: {
  config: Pick<
    BackblazeB2Config,
    "keyId" | "applicationKey" | "bucketName" | "endpointOrigin" | "region"
  >;
  method: "GET" | "HEAD" | "PUT" | "POST" | "DELETE";
  objectKey?: string;
  queryParams?: Record<string, string>;
  body?: Uint8Array | string;
  contentType?: string;
  cacheControl?: string;
  unsignedPayload?: boolean;
  now?: Date;
}): {
  url: string;
  headers: Record<string, string>;
} {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const parsedEndpoint = new URL(params.config.endpointOrigin);
  const hostHeader = parsedEndpoint.port
    ? `${parsedEndpoint.hostname}:${parsedEndpoint.port}`
    : parsedEndpoint.hostname;

  const canonicalUri = encodeS3ObjectPath(params.config.bucketName, params.objectKey);

  const sortedQueryEntries = Object.entries(params.queryParams ?? {}).sort(([aKey, aVal], [bKey, bVal]) =>
    aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey),
  );
  const canonicalQueryString = sortedQueryEntries
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join("&");

  const payloadBytes =
    params.body === undefined
      ? new Uint8Array(0)
      : typeof params.body === "string"
        ? Buffer.from(params.body, "utf8")
        : params.body;
  const payloadHash = params.unsignedPayload ? "UNSIGNED-PAYLOAD" : sha256Hex(payloadBytes);

  const canonicalHeadersMap: Record<string, string> = {
    host: hostHeader,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (params.contentType) {
    canonicalHeadersMap["content-type"] = params.contentType.trim();
  }

  const sortedHeaderNames = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${canonicalHeadersMap[name]}\n`)
    .join("");
  const signedHeaders = sortedHeaderNames.join(";");

  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.config.applicationKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.config.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.config.keyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers: Record<string, string> = {
    Authorization: authorization,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (params.contentType) {
    headers["Content-Type"] = params.contentType.trim();
  }
  if (params.cacheControl) {
    headers["Cache-Control"] = params.cacheControl;
  }

  const url = `${params.config.endpointOrigin}${canonicalUri}${
    canonicalQueryString ? `?${canonicalQueryString}` : ""
  }`;

  return { url, headers };
}

export function buildBackblazePublicObjectUrl(
  config: Pick<BackblazeB2Config, "publicUrl">,
  objectKey: string,
): string | null {
  if (!config.publicUrl) return null;
  const cleanKey = sanitizeB2ObjectKey(objectKey);
  if (!cleanKey) return null;
  return `${config.publicUrl}/${cleanKey}`;
}

export async function headBackblazeObject(params: {
  config: BackblazeB2Config;
  objectKey: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  exists: boolean;
  contentLength: number | null;
  contentType: string | null;
  etag: string | null;
}> {
  const cleanKey = sanitizeB2ObjectKey(params.objectKey);
  if (!cleanKey) {
    return { exists: false, contentLength: null, contentType: null, etag: null };
  }
  if (params.config.transport === "native-b2") {
    return nativeB2HeadObject(params.config, cleanKey, params.fetchImpl);
  }
  const signed = signBackblazeS3Request({
    config: params.config,
    method: "HEAD",
    objectKey: cleanKey,
  });
  const activeFetch = params.fetchImpl ?? fetch;
  try {
    const res = await activeFetch(signed.url, {
      method: "HEAD",
      headers: signed.headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      return { exists: false, contentLength: null, contentType: null, etag: null };
    }
    const len = Number(res.headers.get("content-length") ?? "");
    return {
      exists: true,
      contentLength: Number.isFinite(len) && len >= 0 ? len : null,
      contentType: res.headers.get("content-type"),
      etag: res.headers.get("etag"),
    };
  } catch {
    return { exists: false, contentLength: null, contentType: null, etag: null };
  }
}

export async function putBackblazeObject(params: {
  config: BackblazeB2Config;
  objectKey: string;
  body: Uint8Array | string;
  contentType: string;
  cacheControl?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; objectKey: string; publicUrl: string | null; etag: string | null }> {
  const cleanKey = sanitizeB2ObjectKey(params.objectKey);
  if (!cleanKey) {
    throw new Error("Invalid Backblaze B2 object key.");
  }

  const bodyBytes =
    typeof params.body === "string" ? Buffer.from(params.body, "utf8") : params.body;

  if (params.config.transport === "native-b2") {
    return nativeB2PutObject({
      config: params.config,
      cleanKey,
      bodyBytes,
      contentType: params.contentType,
      cacheControl: params.cacheControl,
      fetchImpl: params.fetchImpl,
    });
  }

  const signed = signBackblazeS3Request({
    config: params.config,
    method: "PUT",
    objectKey: cleanKey,
    body: bodyBytes,
    contentType: params.contentType,
    cacheControl: params.cacheControl,
  });

  const activeFetch = params.fetchImpl ?? fetch;
  const res = await activeFetch(signed.url, {
    method: "PUT",
    headers: signed.headers,
    body: new Uint8Array(bodyBytes),
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errSnippet = (await res.text().catch(() => "")).slice(0, 260);
    // If S3 rejects AccessKeyId (e.g. Master Key or non-S3 key), seamlessly try Native B2 API
    if (res.status === 403 && /InvalidAccessKeyId|Malformed Access Key/i.test(errSnippet)) {
      try {
        const nativeResult = await nativeB2PutObject({
          config: params.config,
          cleanKey,
          bodyBytes,
          contentType: params.contentType,
          cacheControl: params.cacheControl,
          fetchImpl: activeFetch,
        });
        params.config.transport = "native-b2";
        return nativeResult;
      } catch {
        throw new Error(
          `Backblaze B2 rejected B2_KEY_ID (InvalidAccessKeyId). Verify B2_KEY_ID is your 25-character Application keyID (starts with 00..., not the keyName or Bucket ID) and B2_APPLICATION_KEY is the matching applicationKey (starts with K00...).`,
        );
      }
    }
    throw new Error(
      sanitizeServerError(
        `Backblaze B2 PUT failed for ${cleanKey} (HTTP ${res.status}): ${errSnippet || res.statusText}`,
      ),
    );
  }

  return {
    ok: true,
    objectKey: cleanKey,
    publicUrl: buildBackblazePublicObjectUrl(params.config, cleanKey),
    etag: res.headers.get("etag"),
  };
}

export async function getBackblazeObjectJson<T>(params: {
  config: BackblazeB2Config;
  objectKey: string;
  fetchImpl?: typeof fetch;
}): Promise<T | null> {
  const cleanKey = sanitizeB2ObjectKey(params.objectKey);
  if (!cleanKey) return null;
  if (params.config.transport === "native-b2") {
    return nativeB2GetJson<T>(params.config, cleanKey, params.fetchImpl);
  }
  const signed = signBackblazeS3Request({
    config: params.config,
    method: "GET",
    objectKey: cleanKey,
  });
  const activeFetch = params.fetchImpl ?? fetch;
  try {
    const res = await activeFetch(signed.url, {
      method: "GET",
      headers: signed.headers,
      signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export async function listBackblazeObjects(params: {
  config: BackblazeB2Config;
  prefix?: string;
  maxKeys?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ keys: string[]; isTruncated: boolean }> {
  if (params.config.transport === "native-b2") {
    return nativeB2ListObjects(params);
  }

  const maxKeys = Math.max(1, Math.min(1000, params.maxKeys ?? 50));
  const queryParams: Record<string, string> = {
    "list-type": "2",
    "max-keys": String(maxKeys),
  };
  if (params.prefix) {
    queryParams["prefix"] = params.prefix;
  }

  const signed = signBackblazeS3Request({
    config: params.config,
    method: "GET",
    queryParams,
  });

  const activeFetch = params.fetchImpl ?? fetch;
  const res = await activeFetch(signed.url, {
    method: "GET",
    headers: signed.headers,
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errSnippet = (await res.text().catch(() => "")).slice(0, 260);
    if (res.status === 403 && /InvalidAccessKeyId|Malformed Access Key/i.test(errSnippet)) {
      try {
        const nativeList = await nativeB2ListObjects(params);
        params.config.transport = "native-b2";
        return nativeList;
      } catch {
        throw new Error(
          `Backblaze B2 rejected B2_KEY_ID (InvalidAccessKeyId). Verify B2_KEY_ID is your 25-character Application keyID (starts with 00..., not the keyName or Bucket ID) and B2_APPLICATION_KEY is the matching applicationKey (starts with K00...).`,
        );
      }
    }
    throw new Error(
      sanitizeServerError(
        `Backblaze B2 ListObjects failed (HTTP ${res.status}): ${errSnippet || res.statusText}`,
      ),
    );
  }

  const xml = await res.text();
  const keys: string[] = [];
  const keyRe = /<Key>([\s\S]*?)<\/Key>/g;
  let match: RegExpExecArray | null;
  while ((match = keyRe.exec(xml)) !== null) {
    if (match[1]) keys.push(decodeXmlEntities(match[1]));
  }
  const isTruncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  return { keys, isTruncated };
}

/**
 * Verifies live Backblaze B2 bucket connectivity & credentials.
 * Automatically uses S3 API for Application Keys and Native B2 API for Master Keys.
 * Returns structured diagnostics safe for Admin UI without exposing secrets.
 */
export async function testBackblazeB2Connection(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<BackblazeB2ConnectionTestResult> {
  const status = getBackblazeB2ConfigStatus(env);
  const startedAt = Date.now();
  if (!status.configured) {
    return {
      ok: false,
      configured: false,
      bucketName: status.bucketName,
      endpointHost: status.endpointHost,
      region: status.region,
      publicUrl: status.publicUrl,
      prefix: status.prefix,
      objectCountSample: 0,
      sampleKeys: [],
      latencyMs: Date.now() - startedAt,
      error: `Missing server environment variables: ${status.missingVars.join(", ")}`,
    };
  }

  try {
    const config = await resolveBackblazeB2Config(env, fetchImpl);
    const listed = await listBackblazeObjects({
      config,
      prefix: `${config.prefix}/`,
      maxKeys: 25,
      fetchImpl,
    });
    return {
      ok: true,
      configured: true,
      bucketName: config.bucketName,
      endpointHost: new URL(config.endpointOrigin).hostname,
      region: config.region,
      publicUrl: config.publicUrl,
      prefix: config.prefix,
      transport: config.transport,
      objectCountSample: listed.keys.length,
      sampleKeys: listed.keys.slice(0, 10),
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      bucketName: status.bucketName,
      endpointHost: status.endpointHost,
      region: status.region,
      publicUrl: status.publicUrl,
      prefix: status.prefix,
      transport: status.transport,
      objectCountSample: 0,
      sampleKeys: [],
      latencyMs: Date.now() - startedAt,
      error: sanitizeServerError(err, "Backblaze B2 connection test failed."),
    };
  }
}

// ---------------------------------------------------------------------------
// Presigned GET URLs & Streaming Multipart Uploads (Full-Length Movie Files)
// ---------------------------------------------------------------------------

const DEFAULT_MULTIPART_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB parts (fewer HTTP round-trips, high throughput)
const DEFAULT_MULTIPART_CONCURRENCY = 6; // 6 parallel part uploads per file
const DEFAULT_MULTIPART_PART_RETRIES = 2;
const DEFAULT_MAX_STREAM_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB safety cap per video
const MULTIPART_PART_TIMEOUT_MS = 120_000;

/**
 * Generates an AWS Signature V4 presigned GET URL for a Backblaze B2 object.
 * Supports full browser `<video>` HTTP `Range` seeking even on private B2 buckets.
 */
export function signBackblazePresignedGetUrl(params: {
  config: Pick<
    BackblazeB2Config,
    "keyId" | "applicationKey" | "bucketName" | "endpointOrigin" | "region"
  >;
  objectKey: string;
  expiresSeconds?: number;
  now?: Date;
}): string | null {
  const cleanKey = sanitizeB2ObjectKey(params.objectKey);
  if (!cleanKey) return null;

  const expires = Math.max(60, Math.min(7 * 24 * 3600, Math.floor(params.expiresSeconds ?? 3600)));
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const parsedEndpoint = new URL(params.config.endpointOrigin);
  const hostHeader = parsedEndpoint.port
    ? `${parsedEndpoint.hostname}:${parsedEndpoint.port}`
    : parsedEndpoint.hostname;

  const canonicalUri = encodeS3ObjectPath(params.config.bucketName, cleanKey);
  const credentialScope = `${dateStamp}/${params.config.region}/s3/aws4_request`;

  const queryParams: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${params.config.keyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  };

  const canonicalQueryString = Object.entries(queryParams)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join("&");

  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQueryString,
    `host:${hostHeader}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.config.applicationKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.config.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");

  return `${params.config.endpointOrigin}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

function escapeXmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function concatUint8Arrays(chunks: Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1 && chunks[0] && chunks[0].byteLength === totalLength) {
    return chunks[0];
  }
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function* iterateFixedSizeParts(
  stream: ReadableStream<Uint8Array>,
  partSizeBytes: number,
  maxBytes: number,
): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  let buffered: Uint8Array[] = [];
  let bufferedLen = 0;
  let totalRead = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalRead += value.byteLength;
      if (totalRead > maxBytes) {
        throw new Error(
          `Video stream exceeded maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        );
      }

      let cursor = value;
      while (bufferedLen + cursor.byteLength >= partSizeBytes) {
        const needed = partSizeBytes - bufferedLen;
        const head = cursor.subarray(0, needed);
        buffered.push(head);
        yield concatUint8Arrays(buffered, partSizeBytes);
        buffered = [];
        bufferedLen = 0;
        cursor = cursor.subarray(needed);
      }

      if (cursor.byteLength > 0) {
        buffered.push(cursor);
        bufferedLen += cursor.byteLength;
      }
    }

    if (bufferedLen > 0) {
      yield concatUint8Arrays(buffered, bufferedLen);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore lock release errors
    }
  }
}

export type BackblazeStreamUploadResult = {
  ok: true;
  objectKey: string;
  publicUrl: string | null;
  etag: string | null;
  bytesUploaded: number;
  partsUploaded: number;
  multipart: boolean;
};

function isRetryablePartStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pipelines reading fixed-size chunks from `restIterator` concurrently with uploading up to
 * `concurrency` parts simultaneously so neither the download socket nor Backblaze sits idle.
 */
async function runPipelinedPartUploads(params: {
  firstPart: Uint8Array;
  secondPart: Uint8Array;
  restIterator: AsyncGenerator<Uint8Array>;
  concurrency: number;
  uploadPart: (partNumber: number, partBytes: Uint8Array) => Promise<void>;
}): Promise<number> {
  const maxInFlight = Math.max(1, Math.min(12, Math.floor(params.concurrency)));
  const active = new Set<Promise<void>>();
  let firstError: unknown = null;
  let totalParts = 0;

  const schedule = async (partNumber: number, partBytes: Uint8Array) => {
    if (firstError) return;
    while (active.size >= maxInFlight) {
      await Promise.race(active).catch(() => {});
      if (firstError) return;
    }
    totalParts = Math.max(totalParts, partNumber);
    const task = params
      .uploadPart(partNumber, partBytes)
      .catch((err) => {
        if (!firstError) firstError = err;
      })
      .finally(() => {
        active.delete(task);
      });
    active.add(task);
  };

  await schedule(1, params.firstPart);
  await schedule(2, params.secondPart);

  let partNum = 3;
  try {
    for await (const nextPart of params.restIterator) {
      if (firstError) break;
      if (partNum > 10_000) {
        firstError = new Error("Backblaze multipart upload exceeded 10,000 parts limit.");
        break;
      }
      await schedule(partNum, nextPart);
      partNum += 1;
    }
  } catch (err) {
    if (!firstError) firstError = err;
  }

  // Wait for all in-flight uploads to finish cleanly before completing or aborting
  if (active.size > 0) {
    await Promise.allSettled([...active]);
  }

  if (firstError) {
    throw firstError;
  }
  return totalParts;
}

async function uploadS3MultipartFromParts(params: {
  config: BackblazeB2Config;
  cleanKey: string;
  contentType: string;
  cacheControl?: string;
  firstPart: Uint8Array;
  secondPart: Uint8Array;
  restIterator: AsyncGenerator<Uint8Array>;
  expectedTotalBytes?: number | null;
  concurrency: number;
  maxPartRetries: number;
  onProgress?: (bytesUploaded: number, totalBytes: number | null) => void;
  fetchImpl: typeof fetch;
}): Promise<BackblazeStreamUploadResult> {
  const { config, cleanKey, fetchImpl } = params;

  // 1. CreateMultipartUpload
  const createSigned = signBackblazeS3Request({
    config,
    method: "POST",
    objectKey: cleanKey,
    queryParams: { uploads: "" },
    contentType: params.contentType,
    cacheControl: params.cacheControl,
  });
  const createRes = await fetchImpl(createSigned.url, {
    method: "POST",
    headers: createSigned.headers,
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });
  if (!createRes.ok) {
    const errText = (await createRes.text().catch(() => "")).slice(0, 260);
    throw new Error(
      sanitizeServerError(
        `Backblaze S3 CreateMultipartUpload failed (HTTP ${createRes.status}): ${errText || createRes.statusText}`,
      ),
    );
  }
  const createXml = await createRes.text();
  const uploadIdMatch = /<UploadId>([\s\S]*?)<\/UploadId>/i.exec(createXml);
  const uploadId = uploadIdMatch?.[1] ? decodeXmlEntities(uploadIdMatch[1].trim()) : "";
  if (!uploadId) {
    throw new Error("Backblaze S3 CreateMultipartUpload did not return an UploadId.");
  }

  const completedParts: Array<{ partNumber: number; etag: string }> = [];
  let bytesUploaded = 0;

  const uploadSinglePart = async (partNumber: number, partBytes: Uint8Array) => {
    const maxAttempts = Math.max(1, params.maxPartRetries + 1);
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const partSigned = signBackblazeS3Request({
          config,
          method: "PUT",
          objectKey: cleanKey,
          queryParams: {
            partNumber: String(partNumber),
            uploadId,
          },
          unsignedPayload: true,
        });
        const partRes = await fetchImpl(partSigned.url, {
          method: "PUT",
          headers: {
            ...partSigned.headers,
            "Content-Length": String(partBytes.byteLength),
          },
          body: partBytes as unknown as BodyInit,
          signal: AbortSignal.timeout(MULTIPART_PART_TIMEOUT_MS),
        });
        if (!partRes.ok) {
          const errText = (await partRes.text().catch(() => "")).slice(0, 260);
          const err = new Error(
            sanitizeServerError(
              `Backblaze S3 UploadPart #${partNumber} failed (HTTP ${partRes.status}): ${errText || partRes.statusText}`,
            ),
          );
          if (attempt < maxAttempts && isRetryablePartStatus(partRes.status)) {
            lastError = err;
            await sleepMs(150 * attempt);
            continue;
          }
          throw err;
        }
        const rawEtag = partRes.headers.get("etag") ?? `"part-${partNumber}"`;
        completedParts.push({ partNumber, etag: rawEtag });
        bytesUploaded += partBytes.byteLength;
        params.onProgress?.(bytesUploaded, params.expectedTotalBytes ?? null);
        return;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts && !(err instanceof Error && /HTTP 4\d\d/.test(err.message))) {
          await sleepMs(150 * attempt);
          continue;
        }
        throw err;
      }
    }
    throw lastError ?? new Error(`Backblaze S3 UploadPart #${partNumber} failed.`);
  };

  try {
    await runPipelinedPartUploads({
      firstPart: params.firstPart,
      secondPart: params.secondPart,
      restIterator: params.restIterator,
      concurrency: params.concurrency,
      uploadPart: uploadSinglePart,
    });

    // S3 requires CompleteMultipartUpload parts in strictly ascending PartNumber order
    completedParts.sort((a, b) => a.partNumber - b.partNumber);

    // 3. CompleteMultipartUpload
    const completeBody =
      `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>` +
      completedParts
        .map(
          (p) =>
            `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXmlText(p.etag)}</ETag></Part>`,
        )
        .join("") +
      `</CompleteMultipartUpload>`;

    const completeSigned = signBackblazeS3Request({
      config,
      method: "POST",
      objectKey: cleanKey,
      queryParams: { uploadId },
      body: completeBody,
      contentType: "application/xml",
    });
    const completeRes = await fetchImpl(completeSigned.url, {
      method: "POST",
      headers: completeSigned.headers,
      body: completeBody,
      signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
    });
    if (!completeRes.ok) {
      const errText = (await completeRes.text().catch(() => "")).slice(0, 260);
      throw new Error(
        sanitizeServerError(
          `Backblaze S3 CompleteMultipartUpload failed (HTTP ${completeRes.status}): ${errText || completeRes.statusText}`,
        ),
      );
    }
    const completeXml = await completeRes.text();
    const etagMatch = /<ETag>([\s\S]*?)<\/ETag>/i.exec(completeXml);
    const finalEtag = etagMatch?.[1]
      ? decodeXmlEntities(etagMatch[1].trim())
      : completeRes.headers.get("etag");

    return {
      ok: true,
      objectKey: cleanKey,
      publicUrl: buildBackblazePublicObjectUrl(config, cleanKey),
      etag: finalEtag,
      bytesUploaded,
      partsUploaded: completedParts.length,
      multipart: true,
    };
  } catch (err) {
    // Clean up unfinished multipart upload so no orphaned parts remain in B2 billing
    try {
      const abortSigned = signBackblazeS3Request({
        config,
        method: "DELETE",
        objectKey: cleanKey,
        queryParams: { uploadId },
      });
      await fetchImpl(abortSigned.url, {
        method: "DELETE",
        headers: abortSigned.headers,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Best-effort abort
    }
    throw err;
  }
}

async function uploadNativeB2LargeFileFromParts(params: {
  config: BackblazeB2Config;
  cleanKey: string;
  contentType: string;
  cacheControl?: string;
  firstPart: Uint8Array;
  secondPart: Uint8Array;
  restIterator: AsyncGenerator<Uint8Array>;
  expectedTotalBytes?: number | null;
  concurrency: number;
  maxPartRetries: number;
  onProgress?: (bytesUploaded: number, totalBytes: number | null) => void;
  fetchImpl: typeof fetch;
}): Promise<BackblazeStreamUploadResult> {
  const { config, cleanKey, fetchImpl } = params;
  const session = await authorizeNativeB2(config.keyId, config.applicationKey, fetchImpl);
  const bucketId = await resolveNativeBucketId(session, config.bucketName, fetchImpl);

  const startRes = await fetchImpl(`${session.apiUrl}/b2api/v2/b2_start_large_file`, {
    method: "POST",
    headers: {
      Authorization: session.authorizationToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      bucketId,
      fileName: cleanKey,
      contentType: params.contentType.split(";")[0]?.trim() || "b2/x-auto",
      ...(params.cacheControl ? { fileInfo: { "b2-cache-control": params.cacheControl } } : {}),
    }),
    signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
  });
  if (!startRes.ok) {
    throw new Error(`Backblaze B2 b2_start_large_file failed (HTTP ${startRes.status}).`);
  }
  const startJson = (await startRes.json()) as { fileId?: unknown };
  const fileId = typeof startJson.fileId === "string" ? startJson.fileId.trim() : "";
  if (!fileId) {
    throw new Error("Backblaze B2 b2_start_large_file did not return a fileId.");
  }

  // Reusable pool of Native B2 upload-part URLs (Backblaze recommends 1 URL per parallel worker,
  // reused across multiple parts and replaced only on pod error/503).
  type NativePartSlot = { uploadUrl: string; authorizationToken: string };
  const idleSlots: NativePartSlot[] = [];

  const acquirePartSlot = async (): Promise<NativePartSlot> => {
    const reused = idleSlots.pop();
    if (reused) return reused;

    const urlRes = await fetchImpl(`${session.apiUrl}/b2api/v2/b2_get_upload_part_url`, {
      method: "POST",
      headers: {
        Authorization: session.authorizationToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fileId }),
      signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
    });
    if (!urlRes.ok) {
      throw new Error(`Backblaze B2 b2_get_upload_part_url failed (HTTP ${urlRes.status}).`);
    }
    const urlJson = (await urlRes.json()) as { uploadUrl?: unknown; authorizationToken?: unknown };
    const uploadUrl = typeof urlJson.uploadUrl === "string" ? urlJson.uploadUrl.trim() : "";
    const authorizationToken =
      typeof urlJson.authorizationToken === "string" ? urlJson.authorizationToken.trim() : "";
    if (!uploadUrl || !authorizationToken || !normalizeSafeB2Endpoint(uploadUrl)) {
      throw new Error("Backblaze B2 returned an invalid upload part URL.");
    }
    return { uploadUrl, authorizationToken };
  };

  const partSha1ByIndex = new Map<number, string>();
  let bytesUploaded = 0;

  const uploadNativePart = async (partNumber: number, partBytes: Uint8Array) => {
    const sha1 = crypto.createHash("sha1").update(partBytes).digest("hex");
    const maxAttempts = Math.max(1, params.maxPartRetries + 1);
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const slot = await acquirePartSlot();
      try {
        const putRes = await fetchImpl(slot.uploadUrl, {
          method: "POST",
          headers: {
            Authorization: slot.authorizationToken,
            "X-Bz-Part-Number": String(partNumber),
            "X-Bz-Content-Sha1": sha1,
            "Content-Length": String(partBytes.byteLength),
          },
          body: partBytes as unknown as BodyInit,
          signal: AbortSignal.timeout(MULTIPART_PART_TIMEOUT_MS),
        });
        if (!putRes.ok) {
          // Discard this upload URL slot so the retry acquires a fresh B2 storage pod
          const err = new Error(
            `Backblaze B2 b2_upload_part #${partNumber} failed (HTTP ${putRes.status}).`,
          );
          if (attempt < maxAttempts && (putRes.status === 401 || isRetryablePartStatus(putRes.status))) {
            lastError = err;
            await sleepMs(150 * attempt);
            continue;
          }
          throw err;
        }
        // Return healthy slot to pool for reuse by subsequent parts
        idleSlots.push(slot);
        partSha1ByIndex.set(partNumber, sha1);
        bytesUploaded += partBytes.byteLength;
        params.onProgress?.(bytesUploaded, params.expectedTotalBytes ?? null);
        return;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts) {
          await sleepMs(150 * attempt);
          continue;
        }
        throw err;
      }
    }
    throw lastError ?? new Error(`Backblaze B2 b2_upload_part #${partNumber} failed.`);
  };

  try {
    const totalParts = await runPipelinedPartUploads({
      firstPart: params.firstPart,
      secondPart: params.secondPart,
      restIterator: params.restIterator,
      concurrency: params.concurrency,
      uploadPart: uploadNativePart,
    });

    const partSha1Array: string[] = [];
    for (let i = 1; i <= totalParts; i++) {
      const sha1 = partSha1ByIndex.get(i);
      if (!sha1) {
        throw new Error(`Missing SHA-1 checksum for Backblaze part #${i}.`);
      }
      partSha1Array.push(sha1);
    }

    const finishRes = await fetchImpl(`${session.apiUrl}/b2api/v2/b2_finish_large_file`, {
      method: "POST",
      headers: {
        Authorization: session.authorizationToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fileId, partSha1Array }),
      signal: AbortSignal.timeout(B2_REQUEST_TIMEOUT_MS),
    });
    if (!finishRes.ok) {
      throw new Error(`Backblaze B2 b2_finish_large_file failed (HTTP ${finishRes.status}).`);
    }

    return {
      ok: true,
      objectKey: cleanKey,
      publicUrl: buildBackblazePublicObjectUrl(config, cleanKey),
      etag: fileId,
      bytesUploaded,
      partsUploaded: partSha1Array.length,
      multipart: true,
    };
  } catch (err) {
    try {
      await fetchImpl(`${session.apiUrl}/b2api/v2/b2_cancel_large_file`, {
        method: "POST",
        headers: {
          Authorization: session.authorizationToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ fileId }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Best-effort cancel
    }
    throw err;
  }
}

/**
 * Streams a potentially multi-gigabyte video/media ReadableStream into Backblaze B2
 * using pipelined parallel multipart uploads (default 16 MiB parts, 6 concurrent workers):
 * - Single PUT for objects that fit in 1 part
 * - S3 Multipart Upload (Create -> parallel UploadPart -> sorted Complete, with Abort cleanup) on `s3`
 * - Native B2 Large File API (start -> pooled reusable upload-part URLs -> finish) on `native-b2`
 */
export async function uploadBackblazeStream(params: {
  config: BackblazeB2Config;
  objectKey: string;
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  cacheControl?: string;
  expectedTotalBytes?: number | null;
  partSizeBytes?: number;
  partConcurrency?: number;
  maxPartRetries?: number;
  maxBytes?: number;
  onProgress?: (bytesUploaded: number, totalBytes: number | null) => void;
  fetchImpl?: typeof fetch;
}): Promise<BackblazeStreamUploadResult> {
  const cleanKey = sanitizeB2ObjectKey(params.objectKey);
  if (!cleanKey) {
    throw new Error("Invalid Backblaze B2 object key.");
  }

  const activeFetch = params.fetchImpl ?? fetch;
  const partSizeBytes = Math.max(1024, Math.floor(params.partSizeBytes ?? DEFAULT_MULTIPART_CHUNK_BYTES));
  const concurrency = Math.max(1, Math.min(12, Math.floor(params.partConcurrency ?? DEFAULT_MULTIPART_CONCURRENCY)));
  const maxPartRetries = Math.max(0, Math.min(5, Math.floor(params.maxPartRetries ?? DEFAULT_MULTIPART_PART_RETRIES)));
  const maxBytes = Math.max(partSizeBytes, Math.floor(params.maxBytes ?? DEFAULT_MAX_STREAM_UPLOAD_BYTES));

  const iterator = iterateFixedSizeParts(params.stream, partSizeBytes, maxBytes);
  const firstStep = await iterator.next();
  if (firstStep.done || !firstStep.value || firstStep.value.byteLength === 0) {
    throw new Error("Upstream stream returned 0 bytes.");
  }

  const secondStep = await iterator.next();
  if (secondStep.done || !secondStep.value) {
    // Fits completely within 1 part — single PUT fast path
    const putRes = await putBackblazeObject({
      config: params.config,
      objectKey: cleanKey,
      body: firstStep.value,
      contentType: params.contentType,
      cacheControl: params.cacheControl,
      fetchImpl: activeFetch,
    });
    params.onProgress?.(firstStep.value.byteLength, params.expectedTotalBytes ?? firstStep.value.byteLength);
    return {
      ok: true,
      objectKey: putRes.objectKey,
      publicUrl: putRes.publicUrl,
      etag: putRes.etag,
      bytesUploaded: firstStep.value.byteLength,
      partsUploaded: 1,
      multipart: false,
    };
  }

  if (params.config.transport === "native-b2") {
    return uploadNativeB2LargeFileFromParts({
      config: params.config,
      cleanKey,
      contentType: params.contentType,
      cacheControl: params.cacheControl,
      firstPart: firstStep.value,
      secondPart: secondStep.value,
      restIterator: iterator,
      expectedTotalBytes: params.expectedTotalBytes,
      concurrency,
      maxPartRetries,
      onProgress: params.onProgress,
      fetchImpl: activeFetch,
    });
  }

  return uploadS3MultipartFromParts({
    config: params.config,
    cleanKey,
    contentType: params.contentType,
    cacheControl: params.cacheControl,
    firstPart: firstStep.value,
    secondPart: secondStep.value,
    restIterator: iterator,
    expectedTotalBytes: params.expectedTotalBytes,
    concurrency,
    maxPartRetries,
    onProgress: params.onProgress,
    fetchImpl: activeFetch,
  });
}

