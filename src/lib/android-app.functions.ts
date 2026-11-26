import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  DEFAULT_ANDROID_APP_NAME,
  MAX_APK_FILE_SIZE_BYTES,
  type AndroidAppRelease,
  type PublicAndroidAppRelease,
} from "./android-app-helpers";
import {
  createApkUploadTargetServer,
  deleteAndroidReleaseServer,
  getLatestPublishedAndroidRelease,
  listAdminAndroidAppData,
  markLatestAndroidReleaseServer,
  saveAndroidAppReleaseServer,
  togglePublishAndroidReleaseServer,
  toPublicAndroidRelease,
  type AdminAndroidAppData,
  type ApkUploadTarget,
} from "./android-app.server";

type AdminCheckContext = {
  userId: string;
  claims?: { email?: unknown; aal?: unknown; amr?: unknown };
};

async function assertAdmin(ctx: AdminCheckContext) {
  const { requireAdminAccess } = await import("./admin-auth.server");
  return requireAdminAccess(ctx);
}

/** Public: fetch the latest published Android APK metadata for `/app`. Never returns unpublished drafts. */
export const getPublicAndroidAppRelease = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ release: PublicAndroidAppRelease | null }> => {
    const latest = await getLatestPublishedAndroidRelease();
    if (!latest) return { release: null };
    return { release: toPublicAndroidRelease(latest, "/api/app/download") };
  },
);

/** Admin: list all Android APK releases, storage backend info, and real download analytics. */
export const getAdminAndroidAppData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminAndroidAppData> => {
    await assertAdmin(context);
    return listAdminAndroidAppData();
  });

/** Admin: request a short-lived presigned upload URL for an `.apk` file (R2 or Supabase Storage). */
export const createApkUploadTarget = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        fileName: z.string().min(5).max(160),
        fileSize: z.number().int().positive().max(MAX_APK_FILE_SIZE_BYTES),
        versionName: z.string().min(1).max(32),
        versionCode: z.number().int().min(1).max(2_100_000_000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ApkUploadTarget> => {
    await assertAdmin(context);
    return createApkUploadTargetServer(data);
  });

/** Admin: create a new Android APK release or update/replace an existing release. */
export const saveAndroidAppRelease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        appName: z.string().min(1).max(80).default(DEFAULT_ANDROID_APP_NAME),
        versionName: z.string().min(1).max(32),
        versionCode: z.number().int().min(1).max(2_100_000_000),
        releaseDate: z.string().min(8).max(32).optional(),
        releaseNotes: z.string().max(4000).default(""),
        installationInstructions: z.string().max(3000).optional(),
        apkStoragePath: z.string().max(500).optional(),
        apkStorageProvider: z.enum(["r2", "supabase", "external"]).optional(),
        apkFileUrl: z.string().max(2000).optional(),
        apkFileName: z.string().max(160).optional(),
        apkFileSize: z.number().int().positive().max(MAX_APK_FILE_SIZE_BYTES).optional(),
        isPublished: z.boolean().default(false),
        isLatest: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<AndroidAppRelease> => {
    const actor = await assertAdmin(context);
    const saved = await saveAndroidAppReleaseServer(data);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: data.id ? "admin.android_release.update" : "admin.android_release.create",
      targetType: "android_app_release",
      targetId: saved.id,
      metadata: { versionName: saved.version_name, versionCode: saved.version_code, isPublished: saved.is_published },
    });
    return saved;
  });

/** Admin: publish or unpublish an APK release. */
export const togglePublishAndroidAppRelease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        isPublished: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<AndroidAppRelease> => {
    const actor = await assertAdmin(context);
    const updated = await togglePublishAndroidReleaseServer(data.id, data.isPublished);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: data.isPublished ? "admin.android_release.publish" : "admin.android_release.unpublish",
      targetType: "android_app_release",
      targetId: data.id,
    });
    return updated;
  });

/** Admin: mark a published APK release as the latest release shown on `/app` and update checks. */
export const markLatestAndroidAppRelease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<AndroidAppRelease> => {
    const actor = await assertAdmin(context);
    const updated = await markLatestAndroidReleaseServer(data.id);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.android_release.mark_latest",
      targetType: "android_app_release",
      targetId: data.id,
    });
    return updated;
  });

/** Admin: delete an outdated APK release record and remove its stored APK file. */
export const deleteAndroidAppRelease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ deletedId: string }> => {
    const actor = await assertAdmin(context);
    const res = await deleteAndroidReleaseServer(data.id);
    const { logAdminAction } = await import("./admin-auth.server");
    await logAdminAction({
      actor,
      action: "admin.android_release.delete",
      targetType: "android_app_release",
      targetId: data.id,
    });
    return res;
  });
