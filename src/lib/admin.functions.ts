// Server-side RBAC, MFA-enforced, and audit-logged server functions for all Admin Console views & mutations.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { TablesUpdate } from "@/integrations/supabase/types";

export const verifyAdminSessionFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { inspectAdminSession } = await import("./admin-auth.server");
    return inspectAdminSession(context);
  });

export const getAdminOverviewFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const now = new Date().toISOString();
    const [usersRes, subsRes, paysRes, topMoviesRes, auditRes] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, created_at", { count: "exact" }),
      supabaseAdmin.from("subscriptions").select("user_id, expires_at"),
      supabaseAdmin.from("payments").select("amount_ugx, status, created_at"),
      supabaseAdmin
        .from("movies")
        .select("id, title, view_count")
        .order("view_count", { ascending: false })
        .limit(8),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any)
        .from("admin_audit_logs")
        .select("id, actor_email, action, target_type, target_id, aal, created_at")
        .order("created_at", { ascending: false })
        .limit(12),
    ]);

    const latestByUser = new Map<string, string>();
    for (const s of subsRes.data ?? []) {
      if (!latestByUser.has(s.user_id) || latestByUser.get(s.user_id)! < s.expires_at) {
        latestByUser.set(s.user_id, s.expires_at);
      }
    }
    const active = [...latestByUser.values()].filter((e) => e > now).length;
    const expired = latestByUser.size - active;
    const ok = (paysRes.data ?? []).filter(
      (p) => p.status === "successful" || p.status === "completed",
    );
    const revenue = ok.reduce((sum, row) => sum + Number(row.amount_ugx ?? 0), 0);
    const days = Array.from({ length: 14 }).map((_, i) => {
      const d = new Date(Date.now() - (13 - i) * 864e5).toISOString().slice(0, 10);
      return {
        day: d.slice(5),
        revenue: ok
          .filter((p) => p.created_at?.slice(0, 10) === d)
          .reduce((a, p) => a + Number(p.amount_ugx ?? 0), 0),
        signups: (usersRes.data ?? []).filter((u) => u.created_at?.slice(0, 10) === d).length,
      };
    });

    return {
      users: usersRes.count ?? 0,
      active,
      expired,
      revenue,
      days,
      top: topMoviesRes.data ?? [],
      recentAuditLogs: (auditRes?.data ?? []) as Array<{
        id: string;
        actor_email: string;
        action: string;
        target_type: string;
        target_id: string;
        aal: string;
        created_at: string;
      }>,
    };
  });

export const getAdminUsersFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [profilesRes, rolesRes, subsRes] = await Promise.all([
      supabaseAdmin.from("profiles").select("*").order("created_at", { ascending: false }),
      supabaseAdmin.from("user_roles").select("user_id, role"),
      supabaseAdmin
        .from("subscriptions")
        .select("user_id, expires_at, subscription_plans(name)")
        .order("expires_at", { ascending: false }),
    ]);

    return {
      profiles: profilesRes.data ?? [],
      roles: rolesRes.data ?? [],
      subs: subsRes.data ?? [],
    };
  });

const SetUserRoleInput = z.object({
  targetUserId: z.string().uuid("Valid target user ID is required"),
  makeAdmin: z.boolean(),
});

export const setUserAdminRoleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof SetUserRoleInput>) => SetUserRoleInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    if (!data.makeAdmin && data.targetUserId === actor.userId) {
      throw new Error("You cannot remove your own admin privileges.");
    }

    if (data.makeAdmin) {
      const { error } = await supabaseAdmin
        .from("user_roles")
        .upsert(
          { user_id: data.targetUserId, role: "admin" },
          { onConflict: "user_id,role" },
        );
      if (error) throw new Error(error.message);
    } else {
      const { data: allAdmins } = await supabaseAdmin
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");
      const distinctAdmins = new Set((allAdmins ?? []).map((r) => r.user_id));
      if (distinctAdmins.size <= 1 && distinctAdmins.has(data.targetUserId)) {
        throw new Error("Cannot remove admin role from the last remaining administrator.");
      }
      const { error } = await supabaseAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.targetUserId)
        .eq("role", "admin");
      if (error) throw new Error(error.message);
    }

    await logAdminAction({
      actor,
      action: data.makeAdmin ? "admin.user.promote_admin" : "admin.user.revoke_admin",
      targetType: "user",
      targetId: data.targetUserId,
      metadata: { makeAdmin: data.makeAdmin },
    });

    return { ok: true };
  });

