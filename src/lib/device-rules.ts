// Pure device management rules, device type parsing, limit formatting, and block evaluation.
// Safe to import in both server modules and client components.

export type DeviceType = "Android" | "iPhone" | "Windows" | "Mac" | "Linux" | "Browser";
export type DevicePlatform = "android" | "web";
export type DeviceStatus = "active" | "revoked" | "blocked";

export type UserDeviceRow = {
  id: string;
  user_id: string;
  device_id_hash: string;
  device_name: string;
  device_type: DeviceType;
  platform: DevicePlatform;
  user_agent: string;
  ip_hint: string;
  status: DeviceStatus;
  blocked_until: string | null;
  block_reason: string | null;
  registered_at: string;
  last_active_at: string;
  revoked_at: string | null;
};

export type DeviceSettings = {
  id: string;
  max_devices_per_user: number;
  updated_at: string;
};

export type DeviceEventDetailValue = string | number | boolean | null | Array<string | number | boolean | null>;

export type DeviceEventRow = {
  id: string;
  user_id: string;
  device_record_id: string | null;
  device_name: string;
  device_type: string;
  event_type:
    | "registered"
    | "login"
    | "limit_blocked"
    | "removed"
    | "revoked"
    | "blocked"
    | "unblocked"
    | "limit_updated";
  actor_user_id: string | null;
  details: Record<string, DeviceEventDetailValue>;
  created_at: string;
};

export const DEFAULT_MAX_DEVICES = 3;

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  id: "default",
  max_devices_per_user: DEFAULT_MAX_DEVICES,
  updated_at: new Date(0).toISOString(),
};

export function clampMaxDevices(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_MAX_DEVICES;
  return Math.max(1, Math.min(20, n));
}

export function buildDeviceLimitErrorMessage(maxDevices = DEFAULT_MAX_DEVICES): string {
  const limit = clampMaxDevices(maxDevices);
  return `You have reached your ${limit}-device limit. Remove an existing device to continue.`;
}

export function buildConnectedDevicesSummary(activeCount: number, maxDevices = DEFAULT_MAX_DEVICES): string {
  const limit = clampMaxDevices(maxDevices);
  const used = Math.max(0, Math.floor(activeCount));
  return `Your account is currently connected to ${used} of ${limit} devices.`;
}

export function isDeviceCurrentlyBlocked(
  device: Pick<UserDeviceRow, "status" | "blocked_until">,
  now = new Date(),
): boolean {
  if (device.status !== "blocked") return false;
  if (!device.blocked_until) return true;
  const untilMs = new Date(device.blocked_until).getTime();
  if (!Number.isFinite(untilMs)) return true;
  return untilMs > now.getTime();
}

export function normalizeDeviceType(raw?: string | null, userAgent?: string | null): DeviceType {
  const candidate = (raw ?? "").trim().toLowerCase();
  if (candidate === "android") return "Android";
  if (candidate === "iphone" || candidate === "ios" || candidate === "ipad") return "iPhone";
  if (candidate === "windows" || candidate === "win") return "Windows";
  if (candidate === "mac" || candidate === "macos" || candidate === "macintosh") return "Mac";
  if (candidate === "linux") return "Linux";
  if (candidate === "browser" || candidate === "web") return "Browser";

  const ua = (userAgent ?? "").toLowerCase();
  if (ua.includes("android")) return "Android";
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod")) return "iPhone";
  if (ua.includes("windows")) return "Windows";
  if (ua.includes("macintosh") || ua.includes("mac os x")) return "Mac";
  if (ua.includes("linux")) return "Linux";
  return "Browser";
}

export function buildFriendlyDeviceName(
  rawName?: string | null,
  deviceType?: DeviceType,
  userAgent?: string | null,
): string {
  const cleaned = (rawName ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (cleaned.length >= 2) return cleaned;

  const ua = (userAgent ?? "").toLowerCase();
  const browser = ua.includes("edg/")
    ? "Edge"
    : ua.includes("opr/") || ua.includes("opera")
      ? "Opera"
      : ua.includes("firefox/")
        ? "Firefox"
        : ua.includes("chrome/") || ua.includes("crios/")
          ? "Chrome"
          : ua.includes("safari/")
            ? "Safari"
            : "Browser";
  const resolvedType = deviceType ?? normalizeDeviceType(null, userAgent);
  if (resolvedType === "Browser") return browser;
  return `${browser} on ${resolvedType}`;
}

export function sanitizeRawDeviceId(raw?: string | null): string {
  const cleaned = (raw ?? "").trim().replace(/[^a-zA-Z0-9._:-]/g, "");
  return cleaned.slice(0, 160);
}
