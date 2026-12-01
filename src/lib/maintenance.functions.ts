import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(ctx: {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
}) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/**
 * Public, cache-busted maintenance status lookup.
 * Returns ONLY public maintenance fields (never exposes admin IDs, emails, or internal settings).
 */
export const getPublicMaintenanceStatusFn = createServerFn({ method: "GET" }).handler(async () => {
  const { getMaintenanceSettings, toPublicMaintenanceStatus } = await import("./maintenance.server");
  const settings = await getMaintenanceSettings();
  return toPublicMaintenanceStatus(settings);
});

/** Admin-only: read full maintenance settings including last updated metadata. */
export const getAdminMaintenanceSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { getMaintenanceSettings } = await import("./maintenance.server");
    return getMaintenanceSettings({ forceRefresh: true });
  });

const UpdateMaintenanceSchema = z.object({
  maintenance_enabled: z.boolean(),
  maintenance_title: z.string().trim().min(1, "Maintenance heading is required").max(120),
  maintenance_message: z.string().trim().min(1, "Maintenance description is required").max(600),
  maintenance_announcement: z.string().trim().max(400).optional().default(""),
  maintenance_end_time: z.string().trim().max(64).nullable().optional(),
});

/** Admin-only: persist maintenance mode toggle, copy, announcement, and optional return time. */
export const updateAdminMaintenanceSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpdateMaintenanceSchema.parse(d))
  .handler(async ({ data, context }) => {
    const actor = await assertAdmin(context);
    const { logAdminAction } = await import("./admin-auth.server");
    const { updateMaintenanceSettings } = await import("./maintenance.server");

    const updated = await updateMaintenanceSettings(
      {
        maintenance_enabled: data.maintenance_enabled,
        maintenance_title: data.maintenance_title,
        maintenance_message: data.maintenance_message,
        maintenance_announcement: data.maintenance_announcement ?? "",
        maintenance_end_time: data.maintenance_end_time ?? null,
      },
      { userId: actor.userId, email: actor.email },
    );

    await logAdminAction({
      actor,
      action: data.maintenance_enabled ? "maintenance.enabled" : "maintenance.updated",
      targetType: "app_settings",
      targetId: "global",
      metadata: {
        maintenance_enabled: updated.maintenance_enabled,
        maintenance_title: updated.maintenance_title,
        has_announcement: Boolean(updated.maintenance_announcement),
        maintenance_end_time: updated.maintenance_end_time,
      },
    });

    return updated;
  });
