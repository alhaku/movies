// Server-only watchlist persistence helper.
// Ensures live-catalog movies (served dynamically from SoftWatch/MunoWatch) are materialized
// in the `movies` table before inserting into `watchlist` so `watchlist_movie_id_fkey` never fails.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type AdminClient = SupabaseClient<Database>;

export type ResolvedWatchlistMovie = {
  movieId: string;
  canonicalIds: string[];
};

/**
 * Resolves a movie ID (and optional slug) to an existing row in `movies`, materializing
 * live-catalog SoftWatch/MunoWatch movies into `movies` on demand when needed.
 */
export async function ensureMovieExistsForWatchlist(
  admin: AdminClient,
  params: { movieId: string; movieSlug?: string | null },
): Promise<ResolvedWatchlistMovie | null> {
  const cleanId = params.movieId.trim();
  const cleanSlug = params.movieSlug?.trim() || "";
  if (!cleanId) return null;

  // 1. Fast-path: movie row already exists in `movies` by primary key
  const { data: existingById } = await admin
    .from("movies")
    .select("id")
    .eq("id", cleanId)
    .maybeSingle();
  if (existingById?.id) {
    return { movieId: existingById.id, canonicalIds: [existingById.id] };
  }

  // 2. Check by slug in case this live card corresponds to an already-synced DB movie with a different UUID
  if (cleanSlug) {
    const { data: existingBySlug } = await admin
      .from("movies")
      .select("id")
      .eq("slug", cleanSlug)
      .maybeSingle();
    if (existingBySlug?.id) {
      return {
        movieId: existingBySlug.id,
        canonicalIds: Array.from(new Set([existingBySlug.id, cleanId])),
      };
    }
  }

  // 3. Resolve live SoftWatch/MunoWatch movie metadata so we can materialize the row cleanly
  const { fetchLiveMunowatchMovieBySlugOrId } = await import("./munowatch-live.server");
  const liveMovie =
    (cleanSlug ? await fetchLiveMunowatchMovieBySlugOrId(cleanSlug).catch(() => null) : null) ??
    (await fetchLiveMunowatchMovieBySlugOrId(cleanId).catch(() => null));

  if (!liveMovie) {
    return null;
  }

  // 3a. Re-check by `munowatch_id` or resolved `slug` before inserting to avoid duplicate rows
  if (liveMovie.munowatch_id) {
    const { data: existingByMw } = await admin
      .from("movies")
      .select("id")
      .eq("munowatch_id", liveMovie.munowatch_id)
      .maybeSingle();
    if (existingByMw?.id) {
      return {
        movieId: existingByMw.id,
        canonicalIds: Array.from(new Set([existingByMw.id, cleanId, liveMovie.id])),
      };
    }
  }

  if (liveMovie.slug && liveMovie.slug !== cleanSlug) {
    const { data: existingByLiveSlug } = await admin
      .from("movies")
      .select("id")
      .eq("slug", liveMovie.slug)
      .maybeSingle();
    if (existingByLiveSlug?.id) {
      return {
        movieId: existingByLiveSlug.id,
        canonicalIds: Array.from(new Set([existingByLiveSlug.id, cleanId, liveMovie.id])),
      };
    }
  }

  // 4. Materialize the live movie row using its deterministic UUID so future lookups hit step 1 immediately
  const nowIso = new Date().toISOString();
  const targetId = liveMovie.id || cleanId;
  const baseInsert: Database["public"]["Tables"]["movies"]["Insert"] = {
    id: targetId,
    slug: liveMovie.slug,
    title: liveMovie.title,
    description: liveMovie.description || "",
    release_year: liveMovie.release_year || new Date().getFullYear(),
    duration_minutes: liveMovie.duration_minutes || 95,
    age_rating: liveMovie.age_rating || "PG-13",
    rating: liveMovie.rating || 7.5,
    vj_name: liveMovie.vj_name || "",
    poster_url: liveMovie.poster_url || "",
    backdrop_url: liveMovie.backdrop_url || liveMovie.poster_url || "",
    trailer_url: liveMovie.trailer_url || "",
    munowatch_id: liveMovie.munowatch_id ?? null,
    munowatch_quality: liveMovie.qualities?.[0] || "1080p",
    munowatch_synced_at: nowIso,
    qualities: liveMovie.qualities?.length ? liveMovie.qualities : ["1080p"],
    published: true,
    updated_at: nowIso,
  };

  const { error: upsertErr } = await admin
    .from("movies")
    .upsert(baseInsert, { onConflict: "id" });

  if (!upsertErr) {
    return {
      movieId: targetId,
      canonicalIds: Array.from(new Set([targetId, cleanId])),
    };
  }

  // Concurrent request or unique constraint on slug/munowatch_id: re-fetch the winning row
  const { data: retryById } = await admin
    .from("movies")
    .select("id")
    .eq("id", targetId)
    .maybeSingle();
  if (retryById?.id) {
    return {
      movieId: retryById.id,
      canonicalIds: Array.from(new Set([retryById.id, cleanId])),
    };
  }

  if (liveMovie.munowatch_id) {
    const { data: retryByMw } = await admin
      .from("movies")
      .select("id")
      .eq("munowatch_id", liveMovie.munowatch_id)
      .maybeSingle();
    if (retryByMw?.id) {
      return {
        movieId: retryByMw.id,
        canonicalIds: Array.from(new Set([retryByMw.id, cleanId])),
      };
    }
  }

  const { data: retryBySlug } = await admin
    .from("movies")
    .select("id")
    .eq("slug", liveMovie.slug)
    .maybeSingle();
  if (retryBySlug?.id) {
    return {
      movieId: retryBySlug.id,
      canonicalIds: Array.from(new Set([retryBySlug.id, cleanId])),
    };
  }

  return null;
}