export const getAdminPaymentsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data, error } = await supabaseAdmin
      .from("payments")
      .select("*, profiles(full_name, email), subscription_plans(name)")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getAdminPlansFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("subscription_plans")
      .select("*")
      .order("sort_order");
    if (error) throw new Error(error.message);
    return data ?? [];
  });

const SavePlanInput = z.object({
  id: z.string().uuid().optional(),
  code: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  price_ugx: z.number().int().min(0),
  duration_days: z.number().int().min(1).max(3650),
  description: z.string().max(1000).default(""),
  features: z.array(z.string().max(200)).default([]),
  is_recommended: z.boolean().default(false),
  active: z.boolean().default(true),
  sort_order: z.number().int().default(1),
});

export const saveAdminPlanFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof SavePlanInput>) => SavePlanInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { id, ...row } = data;

    const res = id
      ? await supabaseAdmin.from("subscription_plans").update(row).eq("id", id).select("id").single()
      : await supabaseAdmin.from("subscription_plans").insert(row).select("id").single();
    if (res.error) throw new Error(res.error.message);

    await logAdminAction({
      actor,
      action: id ? "admin.plan.update" : "admin.plan.create",
      targetType: "subscription_plan",
      targetId: res.data.id,
      metadata: { code: row.code, name: row.name, price_ugx: row.price_ugx, active: row.active },
    });

    return { ok: true, id: res.data.id };
  });

const DeleteByIdInput = z.object({ id: z.string().uuid() });

export const deleteAdminPlanFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof DeleteByIdInput>) => DeleteByIdInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("subscription_plans").delete().eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: "admin.plan.delete",
      targetType: "subscription_plan",
      targetId: data.id,
    });
    return { ok: true };
  });

const SaveTaxonomyInput = z.object({
  table: z.enum(["genres", "categories"]),
  name: z.string().min(1).max(120),
  slug: z.string().min(1).max(120),
});

export const saveAdminTaxonomyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof SaveTaxonomyInput>) => SaveTaxonomyInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: inserted, error } = await supabaseAdmin
      .from(data.table)
      .insert({ name: data.name.trim(), slug: data.slug.trim() })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: `admin.${data.table}.create`,
      targetType: data.table,
      targetId: inserted.id,
      metadata: { name: data.name.trim(), slug: data.slug.trim() },
    });
    return { ok: true, id: inserted.id };
  });

const DeleteTaxonomyInput = z.object({
  table: z.enum(["genres", "categories"]),
  id: z.string().uuid(),
});

export const deleteAdminTaxonomyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof DeleteTaxonomyInput>) => DeleteTaxonomyInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from(data.table).delete().eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: `admin.${data.table}.delete`,
      targetType: data.table,
      targetId: data.id,
    });
    return { ok: true };
  });

const RenameTaxonomyInput = z.object({
  table: z.enum(["genres", "categories"]),
  id: z.string().uuid(),
  name: z.string().min(1).max(120),
});

export const renameAdminTaxonomyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof RenameTaxonomyInput>) => RenameTaxonomyInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { error } = await supabaseAdmin
      .from(data.table)
      .update({ name: data.name.trim() })
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: `admin.${data.table}.rename`,
      targetType: data.table,
      targetId: data.id,
      metadata: { name: data.name.trim() },
    });
    return { ok: true };
  });

