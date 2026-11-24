import { createFileRoute } from "@tanstack/react-router";
import { getRemainingPreviewSeconds, verifyActiveSubscription } from "@/lib/access.server";
import { FREE_PREVIEW_SECONDS, normaliseUgPhone } from "@/lib/subscription-rules";
import {
  mobileJson,
  mobileOptions,
  resolveMobileAssetUrl,
  resolveMobileBearerUser,
  verifyMobileDeviceHeader,
} from "@/lib/mobile-auth.server";

type AccountActionBody = {
  action?: "update-profile" | "toggle-watchlist" | "save-progress";
  fullName?: string;
  phone?: string;
  movieId?: string;
  episodeId?: string;
  progressSeconds?: number;
  durationSeconds?: number;
};

export const Route = createFileRoute("/api/mobile/account")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),

      /** GET /api/mobile/account -> Profile, verified subscription, watchlist, watch history, and payment history. */
      GET: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }
        const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
        if (deviceDenied) return deviceDenied;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const [verification, profileRes, subsRes, paymentsRes, watchlistRes, historyRes] =
          await Promise.all([
            verifyActiveSubscription(supabaseAdmin, authUser.userId),
            supabaseAdmin
              .from("profiles")
              .select("*")
              .eq("id", authUser.userId)
              .maybeSingle(),
            supabaseAdmin
              .from("subscriptions")
              .select("*")
              .eq("user_id", authUser.userId)
              .order("expires_at", { ascending: false })
              .limit(10),
            supabaseAdmin
              .from("payments")
              .select("*, subscription_plans(name)")
              .eq("user_id", authUser.userId)
              .order("created_at", { ascending: false })
              .limit(30),
            supabaseAdmin
              .from("watchlist")
              .select("id, movie_id, created_at, movies(id, slug, title, poster_url, backdrop_url, release_year, rating)")
              .eq("user_id", authUser.userId)
              .order("created_at", { ascending: false }),
            supabaseAdmin
              .from("watch_history")
              .select(
                "id, movie_id, episode_id, position_seconds, duration_seconds, updated_at, movies(id, slug, title, poster_url, backdrop_url), episodes(id, season_number, episode_number, title, thumbnail_url, series(id, slug, title, poster_url, backdrop_url))",
              )
              .eq("user_id", authUser.userId)
              .order("updated_at", { ascending: false })
              .limit(30),
          ]);

        const previewRemaining = verification.hasUnlimitedAccess
          ? null
          : await getRemainingPreviewSeconds(supabaseAdmin, authUser.userId);

        const watchlist = (watchlistRes.data ?? []).map((row: Record<string, unknown>) => {
          const m = row["movies"] as Record<string, unknown> | null;
          return {
            id: row["id"],
            movie_id: row["movie_id"],
            created_at: row["created_at"],
            movie: m
              ? {
                  ...m,
                  rating: Number(m["rating"] ?? 0),
                  poster_url: resolveMobileAssetUrl(String(m["poster_url"] ?? ""), request),
                  backdrop_url: resolveMobileAssetUrl(
                    String(m["backdrop_url"] ?? m["poster_url"] ?? ""),
                    request,
                  ),
                }
              : null,
          };
        });

        const watchHistory = (historyRes.data ?? []).map((row: Record<string, unknown>) => {
          const m = row["movies"] as Record<string, unknown> | null;
          const ep = row["episodes"] as Record<string, unknown> | null;
          const epSeries = ep ? (ep["series"] as Record<string, unknown> | null) : null;
          return {
            id: row["id"],
            movie_id: row["movie_id"],
            episode_id: row["episode_id"],
            progress_seconds: Number(row["position_seconds"] ?? 0),
            duration_seconds: Number(row["duration_seconds"] ?? 0),
            updated_at: row["updated_at"],
            title: m
              ? String(m["title"] ?? "")
              : epSeries
                ? String(epSeries["title"] ?? "")
                : String(ep?.["title"] ?? ""),
            subtitle: ep
              ? `S${ep["season_number"]} · E${ep["episode_number"]}${ep["title"] ? ` · ${ep["title"]}` : ""}`
              : null,
            slug: m ? String(m["slug"] ?? "") : epSeries ? String(epSeries["slug"] ?? "") : "",
            poster_url: resolveMobileAssetUrl(
              String(
                m?.["poster_url"] ??
                  ep?.["thumbnail_url"] ??
                  epSeries?.["poster_url"] ??
                  "",
              ),
              request,
            ),
            backdrop_url: resolveMobileAssetUrl(
              String(
                m?.["backdrop_url"] ??
                  ep?.["thumbnail_url"] ??
                  epSeries?.["backdrop_url"] ??
                  m?.["poster_url"] ??
                  "",
              ),
              request,
            ),
          };
        });

        const payments = (paymentsRes.data ?? []).map((p: Record<string, unknown>) => {
          const sp = p["subscription_plans"] as { name?: string } | null;
          return {
            id: p["id"],
            amount_ugx: Number(p["amount_ugx"] ?? 0),
            phone: String(p["phone"] ?? ""),
            reference: String(p["reference"] ?? ""),
            status: String(p["status"] ?? "pending"),
            plan_name: sp?.name ?? "Plan",
            created_at: String(p["created_at"] ?? ""),
          };
        });

        const activeSub = (subsRes.data ?? []).find(
          (s) => s.id === verification.subscriptionId,
        ) ?? (subsRes.data ?? [])[0] ?? null;

        return mobileJson({
          profile: {
            id: authUser.userId,
            email: profileRes.data?.email || authUser.email || "",
            full_name: profileRes.data?.full_name ?? "",
            phone: profileRes.data?.phone ?? "",
            avatar_url: profileRes.data?.avatar_url
              ? resolveMobileAssetUrl(profileRes.data.avatar_url, request)
              : null,
          },
          subscription: {
            hasUnlimitedAccess: verification.hasUnlimitedAccess,
            reason: verification.reason,
            planName: verification.planName ?? activeSub?.plan_name ?? null,
            expiresAt: verification.expiresAt ?? activeSub?.expires_at ?? null,
            cancelledAt: activeSub?.cancelled_at ?? null,
            previewRemaining,
            previewLimitSeconds: FREE_PREVIEW_SECONDS,
          },
          watchlist,
          watchHistory,
          payments,
        });
      },

      /** POST /api/mobile/account -> Update profile, toggle My List, or save Continue Watching progress. */
      POST: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }
        const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
        if (deviceDenied) return deviceDenied;

        let body: AccountActionBody = {};
        try {
          body = (await request.json()) as AccountActionBody;
        } catch {
          return mobileJson({ error: "Invalid JSON body" }, 400);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        if (body.action === "update-profile") {
          const fullName = (body.fullName ?? "").trim();
          const rawPhone = (body.phone ?? "").trim();
          const phone = rawPhone ? (normaliseUgPhone(rawPhone) ?? rawPhone) : "";
          const { error } = await supabaseAdmin
            .from("profiles")
            .update({ full_name: fullName, phone })
            .eq("id", authUser.userId);
          if (error) return mobileJson({ error: error.message }, 400);
          return mobileJson({ ok: true, full_name: fullName, phone });
        }

        if (body.action === "toggle-watchlist") {
          if (!body.movieId) return mobileJson({ error: "movieId is required" }, 400);
          const { data: existing } = await supabaseAdmin
            .from("watchlist")
            .select("id")
            .eq("user_id", authUser.userId)
            .eq("movie_id", body.movieId)
            .maybeSingle();

          if (existing) {
            await supabaseAdmin.from("watchlist").delete().eq("id", existing.id);
            return mobileJson({ ok: true, inWatchlist: false });
          }

          await supabaseAdmin
            .from("watchlist")
            .insert({ user_id: authUser.userId, movie_id: body.movieId });
          return mobileJson({ ok: true, inWatchlist: true });
        }

        if (body.action === "save-progress") {
          if (!body.movieId && !body.episodeId) {
            return mobileJson({ error: "movieId or episodeId is required" }, 400);
          }
          const progress = Math.max(0, Math.floor(body.progressSeconds ?? 0));
          const duration = Math.max(0, Math.floor(body.durationSeconds ?? 0));
          const now = new Date().toISOString();

          const base = supabaseAdmin
            .from("watch_history")
            .select("id")
            .eq("user_id", authUser.userId);
          const { data: existing } = await (
            body.movieId ? base.eq("movie_id", body.movieId) : base.eq("episode_id", body.episodeId!)
          ).maybeSingle();

          if (existing) {
            await supabaseAdmin
              .from("watch_history")
              .update({
                position_seconds: progress,
                duration_seconds: duration,
                updated_at: now,
              })
              .eq("id", existing.id);
          } else {
            await supabaseAdmin.from("watch_history").insert({
              user_id: authUser.userId,
              movie_id: body.movieId ?? null,
              episode_id: body.episodeId ?? null,
              position_seconds: progress,
              duration_seconds: duration,
              updated_at: now,
            });
          }
          return mobileJson({ ok: true });
        }

        return mobileJson({ error: "Unsupported account action" }, 400);
      },
    },
  },
});