/**
 * Checks if a user already has a movie (by direct ID or matching DB slug/munowatch_id) in their watchlist.
 */
export async function getWatchlistEntryForUser(
  admin: AdminClient,
  userId: string,
  params: { movieId: string; movieSlug?: string | null },
): Promise<{ inWatchlist: boolean; resolvedMovieId: string | null }> {
  const cleanId = params.movieId.trim();
  const cleanSlug = params.movieSlug?.trim() || "";
  if (!cleanId) return { inWatchlist: false, resolvedMovieId: null };

  const { data: directRow } = await admin
    .from("watchlist")
    .select("id, movie_id")
    .eq("user_id", userId)
    .eq("movie_id", cleanId)
    .maybeSingle();
  if (directRow?.id) {
    return { inWatchlist: true, resolvedMovieId: directRow.movie_id };
  }

  if (cleanSlug) {
    const { data: movieBySlug } = await admin
      .from("movies")
      .select("id")
      .eq("slug", cleanSlug)
      .maybeSingle();
    if (movieBySlug?.id && movieBySlug.id !== cleanId) {
      const { data: slugWatchRow } = await admin
        .from("watchlist")
        .select("id, movie_id")
        .eq("user_id", userId)
        .eq("movie_id", movieBySlug.id)
        .maybeSingle();
      if (slugWatchRow?.id) {
        return { inWatchlist: true, resolvedMovieId: slugWatchRow.movie_id };
      }
      return { inWatchlist: false, resolvedMovieId: movieBySlug.id };
    }
  }

  return { inWatchlist: false, resolvedMovieId: null };
}

/**
 * Toggles a movie in the user's watchlist safely, materializing live-catalog movies first when adding.
 */
export async function toggleWatchlistForUser(
  admin: AdminClient,
  userId: string,
  params: { movieId: string; movieSlug?: string | null },
): Promise<{ ok: true; inWatchlist: boolean; movieId: string } | { ok: false; error: string }> {
  const existing = await getWatchlistEntryForUser(admin, userId, params);

  if (existing.inWatchlist && existing.resolvedMovieId) {
    const { error } = await admin
      .from("watchlist")
      .delete()
      .eq("user_id", userId)
      .eq("movie_id", existing.resolvedMovieId);
    if (error) {
      return { ok: false, error: "Could not remove this title from your watchlist. Please try again." };
    }
    return { ok: true, inWatchlist: false, movieId: existing.resolvedMovieId };
  }

  const ensured = await ensureMovieExistsForWatchlist(admin, params);
  if (!ensured) {
    return { ok: false, error: "This title could not be found to save to your watchlist." };
  }

  // Re-check against the canonical DB ID in case it was already saved under the DB UUID
  const { data: existingCanonical } = await admin
    .from("watchlist")
    .select("id")
    .eq("user_id", userId)
    .eq("movie_id", ensured.movieId)
    .maybeSingle();

  if (existingCanonical?.id) {
    const { error } = await admin
      .from("watchlist")
      .delete()
      .eq("id", existingCanonical.id)
      .eq("user_id", userId);
    if (error) {
      return { ok: false, error: "Could not remove this title from your watchlist. Please try again." };
    }
    return { ok: true, inWatchlist: false, movieId: ensured.movieId };
  }

  const { error } = await admin
    .from("watchlist")
    .insert({ user_id: userId, movie_id: ensured.movieId });

  if (error) {
    // Handle idempotent race (unique violation on (user_id, movie_id))
    if (error.code === "23505") {
      return { ok: true, inWatchlist: true, movieId: ensured.movieId };
    }
    return { ok: false, error: "Could not save this title to your watchlist. Please try again." };
  }

  return { ok: true, inWatchlist: true, movieId: ensured.movieId };
}