const MediaSourcePatchSchema = z
  .object({
    bunny_duration_seconds: z.number().int().min(0).nullable().optional(),
    bunny_encode_progress: z.number().int().min(0).max(100).nullable().optional(),
    bunny_status: z.string().max(80).nullable().optional(),
    bunny_thumbnail_url: z.string().max(2048).nullable().optional(),
    bunny_video_id: z.string().max(200).nullable().optional(),
    munowatch_movie_id: z.string().max(120).nullable().optional(),
    munowatch_series_code: z.string().max(120).nullable().optional(),
    subtitle_label: z.string().max(120).nullable().optional(),
    subtitle_url: z.string().max(2048).nullable().optional(),
    video_path: z.string().max(1024).nullable().optional(),
    video_url: z.string().max(2048).nullable().optional(),
    yocinema_episode: z.number().int().min(0).nullable().optional(),
    yocinema_movie_id: z.string().max(120).nullable().optional(),
    yocinema_season: z.number().int().min(0).nullable().optional(),
  })
  .strict();

function cleanMediaSourcePatch(
  raw: z.infer<typeof MediaSourcePatchSchema>,
): TablesUpdate<"media_sources"> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v !== undefined) out[k] = v;
  }
  return out as TablesUpdate<"media_sources">;
}

const SaveMovieInput = z
  .object({
    id: z.string().uuid().optional(),
    row: z
      .object({
        title: z.string().trim().min(1).max(300),
        slug: z.string().trim().min(1).max(300),
        description: z.string().max(5000),
        release_year: z.number().int().min(1900).max(2100),
        duration_minutes: z.number().int().min(0).max(2000),
        age_rating: z.string().max(32),
        rating: z.number().min(0).max(10),
        cast_members: z.array(z.string().max(120)).max(60),
        director: z.string().max(200),
        poster_url: z.string().max(2048),
        backdrop_url: z.string().max(2048),
        trailer_url: z.string().max(2048),
        qualities: z.array(z.string().max(40)).max(20),
        is_featured: z.boolean(),
        published: z.boolean(),
      })
      .strict(),
    genreIds: z.array(z.string().uuid()).max(30),
    categoryIds: z.array(z.string().uuid()).max(30),
    mediaSource: MediaSourcePatchSchema,
  })
  .strict();

export const saveAdminMovieFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof SaveMovieInput>) => SaveMovieInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const row = { ...data.row, updated_at: new Date().toISOString() };
    const res = data.id
      ? await supabaseAdmin.from("movies").update(row).eq("id", data.id).select("id").single()
      : await supabaseAdmin.from("movies").insert(row).select("id").single();
    if (res.error) throw new Error(res.error.message);
    const id = res.data.id;

    await supabaseAdmin.from("movie_genres").delete().eq("movie_id", id);
    if (data.genreIds.length) {
      await supabaseAdmin
        .from("movie_genres")
        .insert(data.genreIds.map((genre_id) => ({ movie_id: id, genre_id })));
    }
    await supabaseAdmin.from("movie_categories").delete().eq("movie_id", id);
    if (data.categoryIds.length) {
      await supabaseAdmin
        .from("movie_categories")
        .insert(data.categoryIds.map((category_id) => ({ movie_id: id, category_id })));
    }
    const { data: existing } = await supabaseAdmin
      .from("media_sources")
      .select("id")
      .eq("movie_id", id)
      .maybeSingle();
    const mediaPatch = cleanMediaSourcePatch(data.mediaSource);
    const r2 = existing
      ? await supabaseAdmin.from("media_sources").update(mediaPatch).eq("id", existing.id)
      : await supabaseAdmin.from("media_sources").insert({ movie_id: id, ...mediaPatch });
    if (r2.error) throw new Error(r2.error.message);

    await logAdminAction({
      actor,
      action: data.id ? "admin.movie.update" : "admin.movie.create",
      targetType: "movie",
      targetId: id,
      metadata: { title: row.title, published: row.published, is_featured: row.is_featured },
    });
    return { ok: true, id };
  });

