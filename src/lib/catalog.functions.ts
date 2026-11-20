import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MOVIE_SELECT, normaliseMovie, type Movie } from "./catalog";

export const fetchCatalogMovies = createServerFn({ method: "GET" }).handler(
  async (): Promise<Movie[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("movies")
      .select(MOVIE_SELECT)
      .eq("published", true)
      .order("created_at", { ascending: false });
    if (error) return [];
    return (data ?? []).map(normaliseMovie);
  },
);

export const fetchCatalogMovieBySlug = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1) }).parse(d))
  .handler(async ({ data }): Promise<Movie | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("movies")
      .select(MOVIE_SELECT)
      .eq("slug", data.slug)
      .maybeSingle();
    if (error || !row) return null;
    return normaliseMovie(row);
  });

export const fetchCatalogGenres = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("genres").select("*").order("name");
  return data ?? [];
});

export const fetchCatalogCategories = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("categories").select("*").order("name");
  return data ?? [];
});

export const fetchCatalogSeriesList = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("series")
    .select("*, episodes(id)")
    .eq("published", true)
    .order("created_at", { ascending: false });
  return data ?? [];
});

export const fetchCatalogSeriesBySlug = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ slug: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("series")
      .select("*, episodes(*)")
      .eq("slug", data.slug)
      .maybeSingle();
    if (!row) return null;
    const episodes = [...(row.episodes ?? [])].sort(
      (a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number,
    );
    return { ...row, episodes };
  });

export const fetchCatalogEpisodeById = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("episodes")
      .select("*, series(*, episodes(id, season_number, episode_number, title))")
      .eq("id", data.id)
      .maybeSingle();
    return row ?? null;
  });

export const fetchCatalogPlans = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("subscription_plans")
    .select("*")
    .order("sort_order");
  if (error) return [];
  return data ?? [];
});
