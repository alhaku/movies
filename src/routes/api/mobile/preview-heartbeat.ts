import { createFileRoute } from "@tanstack/react-router";
import { recordPreviewBeat, type PreviewBeatAction } from "@/lib/access.server";
import {
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
  verifyMobileDeviceHeader,
} from "@/lib/mobile-auth.server";
import { PreviewBeatBodySchema, parseStrictJsonBody } from "@/lib/validation.server";

export const Route = createFileRoute("/api/mobile/preview-heartbeat")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),
      POST: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }
        const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
        if (deviceDenied) return deviceDenied;

        const parsed = await parseStrictJsonBody(request, PreviewBeatBodySchema, {
          allowEmpty: true,
          maxBytes: 4096,
        });
        if (!parsed.ok) return parsed.response;
        const action: PreviewBeatAction = parsed.data.action ?? "tick";

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const result = await recordPreviewBeat(supabaseAdmin, authUser.userId, action);
        return mobileJson(result, 200, request);
      },
    },
  },
});