const ToggleMovieFlagInput = z.object({
  id: z.string().uuid(),
  field: z.enum(["is_featured", "published"]),
  value: z.boolean(),
});

export const toggleAdminMovieFlagFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof ToggleMovieFlagInput>) => ToggleMovieFlagInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const patch =
      data.field === "published"
        ? { published: data.value, updated_at: new Date().toISOString() }
        : { is_featured: data.value };
    const { error } = await supabaseAdmin.from("movies").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: `admin.movie.toggle_${data.field}`,
      targetType: "movie",
      targetId: data.id,
      metadata: { [data.field]: data.value },
    });
    return { ok: true };
  });

export const deleteAdminMovieFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof DeleteByIdInput>) => DeleteByIdInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { error } = await supabaseAdmin.from("movies").delete().eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: "admin.movie.delete",
      targetType: "movie",
      targetId: data.id,
    });
    return { ok: true };
  });

export const purgeAllCatalogMoviesAndSeriesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { invalidateCatalogCache, playUrlCache } = await import("./cache.server");
    const { invalidateStreamMediaCaches } = await import("./storage-stream.server");

    const countTable = async (table: "movies" | "series"): Promise<number> => {
      const { count } = await supabaseAdmin
        .from(table)
        .select("id", { head: true, count: "exact" });
      return count ?? 0;
    };

    const [moviesBefore, seriesBefore] = await Promise.all([
      countTable("movies"),
      countTable("series"),
    ]);

    // Clean dependent and auxiliary movie tables first; ignore optional tables if not migrated
    const auxTables = [
      "playback_failure_reports",
      "streaming_import_runs",
      "movie_streaming_sources",
      "munowatch_channels",
      "munowatch_sync_logs",
      "yocinema_sync_logs",
      "watch_history",
      "watchlist",
      "media_sources",
      "movie_genres",
      "movie_categories",
      "episodes",
    ] as const;

    for (const table of auxTables) {
      try {
        await (
          supabaseAdmin as unknown as {
            from: (t: string) => {
              delete: () => { not: (col: string, op: string, val: null) => Promise<unknown> };
            };
          }
        )
          .from(table)
          .delete()
          .not("id", "is", null);
      } catch {
        // Optional or junction table without id column — handled below or via ON DELETE CASCADE
      }
    }

    // Delete junction tables that do not have an `id` column
    await Promise.allSettled([
      supabaseAdmin.from("movie_genres").delete().not("movie_id", "is", null),
      supabaseAdmin.from("movie_categories").delete().not("movie_id", "is", null),
    ]);

    const [seriesDel, moviesDel] = await Promise.all([
      supabaseAdmin.from("series").delete().not("id", "is", null),
      supabaseAdmin.from("movies").delete().not("id", "is", null),
    ]);

    if (seriesDel.error) throw new Error(`Failed deleting series: ${seriesDel.error.message}`);
    if (moviesDel.error) throw new Error(`Failed deleting movies: ${moviesDel.error.message}`);

    invalidateCatalogCache();
    invalidateStreamMediaCaches();
    playUrlCache.clear();

    await logAdminAction({
      actor,
      action: "admin.catalog.purge_all",
      targetType: "catalog",
      metadata: { deletedMovies: moviesBefore, deletedSeries: seriesBefore },
    });

    return {
      ok: true,
      deletedMovies: moviesBefore,
      deletedSeries: seriesBefore,
    };
  });

const SaveSeriesInput = z.object({
  id: z.string().uuid().optional(),
  row: z.object({
    title: z.string().min(1),
    slug: z.string().min(1),
    description: z.string(),
    release_year: z.number().int(),
    age_rating: z.string(),
    rating: z.number(),
    genre: z.string(),
    cast_members: z.array(z.string()),
    poster_url: z.string(),
    backdrop_url: z.string(),
    trailer_url: z.string(),
    is_featured: z.boolean(),
  }),
});

