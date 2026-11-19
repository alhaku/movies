-- YOCINEMA API integration fields & sync logging

ALTER TABLE public.movies
  ADD COLUMN IF NOT EXISTS yocinema_id text UNIQUE,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vj_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS imdb_rating_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stills_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cast_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS crew jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS yocinema_synced_at timestamptz;

ALTER TABLE public.series
  ADD COLUMN IF NOT EXISTS yocinema_id text UNIQUE,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vj_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS imdb_rating_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cast_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS crew jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS yocinema_synced_at timestamptz;

ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS yocinema_episode_id text;

ALTER TABLE public.media_sources
  ADD COLUMN IF NOT EXISTS yocinema_movie_id text,
  ADD COLUMN IF NOT EXISTS yocinema_season integer,
  ADD COLUMN IF NOT EXISTS yocinema_episode integer;

CREATE TABLE IF NOT EXISTS public.yocinema_sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'success', 'partial', 'failed')),
  trigger_type text NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'scheduled')),
  movies_synced integer NOT NULL DEFAULT 0,
  series_synced integer NOT NULL DEFAULT 0,
  episodes_synced integer NOT NULL DEFAULT 0,
  newly_added integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_error text
);

GRANT SELECT ON public.yocinema_sync_logs TO authenticated;
GRANT ALL ON public.yocinema_sync_logs TO service_role;
ALTER TABLE public.yocinema_sync_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admin read yocinema_sync_logs" ON public.yocinema_sync_logs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
