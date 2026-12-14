import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type {
  AdminGlobalAdBlockerConfig,
  PublicGlobalAdBlockerConfig,
} from "./ad-blocker-config.server";

const updateSchema = z.object({
  enabled: z.boolean(),
  protectionLevel: z.enum(["strict", "standard"]),
  categories: z.object({
    ads: z.boolean(),
    popups: z.boolean(),
    trackers: z.boolean(),
    clickShield: z.boolean(),
    cosmetic: z.boolean(),
  }),
  customBlockedDomains: z.array(z.string().max(255)).max(100),
  customAllowedDomains: z.array(z.string().max(255)).max(100),
});

/** Public read-only server function returning the admin-configured global AdBlocker policy. */
export const getPublicAdBlockerConfigFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicGlobalAdBlockerConfig> => {
    const { getGlobalAdBlockerConfig, toPublicGlobalAdBlockerConfig } = await import(
      "./ad-blocker-config.server"
    );
    const cfg = await getGlobalAdBlockerConfig();
    return toPublicGlobalAdBlockerConfig(cfg);
  },
);

/** Admin-only: read global AdBlocker settings and metadata. */
export const getAdminAdBlockerConfigFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminGlobalAdBlockerConfig> => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { getGlobalAdBlockerConfig } = await import("./ad-blocker-config.server");
    return getGlobalAdBlockerConfig({ forceRefresh: true });
  });

/** Admin-only: update global AdBlocker settings enforced for ALL users. */
export const updateAdminAdBlockerConfigFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => updateSchema.parse(d))
  .handler(async ({ data, context }): Promise<AdminGlobalAdBlockerConfig> => {
    const { logAdminAction, requireAdminAccess } = await import("./admin-auth.server");
    const admin = await requireAdminAccess(context);
    const { updateGlobalAdBlockerConfig } = await import("./ad-blocker-config.server");

    const updated = await updateGlobalAdBlockerConfig(data, {
      userId: admin.userId,
      email: admin.email,
    });

    await logAdminAction({
      actor: admin,
      action: "ad_blocker.config.update",
      targetType: "ad_blocker_settings",
      targetId: "global",
      metadata: {
        enabled: updated.enabled,
        protectionLevel: updated.protectionLevel,
        categories: updated.categories,
        customBlockedCount: updated.customBlockedDomains.length,
        customAllowedCount: updated.customAllowedDomains.length,
      },
    });

    return updated;
  });
