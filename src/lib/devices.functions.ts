import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  adminManageDeviceServer,
  getAdminDevicesDataServer,
  listUserDevicesServer,
  registerOrVerifyDeviceServer,
  removeOrRevokeUserDeviceServer,
  revokeCurrentDeviceOnLogout,
  updateDeviceLimitSettingServer,
  verifyActiveDeviceSessionServer,
  type AdminDevicesDashboardData,
  type RegisterDeviceResult,
  type UserDevicesListResult,
} from "./devices.server";

type AdminCheckContext = {
  supabase: {
    rpc: (
      fn: "has_role",
      args: { _user_id: string; _role: "admin" },
    ) => PromiseLike<{ data: boolean | null }>;
  };
  userId: string;
};

async function assertAdmin(ctx: AdminCheckContext): Promise<void> {
  const { data } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "admin",
  });
  if (!data) throw new Error("Forbidden");
}

function extractClientIp(request?: Request): string | null {
  if (!request) return null;
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    null
  );
}

/** Authenticated: register or verify the current browser/app device against the max-device limit. */
export const registerOrVerifyDeviceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        deviceId: z.string().min(6).max(160),
        deviceName: z.string().max(100).optional(),
        deviceType: z.string().max(40).optional(),
        platform: z.enum(["web", "android"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<RegisterDeviceResult> => {
    const req = getRequest();
    return registerOrVerifyDeviceServer({
      userId: context.userId,
      deviceId: data.deviceId,
      deviceName: data.deviceName ?? null,
      deviceType: data.deviceType ?? null,
      platform: data.platform ?? "web",
      userAgent: req?.headers.get("user-agent") ?? null,
      ipAddress: extractClientIp(req),
    });
  });

/** Authenticated: verify whether the current device session is still active (not revoked or blocked). */
export const verifyDeviceSessionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ deviceId: z.string().min(6).max(160) }).parse(d))
  .handler(async ({ data, context }) =>
    verifyActiveDeviceSessionServer({
      userId: context.userId,
      deviceId: data.deviceId,
    }),
  );

/** Authenticated: list all active devices registered to the signed-in user. */
export const listMyDevicesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ currentDeviceId: z.string().max(160).optional() }).optional().parse(d),
  )
  .handler(async ({ data, context }): Promise<UserDevicesListResult> =>
    listUserDevicesServer(context.userId, data?.currentDeviceId ?? null),
  );

/** Authenticated: remove a device or remotely log out a device owned by the current user. */
export const removeMyDeviceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        deviceRecordId: z.string().uuid(),
        action: z.enum(["remove", "revoke"]).default("remove"),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<UserDevicesListResult> =>
    removeOrRevokeUserDeviceServer({
      userId: context.userId,
      deviceRecordId: data.deviceRecordId,
      action: data.action,
      actorUserId: context.userId,
    }),
  );

/** Authenticated: revoke the current device slot cleanly on explicit logout. */
export const revokeCurrentDeviceOnLogoutFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ deviceId: z.string().min(6).max(160) }).parse(d))
  .handler(async ({ data, context }) => {
    await revokeCurrentDeviceOnLogout(context.userId, data.deviceId);
    return { ok: true };
  });

/** Admin: view all users' devices, registration history, and max-device limit setting. */
export const getAdminDevicesDataFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminDevicesDashboardData> => {
    await assertAdmin(context);
    return getAdminDevicesDataServer();
  });

/** Admin: remove, revoke, temporarily block, or unblock a user's device. */
export const adminManageDeviceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        deviceRecordId: z.string().uuid(),
        action: z.enum(["remove", "revoke", "block", "unblock"]),
        blockHours: z.number().int().min(1).max(8760).optional(),
        reason: z.string().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    return adminManageDeviceServer({
      adminUserId: context.userId,
      deviceRecordId: data.deviceRecordId,
      action: data.action,
      blockHours: data.blockHours,
      reason: data.reason,
    });
  });

/** Super Admin: configure the maximum number of devices allowed per account (default 3). */
export const updateMaxDevicesSettingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ maxDevicesPerUser: z.number().int().min(1).max(20) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    return updateDeviceLimitSettingServer(context.userId, data.maxDevicesPerUser);
  });
