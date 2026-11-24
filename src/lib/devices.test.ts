import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  buildConnectedDevicesSummary,
  buildDeviceLimitErrorMessage,
  buildFriendlyDeviceName,
  DEFAULT_MAX_DEVICES,
  normalizeDeviceType,
  sanitizeRawDeviceId,
} from "./device-rules";
import {
  adminManageDeviceServer,
  createDeviceSwapToken,
  getAdminDevicesDataServer,
  listUserDevicesServer,
  registerOrVerifyDeviceServer,
  removeOrRevokeUserDeviceServer,
  updateDeviceLimitSettingServer,
  verifyActiveDeviceSessionServer,
  verifyDeviceSwapToken,
} from "./devices.server";

describe("Device management rules & formatting", () => {
  it("formats exact 3-device limit error message and connected devices summary", () => {
    expect(DEFAULT_MAX_DEVICES).toBe(3);
    expect(buildDeviceLimitErrorMessage(3)).toBe(
      "You have reached your 3-device limit. Remove an existing device to continue.",
    );
    expect(buildConnectedDevicesSummary(2, 3)).toBe(
      "Your account is currently connected to 2 of 3 devices.",
    );
  });

  it("detects device types cleanly and sanitizes device identifiers", () => {
    expect(normalizeDeviceType(null, "MovieRoomAndroid/2.0 (Linux; Android)")).toBe("Android");
    expect(normalizeDeviceType(null, "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe("iPhone");
    expect(normalizeDeviceType(null, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0")).toBe("Windows");
    expect(normalizeDeviceType(null, "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1")).toBe("Mac");
    expect(buildFriendlyDeviceName(null, "Windows", "Chrome/128.0")).toContain("Chrome");
    expect(sanitizeRawDeviceId("web_abc-123_XYZ")).toBe("web_abc-123_XYZ");
    expect(sanitizeRawDeviceId("  bad!@# id  ")).toBe("badid");
    expect(sanitizeRawDeviceId("   ")).toBe("");
  });

  it("creates and verifies HMAC-signed device swap tokens and rejects tampering", () => {
    const uid = crypto.randomUUID();
    const token = createDeviceSwapToken(uid);
    expect(verifyDeviceSwapToken(token)).toEqual({ userId: uid });
    expect(verifyDeviceSwapToken(`${token}tampered`)).toBeNull();
    expect(verifyDeviceSwapToken("")).toBeNull();
  });
});

describe("Maximum 3 Devices Per User end-to-end enforcement (Web + Android)", () => {
  const adminUserId = crypto.randomUUID();
  const memberUserId = crypto.randomUUID();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabaseAdmin as any;

  beforeAll(async () => {
    const nowIso = new Date().toISOString();
    await db.from("profiles").insert([
      {
        id: adminUserId,
        email: "superadmin-dev@moviestream.ug",
        full_name: "Device Admin",
        created_at: nowIso,
      },
      {
        id: memberUserId,
        email: "viewer@moviestream.ug",
        full_name: "John Mukasa",
        created_at: nowIso,
      },
    ]);
  });

  it("allows up to 3 devices across Web & Android, reuses same device on repeat login, blocks 4th with exact message, and allows login after removal", async () => {
    const dev1Web = `web_chrome_${crypto.randomUUID()}`;
    const dev2Android = `and_samsung_${crypto.randomUUID()}`;
    const dev3Iphone = `web_safari_${crypto.randomUUID()}`;
    const dev4Tablet = `and_tablet_${crypto.randomUUID()}`;

    // Device 1 (Website Chrome)
    const r1 = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev1Web,
      deviceName: "Chrome on Windows",
      deviceType: "Windows",
      platform: "web",
    });
    expect(r1.allowed).toBe(true);
    if (r1.allowed) {
      expect(r1.activeCount).toBe(1);
      expect(r1.remainingSlots).toBe(2);
    }

    // Repeated login on Device 1 MUST NOT duplicate the record
    const r1Repeat = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev1Web,
      deviceName: "Chrome on Windows",
      deviceType: "Windows",
      platform: "web",
    });
    expect(r1Repeat.allowed).toBe(true);
    if (r1Repeat.allowed) {
      expect(r1Repeat.activeCount).toBe(1);
    }

    // Device 2 (Android App)
    const r2 = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev2Android,
      deviceName: "Samsung Galaxy S23",
      deviceType: "Android",
      platform: "android",
    });
    expect(r2.allowed).toBe(true);
    if (r2.allowed) {
      expect(r2.activeCount).toBe(2);
      expect(r2.summary).toBe("Your account is currently connected to 2 of 3 devices.");
    }

    // Device 3 (iPhone Browser)
    const r3 = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev3Iphone,
      deviceName: "Safari on iPhone",
      deviceType: "iPhone",
      platform: "web",
    });
    expect(r3.allowed).toBe(true);
    if (r3.allowed) {
      expect(r3.activeCount).toBe(3);
      expect(r3.remainingSlots).toBe(0);
    }

    // Device 4 (4th device) MUST BE BLOCKED with exact message and list of 3 existing devices
    const r4Blocked = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev4Tablet,
      deviceName: "Lenovo Tab P11",
      deviceType: "Android",
      platform: "android",
    });
    expect(r4Blocked.allowed).toBe(false);
    if (!r4Blocked.allowed) {
      expect(r4Blocked.code).toBe("DEVICE_LIMIT_REACHED");
      expect(r4Blocked.message).toBe(
        "You have reached your 3-device limit. Remove an existing device to continue.",
      );
      expect(r4Blocked.devices.length).toBe(3);
      expect(r4Blocked.maxDevices).toBe(3);
    }

    // User removes Device 3 -> frees 1 slot immediately
    const listBefore = await listUserDevicesServer(memberUserId, dev1Web);
    expect(listBefore.devices.find((d) => d.deviceName === "Chrome on Windows")?.isCurrentDevice).toBe(true);
    const iphoneRec = listBefore.devices.find((d) => d.deviceName === "Safari on iPhone")!;

    const afterRemove = await removeOrRevokeUserDeviceServer({
      userId: memberUserId,
      deviceRecordId: iphoneRec.id,
      action: "remove",
      actorUserId: memberUserId,
    });
    expect(afterRemove.activeCount).toBe(2);
    expect(afterRemove.remainingSlots).toBe(1);

    // Removed Device 3 session is now rejected on verify
    const verifyRemoved = await verifyActiveDeviceSessionServer({
      userId: memberUserId,
      deviceId: dev3Iphone,
    });
    expect(verifyRemoved.valid).toBe(false);

    // Device 4 can now log in successfully!
    const r4Allowed = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev4Tablet,
      deviceName: "Lenovo Tab P11",
      deviceType: "Android",
      platform: "android",
    });
    expect(r4Allowed.allowed).toBe(true);
    if (r4Allowed.allowed) {
      expect(r4Allowed.activeCount).toBe(3);
    }

    // Admin revokes Device 2 remotely & temporarily blocks Device 4
    const listNow = await listUserDevicesServer(memberUserId);
    const androidRec = listNow.devices.find((d) => d.deviceName === "Samsung Galaxy S23")!;
    const tabletRec = listNow.devices.find((d) => d.deviceName === "Lenovo Tab P11")!;

    await adminManageDeviceServer({
      adminUserId,
      deviceRecordId: androidRec.id,
      action: "revoke",
      reason: "Suspicious login location",
    });
    const verifyRevoked = await verifyActiveDeviceSessionServer({
      userId: memberUserId,
      deviceId: dev2Android,
    });
    expect(verifyRevoked.valid).toBe(false);
    expect(verifyRevoked.reason).toBe("revoked");

    await adminManageDeviceServer({
      adminUserId,
      deviceRecordId: tabletRec.id,
      action: "block",
      blockHours: 24,
      reason: "Abuse review",
    });
    const blockedReLogin = await registerOrVerifyDeviceServer({
      userId: memberUserId,
      deviceId: dev4Tablet,
      deviceName: "Lenovo Tab P11",
      deviceType: "Android",
      platform: "android",
    });
    expect(blockedReLogin.allowed).toBe(false);
    if (!blockedReLogin.allowed) {
      expect(blockedReLogin.code).toBe("DEVICE_BLOCKED");
    }

    // Unblock Device 4 -> allowed again
    await adminManageDeviceServer({
      adminUserId,
      deviceRecordId: tabletRec.id,
      action: "unblock",
    });

    // Super Admin changes limit to 5 -> 4th & 5th devices immediately allowed
    const newSettings = await updateDeviceLimitSettingServer(adminUserId, 5);
    expect(newSettings.max_devices_per_user).toBe(5);

    const adminDashboard = await getAdminDevicesDataServer();
    expect(adminDashboard.settings.max_devices_per_user).toBe(5);
    expect(adminDashboard.events.length).toBeGreaterThanOrEqual(4);

    // Restore default 3-device limit
    await updateDeviceLimitSettingServer(adminUserId, 3);
  });
});
