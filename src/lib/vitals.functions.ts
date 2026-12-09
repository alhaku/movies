// Admin-only server functions for reading and resetting real-user Core Web Vitals telemetry.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const DashboardFilterSchema = z
  .object({
    windowHours: z.number().int().min(0).max(720).optional(),
    deviceType: z.enum(["all", "mobile", "tablet", "desktop"]).optional(),
    routeQuery: z.string().max(120).optional(),
  })
  .optional();

export const getWebVitalsDashboardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof DashboardFilterSchema>) =>
    DashboardFilterSchema.parse(data),
  )
  .handler(async ({ context, data }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { getWebVitalsDashboardSummary } = await import("./vitals.server");
    return getWebVitalsDashboardSummary(data ?? {});
  });

export const clearWebVitalsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { clearWebVitalsSamples } = await import("./vitals.server");
    const result = await clearWebVitalsSamples();
    await logAdminAction({
      actor,
      action: "vitals.clear",
      targetType: "telemetry",
      targetId: "web-vitals",
    });
    return result;
  });

export const clearStreamLinkCacheFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { clearStreamLinkCache } = await import("./stream-link-cache.server");
    const result = await clearStreamLinkCache({ resetMetrics: false });
    await logAdminAction({
      actor,
      action: "stream_link_cache.clear",
      targetType: "cache",
      targetId: "munowatch-stream-links",
      metadata: { clearedEntries: result.clearedEntries },
    });
    return result;
  });
