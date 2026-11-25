-- ============================================================================
-- MovieStream + Munowatch Integration Migration
-- Adds Munowatch source tracking columns, sync logs, and live TV channels.
-- Safe to re-run (idempotent IF NOT EXISTS guards).
-- ============================================================================

ALTER TABLE public.movies
  ADD COLUMN IF NOT EXISTS munowatch_id text,
  ADD COLUMN IF NOT EXISTS munowatch_series_code text,
  ADD COLUMN IF NOT EXISTS munowatch_section text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS munowatch_quality text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS munowatch_size text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS munowatch_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS movies_munowatch_id_uq
  ON public.movies (munowatch_id) WHERE munowatch_id IS NOT NULL;

ALTER TABLE public.series
  ADD COLUMN IF NOT EXISTS munowatch_id text,
  ADD COLUMN IF NOT EXISTS munowatch_series_code text,
  ADD COLUMN IF NOT EXISTS munowatch_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS series_munowatch_id_uq
  ON public.series (munowatch_id) WHERE munowatch_id IS NOT NULL;

ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS munowatch_episode_id text,
  ADD COLUMN IF NOT EXISTS munowatch_series_code text,
  ADD COLUMN IF NOT EXISTS munowatch_size text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS munowatch_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS episodes_munowatch_episode_id_uq
  ON public.episodes (munowatch_episode_id) WHERE munowatch_episode_id IS NOT NULL;

ALTER TABLE public.media_sources
  ADD COLUMN IF NOT EXISTS munowatch_movie_id text,
  ADD COLUMN IF NOT EXISTS munowatch_series_code text;

CREATE INDEX IF NOT EXISTS media_sources_munowatch_movie_idx
  ON public.media_sources (munowatch_movie_id) WHERE munowatch_movie_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.munowatch_sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'success', 'partial', 'failed')),
  trigger_type text NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'scheduled', 'boot', 'search')),
  movies_synced integer NOT NULL DEFAULT 0,
  series_synced integer NOT NULL DEFAULT 0,
  seasons_synced integer NOT NULL DEFAULT 0,
  episodes_synced integer NOT NULL DEFAULT 0,
  channels_synced integer NOT NULL DEFAULT 0,
  newly_added integer NOT NULL DEFAULT 0,
  new_titles jsonb NOT NULL DEFAULT '[]'::jsonb,
  stats_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS munowatch_sync_logs_started_idx
  ON public.munowatch_sync_logs (started_at DESC);

CREATE TABLE IF NOT EXISTS public.munowatch_live_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text NOT NULL UNIQUE,
  name text NOT NULL,
  category text NOT NULL DEFAULT '',
  bitrate text NOT NULL DEFAULT '',
  resolution text NOT NULL DEFAULT '',
  current_show text NOT NULL DEFAULT '',
  vj_name text NOT NULL DEFAULT '',
  viewers text NOT NULL DEFAULT '',
  thumbnail_url text NOT NULL DEFAULT '',
  playing_url text NOT NULL DEFAULT '',
  synced_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.munowatch_live_channels TO anon, authenticated;
GRANT ALL ON public.munowatch_live_channels TO service_role;
GRANT SELECT ON public.munowatch_sync_logs TO authenticated;
GRANT ALL ON public.munowatch_sync_logs TO service_role;

ALTER TABLE public.munowatch_live_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.munowatch_sync_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read munowatch_live_channels" ON public.munowatch_live_channels;
CREATE POLICY "Public read munowatch_live_channels" ON public.munowatch_live_channels
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Admin read munowatch_sync_logs" ON public.munowatch_sync_logs;
CREATE POLICY "Admin read munowatch_sync_logs" ON public.munowatch_sync_logs
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
