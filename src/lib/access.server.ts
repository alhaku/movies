// Server-only premium access checks. Cancelled subscriptions keep access until expires_at.
type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

export async function hasPremiumAccess(admin: Admin, userId: string): Promise<boolean> {
  const [{ data: isAdmin }, { data: sub }] = await Promise.all([
    admin.rpc("has_role", { _user_id: userId, _role: "admin" }),
    admin.from("subscriptions").select("id").eq("user_id", userId).gt("expires_at", new Date().toISOString()).limit(1).maybeSingle(),
  ]);
  return !!isAdmin || !!sub;
}

export const contentKey = (d: { movieId: string } | { episodeId: string }) =>
  "movieId" in d ? `movie:${d.movieId}` : `episode:${d.episodeId}`;
