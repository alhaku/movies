-- RiveStream Playback Provider Configuration & Safe TMDB ID Mapping
-- Additive migration: never replaces or drops existing tables, providers, or metadata.
-- Safe to run repeatedly (idempotent).

-- 1. Playback provider settings table (reusable across providers, seeded for RiveStream)
CREATE TABLE IF NOT EXISTS public.playback_provider_settings (
  provider_name text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  default_mode text NOT NULL DEFAULT 'standard'
    CHECK (default_mode IN ('standard', 'aggregator', 'torrent')),
  supported_content_types text[] NOT NULL DEFAULT ARRAY['movie', 'tv']::text[],
  movie_enabled boolean NOT NULL DEFAULT true,
  tv_enabled boolean NOT NULL DEFAULT true,
  downloads_enabled boolean NOT NULL DEFAULT false,
  base_url text NOT NULL DEFAULT 'https://www.rivestream.app',
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.playback_provider_settings (
  provider_name,
  enabled,
  default_mode,
  supported_content_types,
  movie_enabled,
  tv_enabled,
  downloads_enabled,
  base_url
)
VALUES (
  'rivestream',
  true,
  'standard',
  ARRAY['movie', 'tv']::text[],
  true,
  true,
  false,
  'https://www.rivestream.app'
)
ON CONFLICT (provider_name) DO NOTHING;

ALTER TABLE public.playback_provider_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.playback_provider_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.playback_provider_settings TO authenticated;
GRANT ALL ON TABLE public.playback_provider_settings TO service_role;

DROP POLICY IF EXISTS "Admins manage playback provider settings" ON public.playback_provider_settings;
CREATE POLICY "Admins manage playback provider settings"
  ON public.playback_provider_settings
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- 2. Additive TMDB ID columns on existing movies and series tables (never overwrites existing metadata)
ALTER TABLE public.movies
  ADD COLUMN IF NOT EXISTS tmdb_id integer NULL;

ALTER TABLE public.series
  ADD COLUMN IF NOT EXISTS tmdb_id integer NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'movies_tmdb_id_positive_chk'
  ) THEN
    ALTER TABLE public.movies
      ADD CONSTRAINT movies_tmdb_id_positive_chk CHECK (tmdb_id IS NULL OR tmdb_id > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'series_tmdb_id_positive_chk'
  ) THEN
    ALTER TABLE public.series
      ADD CONSTRAINT series_tmdb_id_positive_chk CHECK (tmdb_id IS NULL OR tmdb_id > 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_movies_tmdb_id
  ON public.movies (tmdb_id)
  WHERE tmdb_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_series_tmdb_id
  ON public.series (tmdb_id)
  WHERE tmdb_id IS NOT NULL;

-- 3. Manual review queue for ambiguous TMDB matches (prevents unsafe automatic overwrites)
CREATE TABLE IF NOT EXISTS public.tmdb_match_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  media_type text NOT NULL CHECK (media_type IN ('movie', 'tv')),
  record_id uuid NOT NULL,
  record_title text NOT NULL,
  record_year integer NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  selected_tmdb_id integer NULL CHECK (selected_tmdb_id IS NULL OR selected_tmdb_id > 0),
  candidates jsonb NOT NULL DEFAULT '[]'::jsonb,
  confidence numeric(5, 4) NULL,
  reviewed_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (media_type, record_id)
);

CREATE INDEX IF NOT EXISTS idx_tmdb_match_reviews_status
  ON public.tmdb_match_reviews (status, created_at DESC);

ALTER TABLE public.tmdb_match_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.tmdb_match_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tmdb_match_reviews TO authenticated;
GRANT ALL ON TABLE public.tmdb_match_reviews TO service_role;

DROP POLICY IF EXISTS "Admins manage tmdb match reviews" ON public.tmdb_match_reviews;
CREATE POLICY "Admins manage tmdb match reviews"
  ON public.tmdb_match_reviews
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
