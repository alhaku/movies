import { useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";

/** Saves resume position for a movie or an episode. */
export function useSaveProgress(userId: string, target: { movieId?: string | undefined; episodeId?: string | undefined }) {
  const { movieId, episodeId } = target;
  return useCallback(
    async (position: number, duration: number) => {
      const id = movieId ?? episodeId;
      if (!userId || !id) return;
      const col = movieId ? "movie_id" : "episode_id";
      try {
        const { data } = await supabase.from("watch_history").select("id").eq("user_id", userId).eq(col, id).maybeSingle();
        const row = { position_seconds: position, duration_seconds: duration, updated_at: new Date().toISOString() };
        if (data) await supabase.from("watch_history").update(row).eq("id", data.id);
        else await supabase.from("watch_history").insert({ user_id: userId, [col]: id, ...row });
      } catch {
        // Non-blocking: direct-link catalog movies without a DB row may reject FK inserts
      }
    },
    [userId, movieId, episodeId],
  );
}

export async function getResumePosition(userId: string, target: { movieId?: string | undefined; episodeId?: string | undefined }) {
  const id = target.movieId ?? target.episodeId;
  if (!userId || !id) return 0;
  const col = target.movieId ? "movie_id" : "episode_id";
  const { data } = await supabase
    .from("watch_history")
    .select("position_seconds, duration_seconds")
    .eq("user_id", userId)
    .eq(col, id)
    .maybeSingle();
  if (!data) return 0;
  // Restart if they had basically finished
  return data.duration_seconds && data.position_seconds > data.duration_seconds - 30 ? 0 : data.position_seconds;
}