export const saveAdminSeriesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof SaveSeriesInput>) => SaveSeriesInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const res = data.id
      ? await supabaseAdmin.from("series").update(data.row).eq("id", data.id).select("id").single()
      : await supabaseAdmin.from("series").insert(data.row).select("id").single();
    if (res.error) throw new Error(res.error.message);

    await logAdminAction({
      actor,
      action: data.id ? "admin.series.update" : "admin.series.create",
      targetType: "series",
      targetId: res.data.id,
      metadata: { title: data.row.title },
    });
    return { ok: true, id: res.data.id };
  });

export const deleteAdminSeriesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof DeleteByIdInput>) => DeleteByIdInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { error } = await supabaseAdmin.from("series").delete().eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: "admin.series.delete",
      targetType: "series",
      targetId: data.id,
    });
    return { ok: true };
  });

const SaveEpisodeInput = z
  .object({
    id: z.string().uuid().optional(),
    row: z
      .object({
        series_id: z.string().uuid(),
        season_number: z.number().int().min(1).max(200),
        episode_number: z.number().int().min(1).max(5000),
        title: z.string().trim().min(1).max(300),
        description: z.string().max(5000),
        duration_minutes: z.number().int().min(0).max(2000),
        thumbnail_url: z.string().max(2048),
      })
      .strict(),
    mediaSource: MediaSourcePatchSchema,
  })
  .strict();

export const saveAdminEpisodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof SaveEpisodeInput>) => SaveEpisodeInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const res = data.id
      ? await supabaseAdmin.from("episodes").update(data.row).eq("id", data.id).select("id").single()
      : await supabaseAdmin.from("episodes").insert(data.row).select("id").single();
    if (res.error) throw new Error(res.error.message);
    const epId = res.data.id;

    const { data: ex } = await supabaseAdmin
      .from("media_sources")
      .select("id")
      .eq("episode_id", epId)
      .maybeSingle();
    const mediaPatch = cleanMediaSourcePatch(data.mediaSource);
    const r2 = ex
      ? await supabaseAdmin.from("media_sources").update(mediaPatch).eq("id", ex.id)
      : await supabaseAdmin.from("media_sources").insert({ episode_id: epId, ...mediaPatch });
    if (r2.error) throw new Error(r2.error.message);

    await logAdminAction({
      actor,
      action: data.id ? "admin.episode.update" : "admin.episode.create",
      targetType: "episode",
      targetId: epId,
      metadata: {
        series_id: data.row.series_id,
        season_number: data.row.season_number,
        episode_number: data.row.episode_number,
      },
    });
    return { ok: true, id: epId };
  });

export const deleteAdminEpisodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof DeleteByIdInput>) => DeleteByIdInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { error } = await supabaseAdmin.from("episodes").delete().eq("id", data.id);
    if (error) throw new Error(error.message);

    await logAdminAction({
      actor,
      action: "admin.episode.delete",
      targetType: "episode",
      targetId: data.id,
    });
    return { ok: true };
  });

export const getAdminAuditLogsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseAdmin as any)
      .from("admin_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return [];
    const rows = (data ?? []) as Array<{
      id: string;
      actor_user_id: string;
      actor_email: string;
      action: string;
      target_type: string;
      target_id: string;
      metadata: unknown;
      ip_hint: string;
      aal: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      actor_user_id: r.actor_user_id,
      actor_email: r.actor_email,
      action: r.action,
      target_type: r.target_type,
      target_id: r.target_id,
      metadataJson: JSON.stringify(r.metadata ?? {}),
      ip_hint: r.ip_hint,
      aal: r.aal,
      created_at: r.created_at,
    }));
  });

export type AdminSecurityEventItem = {
  id: string;
  eventType: string;
  severity: string;
  identifierHint: string;
  ipHint: string;
  requestPath: string;
  statusCode: number | null;
  reason: string;
  detailsJson: string;
  createdAt: string;
};

