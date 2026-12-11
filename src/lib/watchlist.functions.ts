import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const watchlistMovieInput = z
  .object({
    movieId: z.string().uuid(),
    movieSlug: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9_-]+$/)
      .optional(),
  })
  .strict();

export const getWatchlistStatusFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => watchlistMovieInput.parse(raw))
  .handler(async ({ data, context }) => {
    const [{ supabaseAdmin }, { getWatchlistEntryForUser }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("./watchlist.server"),
    ]);
    const status = await getWatchlistEntryForUser(supabaseAdmin, context.userId, {
      movieId: data.movieId,
      movieSlug: data.movieSlug ?? null,
    });
    return { inWatchlist: status.inWatchlist };
  });

export const toggleWatchlistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => watchlistMovieInput.parse(raw))
  .handler(async ({ data, context }) => {
    const [{ supabaseAdmin }, { toggleWatchlistForUser }] = await Promise.all([
      import("@/integrations/supabase/client.server"),
      import("./watchlist.server"),
    ]);
    const result = await toggleWatchlistForUser(supabaseAdmin, context.userId, {
      movieId: data.movieId,
      movieSlug: data.movieSlug ?? null,
    });
    if (!result.ok) {
      throw new Error(result.error);
    }
    return { inWatchlist: result.inWatchlist, movieId: result.movieId };
  });
