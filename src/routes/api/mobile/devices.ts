import { createFileRoute } from "@tanstack/react-router";
import {
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";
import {
  listUserDevicesServer,
  registerOrVerifyDeviceServer,
  removeOrRevokeUserDeviceServer,
  verifyActiveDeviceSessionServer,
  verifyDeviceSwapToken,
} from "@/lib/devices.server";

type MobileDevicesBody = {
  action?: "register" | "verify" | "remove" | "revoke" | "swap-device";
  deviceId?: string;
  deviceName?: string;
  deviceType?: string;
  deviceRecordId?: string;
  deviceSwapToken?: string;
};

function getClientIp(request: Request): string | null {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    null
  );
}

export const Route = createFileRoute("/api/mobile/devices")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),

      /** GET /api/mobile/devices -> List active registered devices and slot count for the user. */
      GET: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }
        const currentDeviceId = request.headers.get("x-device-id") || new URL(request.url).searchParams.get("deviceId");
        const list = await listUserDevicesServer(authUser.userId, currentDeviceId);
        return mobileJson(list, 200, request);
      },

      /** POST /api/mobile/devices -> Register/verify device, remove/revoke device, or swap a slot during login. */
      POST: async ({ request }) => {
        let body: MobileDevicesBody = {};
        try {
          body = (await request.json()) as MobileDevicesBody;
        } catch {
          return mobileJson({ error: "Invalid JSON body" }, 400, request);
        }

        // Scoped device swap flow when user is blocked at 3-device limit during login
        if (body.action === "swap-device") {
          const verified = verifyDeviceSwapToken(body.deviceSwapToken);
          if (!verified) {
            return mobileJson(
              { error: "Device swap session expired. Please sign in again." },
              401,
              request,
            );
          }
          if (!body.deviceRecordId) {
            return mobileJson({ error: "deviceRecordId is required" }, 400, request);
          }
          try {
            const updated = await removeOrRevokeUserDeviceServer({
              userId: verified.userId,
              deviceRecordId: body.deviceRecordId,
              action: "remove",
              actorUserId: verified.userId,
            });
            return mobileJson({ ok: true, ...updated }, 200, request);
          } catch (err) {
            return mobileJson(
              { error: err instanceof Error ? err.message : "Could not remove device" },
              400,
              request,
            );
          }
        }

        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }

        const headerDeviceId = request.headers.get("x-device-id") || body.deviceId || "";

        if (body.action === "register") {
          if (!headerDeviceId) {
            return mobileJson({ error: "deviceId is required" }, 400, request);
          }
          const result = await registerOrVerifyDeviceServer({
            userId: authUser.userId,
            deviceId: headerDeviceId,
            deviceName: body.deviceName ?? null,
            deviceType: body.deviceType ?? "Android",
            platform: "android",
            userAgent: request.headers.get("user-agent") ?? null,
            ipAddress: getClientIp(request),
          });
          if (!result.allowed) {
            return mobileJson({ error: result.message, ...result }, 403, request);
          }
          return mobileJson({ ok: true, ...result }, 200, request);
        }

        if (body.action === "verify") {
          const check = await verifyActiveDeviceSessionServer({
            userId: authUser.userId,
            deviceId: headerDeviceId,
          });
          if (!check.valid) {
            return mobileJson(
              {
                valid: false,
                code: check.reason === "blocked" ? "DEVICE_BLOCKED" : "DEVICE_REVOKED",
                error: check.message ?? "Device session is no longer active.",
              },
              403,
              request,
            );
          }
          return mobileJson({ valid: true, reason: check.reason }, 200, request);
        }

        if (body.action === "remove" || body.action === "revoke") {
          if (!body.deviceRecordId) {
            return mobileJson({ error: "deviceRecordId is required" }, 400, request);
          }
          try {
            const updated = await removeOrRevokeUserDeviceServer({
              userId: authUser.userId,
              deviceRecordId: body.deviceRecordId,
              action: body.action,
              actorUserId: authUser.userId,
            });
            return mobileJson({ ok: true, ...updated }, 200, request);
          } catch (err) {
            return mobileJson(
              { error: err instanceof Error ? err.message : "Could not update device" },
              400,
              request,
            );
          }
        }

        return mobileJson({ error: "Unsupported device action" }, 400, request);
      },
    },
  },
});