export type AdminSuspiciousIpRow = {
  ipHint: string;
  totalEvents: number;
  failedLogins: number;
  lockouts: number;
  rateLimitViolations: number;
  suspiciousAlerts: number;
  distinctAccounts: number;
  lastSeenAt: string;
};

export const getAdminSecurityEventsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminAccess } = await import("./admin-auth.server");
    await requireAdminAccess(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listAccountLockoutsForAdmin } = await import("./auth-security.server");
    const { getRecentInMemorySecurityEvents, redactLogValue } = await import(
      "./security-log.server"
    );

    const [dbEventsRes, lockouts] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any)
        .from("security_audit_events")
        .select(
          "id, event_type, severity, identifier_hint, ip_hint, request_path, status_code, reason, details, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(200),
      listAccountLockoutsForAdmin(100),
    ]);

    const dbRows = (!dbEventsRes?.error && Array.isArray(dbEventsRes?.data)
      ? dbEventsRes.data
      : []) as Array<{
      id: string;
      event_type: string;
      severity: string;
      identifier_hint: string | null;
      ip_hint: string | null;
      request_path: string | null;
      status_code: number | null;
      reason: string | null;
      details: unknown;
      created_at: string;
    }>;

    const normalizedDbEvents: AdminSecurityEventItem[] = dbRows.map((row) => ({
      id: String(row.id),
      eventType: String(row.event_type ?? ""),
      severity: String(row.severity ?? "warn"),
      identifierHint: String(row.identifier_hint ?? ""),
      ipHint: String(row.ip_hint ?? "unknown"),
      requestPath: String(row.request_path ?? ""),
      statusCode: typeof row.status_code === "number" ? row.status_code : null,
      reason: String(row.reason ?? ""),
      detailsJson: JSON.stringify(redactLogValue(row.details ?? {}) ?? {}),
      createdAt: String(row.created_at ?? new Date().toISOString()),
    }));

    // Merge recent in-memory redacted events when DB has fewer/no rows (e.g. local mode or before migration)
    const memEvents: AdminSecurityEventItem[] = getRecentInMemorySecurityEvents(200).map((e) => ({
      id: e.id,
      eventType: e.event,
      severity: e.severity,
      identifierHint: e.identifierHint ?? "",
      ipHint: e.ipHint || "unknown",
      requestPath: e.path || "",
      statusCode: e.statusCode ?? null,
      reason: e.reason ?? "",
      detailsJson: JSON.stringify(redactLogValue(e.details ?? {}) ?? {}),
      createdAt: e.ts,
    }));

    const events = normalizedDbEvents.length > 0 ? normalizedDbEvents : memEvents;

    const cutoff24hMs = Date.now() - 24 * 60 * 60_000;
    let failedLogins24h = 0;
    let rateLimitViolations24h = 0;
    let adminTargeted24h = 0;

    const ipMap = new Map<
      string,
      {
        totalEvents: number;
        failedLogins: number;
        lockouts: number;
        rateLimitViolations: number;
        suspiciousAlerts: number;
        accounts: Set<string>;
        lastSeenAt: string;
      }
    >();

    for (const ev of events) {
      const tsMs = Date.parse(ev.createdAt);
      const isRecent24h = Number.isFinite(tsMs) && tsMs >= cutoff24hMs;
      const isFailedLogin =
        ev.eventType === "auth.login_failed" || ev.eventType === "auth.admin_login_failed";
      const isLockout =
        ev.eventType === "auth.login_lockout" || ev.eventType === "auth.admin_login_lockout";
      const isRateLimit =
        ev.eventType === "api.rate_limited" ||
        ev.eventType.endsWith("_rate_limited") ||
        ev.statusCode === 429;
      const isSuspicious = ev.eventType === "auth.suspicious_ip";
      const isAdminAlert =
        ev.eventType === "auth.admin_login_failed" ||
        ev.eventType === "auth.admin_login_lockout" ||
        ev.eventType === "admin.mfa_required";

      if (isRecent24h) {
        if (isFailedLogin) failedLogins24h += 1;
        if (isRateLimit) rateLimitViolations24h += 1;
        if (isAdminAlert) adminTargeted24h += 1;
      }

      if (ev.ipHint && ev.ipHint !== "unknown") {
        let agg = ipMap.get(ev.ipHint);
        if (!agg) {
          agg = {
            totalEvents: 0,
            failedLogins: 0,
            lockouts: 0,
            rateLimitViolations: 0,
            suspiciousAlerts: 0,
            accounts: new Set<string>(),
            lastSeenAt: ev.createdAt,
          };
          ipMap.set(ev.ipHint, agg);
        }
        agg.totalEvents += 1;
        if (isFailedLogin) agg.failedLogins += 1;
        if (isLockout) agg.lockouts += 1;
        if (isRateLimit) agg.rateLimitViolations += 1;
        if (isSuspicious) agg.suspiciousAlerts += 1;
        if (ev.identifierHint) agg.accounts.add(ev.identifierHint);
        if (ev.createdAt > agg.lastSeenAt) agg.lastSeenAt = ev.createdAt;
      }
    }

    const suspiciousIps: AdminSuspiciousIpRow[] = Array.from(ipMap.entries())
      .map(([ipHint, agg]) => ({
        ipHint,
        totalEvents: agg.totalEvents,
        failedLogins: agg.failedLogins,
        lockouts: agg.lockouts,
        rateLimitViolations: agg.rateLimitViolations,
        suspiciousAlerts: agg.suspiciousAlerts,
        distinctAccounts: agg.accounts.size,
        lastSeenAt: agg.lastSeenAt,
      }))
      .filter(
        (row) =>
          row.suspiciousAlerts > 0 ||
          row.lockouts > 0 ||
          row.rateLimitViolations > 0 ||
          row.failedLogins >= 3 ||
          row.distinctAccounts >= 3,
      )
      .sort(
        (a, b) =>
          b.suspiciousAlerts * 10 +
          b.lockouts * 5 +
          b.rateLimitViolations * 3 +
          b.failedLogins -
          (a.suspiciousAlerts * 10 + a.lockouts * 5 + a.rateLimitViolations * 3 + a.failedLogins),
      )
      .slice(0, 50);

    const activeLockoutsCount = lockouts.filter((l) => l.isCurrentlyLocked).length;

    return {
      summary: {
        failedLogins24h,
        activeLockoutsCount,
        suspiciousIpsCount: suspiciousIps.length,
        rateLimitViolations24h,
        repeatedAttemptsAccountsCount: lockouts.filter((l) => l.failedAttempts >= 2).length,
        adminTargeted24h,
      },
      lockouts,
      suspiciousIps,
      events,
    };
  });

const UnlockAccountInput = z.object({
  email: z.string().trim().min(3, "Account email is required").max(254),
});

export const unlockAdminAccountLockoutFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof UnlockAccountInput>) => UnlockAccountInput.parse(data))
  .handler(async ({ context, data }) => {
    const { requireAdminAccess, logAdminAction } = await import("./admin-auth.server");
    const actor = await requireAdminAccess(context);
    const { normalizeEmailForSecurity, resetAccountLockout } = await import(
      "./auth-security.server"
    );
    const { logSecurityEvent, maskIdentifierForLog } = await import("./security-log.server");

    const normalized = normalizeEmailForSecurity(data.email);
    await resetAccountLockout({ email: normalized });

    const masked = maskIdentifierForLog(normalized) ?? "***";
    logSecurityEvent({
      event: "auth.account_unlocked",
      severity: "info",
      userId: actor.userId,
      identifier: normalized,
      statusCode: 200,
      reason: "admin_manual_unlock",
      details: { unlockedByAdminId: actor.userId },
    });

    await logAdminAction({
      actor,
      action: "security.unlock_account_lockout",
      targetType: "account_lockout",
      targetId: masked,
      metadata: { identifierHint: masked },
    });

    return { ok: true };
  });
