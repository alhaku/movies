-- Direct CDN Streaming Integration Migration
-- Preserves all existing movies, episodes, media_sources, auth, subscriptions, payments, and RLS policies.
-- Safe and idempotent to run multiple times.

-- 1. Extend public.movies with direct CDN playback metadata & stable external movie ID
ALTER TABLE public.movies
  ADD COLUMN IF NOT EXISTS external_movie_id text,
  ADD COLUMN IF NOT EXISTS playback_url text,
  ADD COLUMN IF NOT EXISTS playback_provider text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS playback_fallback_urls text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS playback_url_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS playback_url_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS playback_url_last_error text,
  ADD COLUMN IF NOT EXISTS playback_cdn_domain text;

-- Backfill external_movie_id from existing munowatch_id when present
UPDATE public.movies
SET external_movie_id = munowatch_id
WHERE external_movie_id IS NULL
  AND munowatch_id IS NOT NULL
  AND length(trim(munowatch_id)) > 0;

CREATE INDEX IF NOT EXISTS idx_movies_external_movie_id
  ON public.movies (external_movie_id)
  WHERE external_movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_movies_playback_url_status
  ON public.movies (playback_url_status);

CREATE INDEX IF NOT EXISTS idx_movies_playback_cdn_domain
  ON public.movies (playback_cdn_domain)
  WHERE playback_cdn_domain IS NOT NULL;

-- 2. Extend public.media_sources with direct CDN playback URL, fallbacks, and verification metadata
ALTER TABLE public.media_sources
  ADD COLUMN IF NOT EXISTS playback_url text,
  ADD COLUMN IF NOT EXISTS fallback_urls text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS url_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS last_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS cdn_domain text;

CREATE INDEX IF NOT EXISTS idx_media_sources_url_status
  ON public.media_sources (url_status);

CREATE INDEX IF NOT EXISTS idx_media_sources_cdn_domain
  ON public.media_sources (cdn_domain)
  WHERE cdn_domain IS NOT NULL;

-- 3. Import history and audit log table for movieslinks.txt imports
CREATE TABLE IF NOT EXISTS public.streaming_import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  triggered_by uuid,
  triggered_by_email text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'completed',
  total_lines integer NOT NULL DEFAULT 0,
  parsed_records integer NOT NULL DEFAULT 0,
  matched_count integer NOT NULL DEFAULT 0,
  updated_count integer NOT NULL DEFAULT 0,
  skipped_verified_count integer NOT NULL DEFAULT 0,
  duplicate_count integer NOT NULL DEFAULT 0,
  missing_url_count integer NOT NULL DEFAULT 0,
  preview_url_count integer NOT NULL DEFAULT 0,
  invalid_url_count integer NOT NULL DEFAULT 0,
  title_mismatch_count integer NOT NULL DEFAULT 0,
  domain_distribution jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  mismatch_samples jsonb NOT NULL DEFAULT '[]'::jsonb,
  duplicate_samples jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_streaming_import_runs_created_at
  ON public.streaming_import_runs (created_at DESC);

-- 4. Parsed streaming link entries & verification registry
CREATE TABLE IF NOT EXISTS public.streaming_link_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_movie_id text NOT NULL,
  movie_id uuid REFERENCES public.movies(id) ON DELETE SET NULL,
  episode_id uuid REFERENCES public.episodes(id) ON DELETE SET NULL,
  file_title text NOT NULL DEFAULT '',
  db_title text,
  vj_name text NOT NULL DEFAULT '',
  category_name text NOT NULL DEFAULT '',
  raw_url text NOT NULL DEFAULT '',
  playback_url text,
  alternative_urls text[] NOT NULL DEFAULT '{}'::text[],
  url_kind text NOT NULL DEFAULT 'missing',
  cdn_domain text,
  verification_status text NOT NULL DEFAULT 'unverified',
  http_status integer,
  accepts_ranges boolean,
  content_type text,
  last_verified_at timestamptz,
  last_error text,
  is_duplicate boolean NOT NULL DEFAULT false,
  title_mismatch boolean NOT NULL DEFAULT false,
  source_file text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT streaming_link_entries_external_movie_id_unique UNIQUE (external_movie_id)
);

CREATE INDEX IF NOT EXISTS idx_streaming_link_entries_movie_id
  ON public.streaming_link_entries (movie_id)
  WHERE movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_streaming_link_entries_url_kind
  ON public.streaming_link_entries (url_kind);

CREATE INDEX IF NOT EXISTS idx_streaming_link_entries_verification_status
  ON public.streaming_link_entries (verification_status);

CREATE INDEX IF NOT EXISTS idx_streaming_link_entries_cdn_domain
  ON public.streaming_link_entries (cdn_domain)
  WHERE cdn_domain IS NOT NULL;

-- 5. Real-time playback failure reports submitted by web/mobile players
CREATE TABLE IF NOT EXISTS public.playback_failure_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid REFERENCES public.movies(id) ON DELETE SET NULL,
  episode_id uuid REFERENCES public.episodes(id) ON DELETE SET NULL,
  external_movie_id text,
  title text NOT NULL DEFAULT '',
  playback_url text NOT NULL DEFAULT '',
  cdn_domain text,
  provider text NOT NULL DEFAULT 'direct',
  error_code text NOT NULL DEFAULT 'unknown',
  error_message text NOT NULL DEFAULT '',
  http_status integer,
  network_type text NOT NULL DEFAULT 'unknown',
  platform text NOT NULL DEFAULT 'web',
  position_seconds integer NOT NULL DEFAULT 0,
  user_id uuid,
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_playback_failure_reports_created_at
  ON public.playback_failure_reports (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_playback_failure_reports_movie_id
  ON public.playback_failure_reports (movie_id)
  WHERE movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_playback_failure_reports_resolved
  ON public.playback_failure_reports (resolved, created_at DESC);

-- 6. Strict RLS: Admin/service-role access only (never expose raw CDN links or failure telemetry publicly)
ALTER TABLE public.streaming_import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.streaming_link_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playback_failure_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage streaming_import_runs" ON public.streaming_import_runs;
CREATE POLICY "Admins manage streaming_import_runs"
  ON public.streaming_import_runs
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins manage streaming_link_entries" ON public.streaming_link_entries;
CREATE POLICY "Admins manage streaming_link_entries"
  ON public.streaming_link_entries
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins manage playback_failure_reports" ON public.playback_failure_reports;
CREATE POLICY "Admins manage playback_failure_reports"
  ON public.playback_failure_reports
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
