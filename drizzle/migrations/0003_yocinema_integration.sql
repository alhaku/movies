-- ============================================================================
-- MovieStream + YOCINEMA Complete PostgreSQL Initialization Migration
-- Safe to run on an empty Supabase database OR an existing MovieStream DB.
-- Preserves all MovieStream auth, RBAC, subscriptions, MarzPay payments,
-- watch history, watchlist, and Bunny Stream columns while adding full
-- YOCINEMA catalogue, seasons, episodes, sync history, error logs, and config.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. Roles & Helper Functions
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'app_role' AND n.nspname = 'public'
  ) THEN
    CREATE TYPE public.app_role AS ENUM ('admin', 'user');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  UNIQUE (user_id, role)
);

CREATE INDEX IF NOT EXISTS user_roles_user_id_idx ON public.user_roles (user_id);

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  );
$$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS profiles_email_idx ON public.profiles (email);

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, email)
  VALUES (
    NEW.id,
    coalesce(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''),
    coalesce(NEW.raw_user_meta_data->>'phone', ''),
    coalesce(NEW.email, '')
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'user')
  ON CONFLICT (user_id, role) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'admin') THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 1. Genres & Categories
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.genres (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.genres
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- ----------------------------------------------------------------------------
-- 2. Movies
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.movies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  release_year integer NOT NULL DEFAULT 2024,
  duration_minutes integer NOT NULL DEFAULT 90,
  age_rating text NOT NULL DEFAULT 'PG-13',
  rating numeric(3,1) NOT NULL DEFAULT 7.0,
  imdb_rating_count integer NOT NULL DEFAULT 0,
  country text NOT NULL DEFAULT '',
  vj_name text NOT NULL DEFAULT '',
  cast_members text[] NOT NULL DEFAULT '{}',
  cast_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  crew jsonb NOT NULL DEFAULT '{}'::jsonb,
  director text NOT NULL DEFAULT '',
  poster_url text NOT NULL DEFAULT '',
  backdrop_url text NOT NULL DEFAULT '',
  stills_url text NOT NULL DEFAULT '',
  trailer_url text NOT NULL DEFAULT '',
  qualities text[] NOT NULL DEFAULT '{480p,720p}',
  is_featured boolean NOT NULL DEFAULT false,
  view_count integer NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT true,
  yocinema_id text UNIQUE,
  yocinema_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.movies
  ADD COLUMN IF NOT EXISTS yocinema_id text,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vj_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS imdb_rating_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stills_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cast_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS crew jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS yocinema_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS movies_yocinema_id_uq
  ON public.movies (yocinema_id) WHERE yocinema_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS movies_published_created_idx
  ON public.movies (published, created_at DESC);
CREATE INDEX IF NOT EXISTS movies_vj_name_idx
  ON public.movies (vj_name) WHERE vj_name <> '';
CREATE INDEX IF NOT EXISTS movies_featured_idx
  ON public.movies (is_featured) WHERE is_featured = true;

DROP TRIGGER IF EXISTS movies_set_updated_at ON public.movies;
CREATE TRIGGER movies_set_updated_at
  BEFORE UPDATE ON public.movies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.movie_genres (
  movie_id uuid NOT NULL REFERENCES public.movies(id) ON DELETE CASCADE,
  genre_id uuid NOT NULL REFERENCES public.genres(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, genre_id)
);

CREATE INDEX IF NOT EXISTS movie_genres_genre_id_idx ON public.movie_genres (genre_id);

CREATE TABLE IF NOT EXISTS public.movie_categories (
  movie_id uuid NOT NULL REFERENCES public.movies(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, category_id)
);

CREATE INDEX IF NOT EXISTS movie_categories_category_id_idx ON public.movie_categories (category_id);

-- ----------------------------------------------------------------------------
-- 3. Series, Seasons & Episodes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  release_year integer NOT NULL DEFAULT 2024,
  age_rating text NOT NULL DEFAULT 'PG-13',
  rating numeric(3,1) NOT NULL DEFAULT 7.0,
  imdb_rating_count integer NOT NULL DEFAULT 0,
  genre text NOT NULL DEFAULT 'Drama',
  country text NOT NULL DEFAULT '',
  vj_name text NOT NULL DEFAULT '',
  cast_members text[] NOT NULL DEFAULT '{}',
  cast_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  crew jsonb NOT NULL DEFAULT '{}'::jsonb,
  poster_url text NOT NULL DEFAULT '',
  backdrop_url text NOT NULL DEFAULT '',
  trailer_url text NOT NULL DEFAULT '',
  is_featured boolean NOT NULL DEFAULT false,
  published boolean NOT NULL DEFAULT true,
  yocinema_id text UNIQUE,
  yocinema_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.series
  ADD COLUMN IF NOT EXISTS yocinema_id text,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vj_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS imdb_rating_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cast_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS crew jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS yocinema_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS series_yocinema_id_uq
  ON public.series (yocinema_id) WHERE yocinema_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS series_published_created_idx
  ON public.series (published, created_at DESC);

DROP TRIGGER IF EXISTS series_set_updated_at ON public.series;
CREATE TRIGGER series_set_updated_at
  BEFORE UPDATE ON public.series
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id uuid NOT NULL REFERENCES public.series(id) ON DELETE CASCADE,
  season_number integer NOT NULL CHECK (season_number >= 1),
  title text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  poster_url text NOT NULL DEFAULT '',
  release_year integer,
  yocinema_season_id text,
  yocinema_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, season_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS seasons_yocinema_season_id_uq
  ON public.seasons (yocinema_season_id) WHERE yocinema_season_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS seasons_series_id_idx
  ON public.seasons (series_id, season_number);

DROP TRIGGER IF EXISTS seasons_set_updated_at ON public.seasons;
CREATE TRIGGER seasons_set_updated_at
  BEFORE UPDATE ON public.seasons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.episodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id uuid NOT NULL REFERENCES public.series(id) ON DELETE CASCADE,
  season_id uuid REFERENCES public.seasons(id) ON DELETE SET NULL,
  season_number integer NOT NULL DEFAULT 1 CHECK (season_number >= 1),
  episode_number integer NOT NULL DEFAULT 1 CHECK (episode_number >= 1),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  duration_minutes integer NOT NULL DEFAULT 45,
  thumbnail_url text NOT NULL DEFAULT '',
  yocinema_episode_id text,
  yocinema_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, season_number, episode_number)
);

ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS season_id uuid REFERENCES public.seasons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS yocinema_episode_id text,
  ADD COLUMN IF NOT EXISTS yocinema_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS episodes_yocinema_episode_id_uq
  ON public.episodes (yocinema_episode_id) WHERE yocinema_episode_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS episodes_series_season_idx
  ON public.episodes (series_id, season_number, episode_number);
CREATE INDEX IF NOT EXISTS episodes_season_id_idx
  ON public.episodes (season_id);

DROP TRIGGER IF EXISTS episodes_set_updated_at ON public.episodes;
CREATE TRIGGER episodes_set_updated_at
  BEFORE UPDATE ON public.episodes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Media Sources (Bunny Stream + YOCINEMA + Direct URLs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.media_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid UNIQUE REFERENCES public.movies(id) ON DELETE CASCADE,
  episode_id uuid UNIQUE REFERENCES public.episodes(id) ON DELETE CASCADE,
  video_url text,
  video_path text,
  subtitle_url text,
  subtitle_label text DEFAULT 'English',
  bunny_video_id text,
  bunny_status text,
  bunny_encode_progress integer,
  bunny_thumbnail_url text,
  bunny_duration_seconds integer,
  yocinema_movie_id text,
  yocinema_season integer,
  yocinema_episode integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((movie_id IS NOT NULL) <> (episode_id IS NOT NULL))
);

ALTER TABLE public.media_sources
  ADD COLUMN IF NOT EXISTS bunny_video_id text,
  ADD COLUMN IF NOT EXISTS bunny_status text,
  ADD COLUMN IF NOT EXISTS bunny_encode_progress integer,
  ADD COLUMN IF NOT EXISTS bunny_thumbnail_url text,
  ADD COLUMN IF NOT EXISTS bunny_duration_seconds integer,
  ADD COLUMN IF NOT EXISTS yocinema_movie_id text,
  ADD COLUMN IF NOT EXISTS yocinema_season integer,
  ADD COLUMN IF NOT EXISTS yocinema_episode integer,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS media_sources_yocinema_movie_idx
  ON public.media_sources (yocinema_movie_id) WHERE yocinema_movie_id IS NOT NULL;

DROP TRIGGER IF EXISTS media_sources_set_updated_at ON public.media_sources;
CREATE TRIGGER media_sources_set_updated_at
  BEFORE UPDATE ON public.media_sources
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Subscription Plans, MarzPay Payments, Subscriptions, Previews & User Lists
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  price_ugx integer NOT NULL,
  duration_days integer NOT NULL,
  description text NOT NULL DEFAULT '',
  features text[] NOT NULL DEFAULT '{}',
  is_recommended boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0
);

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id),
  amount_ugx integer NOT NULL,
  phone text NOT NULL DEFAULT '',
  reference uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'marzpay',
  provider_uuid text,
  provider_reference text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'successful', 'failed')),
  failure_reason text,
  raw jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payments_user_created_idx ON public.payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_status_idx ON public.payments (status);
CREATE INDEX IF NOT EXISTS payments_provider_uuid_idx ON public.payments (provider_uuid) WHERE provider_uuid IS NOT NULL;

DROP TRIGGER IF EXISTS payments_set_updated_at ON public.payments;
CREATE TRIGGER payments_set_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id),
  payment_id uuid UNIQUE REFERENCES public.payments(id),
  plan_name text NOT NULL DEFAULT '',
  price_ugx integer NOT NULL DEFAULT 0,
  duration_days integer NOT NULL DEFAULT 0,
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS plan_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS price_ugx integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duration_days integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS subscriptions_user_expires_idx
  ON public.subscriptions (user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS public.free_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  content_key text NOT NULL,
  seconds_used integer NOT NULL DEFAULT 0,
  last_beat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, content_key)
);

CREATE TABLE IF NOT EXISTS public.watch_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  movie_id uuid REFERENCES public.movies(id) ON DELETE CASCADE,
  episode_id uuid REFERENCES public.episodes(id) ON DELETE CASCADE,
  position_seconds integer NOT NULL DEFAULT 0,
  duration_seconds integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((movie_id IS NOT NULL) <> (episode_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_history_movie_uq
  ON public.watch_history (user_id, movie_id) WHERE movie_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS watch_history_episode_uq
  ON public.watch_history (user_id, episode_id) WHERE episode_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS watch_history_user_updated_idx
  ON public.watch_history (user_id, updated_at DESC);

DROP TRIGGER IF EXISTS watch_history_set_updated_at ON public.watch_history;
CREATE TRIGGER watch_history_set_updated_at
  BEFORE UPDATE ON public.watch_history
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.watchlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  movie_id uuid NOT NULL REFERENCES public.movies(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, movie_id)
);

CREATE INDEX IF NOT EXISTS watchlist_user_created_idx
  ON public.watchlist (user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. YOCINEMA API Synchronization History, Error Logs & Configuration
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.yocinema_sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'success', 'partial', 'failed')),
  trigger_type text NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'scheduled')),
  movies_synced integer NOT NULL DEFAULT 0,
  series_synced integer NOT NULL DEFAULT 0,
  seasons_synced integer NOT NULL DEFAULT 0,
  episodes_synced integer NOT NULL DEFAULT 0,
  newly_added integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.yocinema_sync_logs
  ADD COLUMN IF NOT EXISTS seasons_synced integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS yocinema_sync_logs_started_idx
  ON public.yocinema_sync_logs (started_at DESC);
CREATE INDEX IF NOT EXISTS yocinema_sync_logs_status_idx
  ON public.yocinema_sync_logs (status);

CREATE TABLE IF NOT EXISTS public.yocinema_error_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sync_log_id uuid REFERENCES public.yocinema_sync_logs(id) ON DELETE SET NULL,
  endpoint text NOT NULL,
  http_status integer,
  error_code text,
  message text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS yocinema_error_logs_occurred_idx
  ON public.yocinema_error_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS yocinema_error_logs_sync_log_idx
  ON public.yocinema_error_logs (sync_log_id) WHERE sync_log_id IS NOT NULL;

-- Non-secret operational configuration (YOCINEMA_API_KEY stays strictly in env secrets)
CREATE TABLE IF NOT EXISTS public.yocinema_api_config (
  id text PRIMARY KEY DEFAULT 'default',
  provider text NOT NULL DEFAULT 'yocinema',
  base_url text NOT NULL DEFAULT 'https://api.yocinema.cc.cd/api/v1',
  sync_enabled boolean NOT NULL DEFAULT true,
  sync_interval_minutes integer NOT NULL DEFAULT 360 CHECK (sync_interval_minutes >= 15),
  default_audio_type text NOT NULL DEFAULT 'translated' CHECK (default_audio_type IN ('translated', 'original')),
  rate_limit_max integer,
  rate_limit_remaining integer,
  rate_limit_updated_at timestamptz,
  last_connected_at timestamptz,
  last_sync_at timestamptz,
  last_sync_status text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS yocinema_api_config_set_updated_at ON public.yocinema_api_config;
CREATE TRIGGER yocinema_api_config_set_updated_at
  BEFORE UPDATE ON public.yocinema_api_config
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Grants & Row Level Security (RLS)
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

GRANT SELECT ON public.genres, public.categories, public.movies, public.movie_genres,
  public.movie_categories, public.series, public.seasons, public.episodes TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.genres, public.categories, public.movies,
  public.movie_genres, public.movie_categories, public.series, public.seasons,
  public.episodes, public.media_sources TO authenticated;
GRANT SELECT ON public.media_sources TO authenticated;
GRANT ALL ON public.genres, public.categories, public.movies, public.movie_genres,
  public.movie_categories, public.series, public.seasons, public.episodes,
  public.media_sources TO service_role;

GRANT SELECT ON public.subscription_plans TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.subscription_plans TO authenticated;
GRANT ALL ON public.subscription_plans TO service_role;

GRANT SELECT ON public.payments, public.subscriptions, public.free_previews TO authenticated;
GRANT ALL ON public.payments, public.subscriptions, public.free_previews TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.watch_history TO authenticated;
GRANT ALL ON public.watch_history TO service_role;

GRANT SELECT, INSERT, DELETE ON public.watchlist TO authenticated;
GRANT ALL ON public.watchlist TO service_role;

GRANT SELECT ON public.yocinema_sync_logs, public.yocinema_error_logs, public.yocinema_api_config TO authenticated;
GRANT INSERT, UPDATE ON public.yocinema_api_config TO authenticated;
GRANT ALL ON public.yocinema_sync_logs, public.yocinema_error_logs, public.yocinema_api_config TO service_role;

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.genres ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movie_genres ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movie_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.free_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watch_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watchlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yocinema_sync_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yocinema_error_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.yocinema_api_config ENABLE ROW LEVEL SECURITY;

-- Policies (dropped first so re-runs on existing DBs stay safe)
DROP POLICY IF EXISTS "Users read own roles" ON public.user_roles;
CREATE POLICY "Users read own roles" ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins manage roles" ON public.user_roles;
CREATE POLICY "Admins manage roles" ON public.user_roles FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Read own profile or admin" ON public.profiles;
CREATE POLICY "Read own profile or admin" ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Update own profile" ON public.profiles;
CREATE POLICY "Update own profile" ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "Insert own profile" ON public.profiles;
CREATE POLICY "Insert own profile" ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "Public read genres" ON public.genres;
CREATE POLICY "Public read genres" ON public.genres FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Admin write genres" ON public.genres;
CREATE POLICY "Admin write genres" ON public.genres FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read categories" ON public.categories;
CREATE POLICY "Public read categories" ON public.categories FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Admin write categories" ON public.categories;
CREATE POLICY "Admin write categories" ON public.categories FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read movies" ON public.movies;
CREATE POLICY "Public read movies" ON public.movies FOR SELECT TO anon, authenticated
  USING (published OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admin write movies" ON public.movies;
CREATE POLICY "Admin write movies" ON public.movies FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read movie_genres" ON public.movie_genres;
CREATE POLICY "Public read movie_genres" ON public.movie_genres FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Admin write movie_genres" ON public.movie_genres;
CREATE POLICY "Admin write movie_genres" ON public.movie_genres FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read movie_categories" ON public.movie_categories;
CREATE POLICY "Public read movie_categories" ON public.movie_categories FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Admin write movie_categories" ON public.movie_categories;
CREATE POLICY "Admin write movie_categories" ON public.movie_categories FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read series" ON public.series;
CREATE POLICY "Public read series" ON public.series FOR SELECT TO anon, authenticated
  USING (published OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admin write series" ON public.series;
CREATE POLICY "Admin write series" ON public.series FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read seasons" ON public.seasons;
CREATE POLICY "Public read seasons" ON public.seasons FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.series s
      WHERE s.id = seasons.series_id AND (s.published OR public.has_role(auth.uid(), 'admin'))
    )
  );

DROP POLICY IF EXISTS "Admin write seasons" ON public.seasons;
CREATE POLICY "Admin write seasons" ON public.seasons FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read episodes" ON public.episodes;
CREATE POLICY "Public read episodes" ON public.episodes FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.series s
      WHERE s.id = episodes.series_id AND (s.published OR public.has_role(auth.uid(), 'admin'))
    )
  );

DROP POLICY IF EXISTS "Admin write episodes" ON public.episodes;
CREATE POLICY "Admin write episodes" ON public.episodes FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admin all media_sources" ON public.media_sources;
CREATE POLICY "Admin all media_sources" ON public.media_sources FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Public read plans" ON public.subscription_plans;
CREATE POLICY "Public read plans" ON public.subscription_plans FOR SELECT TO anon, authenticated
  USING (active OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admin write plans" ON public.subscription_plans;
CREATE POLICY "Admin write plans" ON public.subscription_plans FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Read own payments or admin" ON public.payments;
CREATE POLICY "Read own payments or admin" ON public.payments FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Read own subscriptions or admin" ON public.subscriptions;
CREATE POLICY "Read own subscriptions or admin" ON public.subscriptions FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Read own previews" ON public.free_previews;
CREATE POLICY "Read own previews" ON public.free_previews FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Own watch history" ON public.watch_history;
CREATE POLICY "Own watch history" ON public.watch_history FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Own watchlist" ON public.watchlist;
CREATE POLICY "Own watchlist" ON public.watchlist FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Admin read yocinema_sync_logs" ON public.yocinema_sync_logs;
CREATE POLICY "Admin read yocinema_sync_logs" ON public.yocinema_sync_logs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admin read yocinema_error_logs" ON public.yocinema_error_logs;
CREATE POLICY "Admin read yocinema_error_logs" ON public.yocinema_error_logs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admin manage yocinema_api_config" ON public.yocinema_api_config;
CREATE POLICY "Admin manage yocinema_api_config" ON public.yocinema_api_config FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- ----------------------------------------------------------------------------
-- 8. Storage Buckets & Policies (artwork / videos)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public) VALUES ('artwork', 'artwork', true) ON CONFLICT (id) DO NOTHING;
    INSERT INTO storage.buckets (id, name, public) VALUES ('videos', 'videos', false) ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS "Public read artwork" ON storage.objects;
    CREATE POLICY "Public read artwork" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'artwork');

    DROP POLICY IF EXISTS "Admin write artwork" ON storage.objects;
    CREATE POLICY "Admin write artwork" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'artwork' AND public.has_role(auth.uid(), 'admin'));

    DROP POLICY IF EXISTS "Admin update artwork" ON storage.objects;
    CREATE POLICY "Admin update artwork" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'artwork' AND public.has_role(auth.uid(), 'admin'));

    DROP POLICY IF EXISTS "Admin delete artwork" ON storage.objects;
    CREATE POLICY "Admin delete artwork" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'artwork' AND public.has_role(auth.uid(), 'admin'));

    DROP POLICY IF EXISTS "Admin read videos" ON storage.objects;
    CREATE POLICY "Admin read videos" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'videos' AND public.has_role(auth.uid(), 'admin'));

    DROP POLICY IF EXISTS "Admin write videos" ON storage.objects;
    CREATE POLICY "Admin write videos" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'videos' AND public.has_role(auth.uid(), 'admin'));

    DROP POLICY IF EXISTS "Admin update videos" ON storage.objects;
    CREATE POLICY "Admin update videos" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'videos' AND public.has_role(auth.uid(), 'admin'));

    DROP POLICY IF EXISTS "Admin delete videos" ON storage.objects;
    CREATE POLICY "Admin delete videos" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'videos' AND public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. Default Operational Seeds (Plans in UGX, Base Genres/Categories, API Config)
-- ----------------------------------------------------------------------------
INSERT INTO public.subscription_plans (code, name, price_ugx, duration_days, features, is_recommended, sort_order)
VALUES
  ('weekly',  'Weekly',  3000,   7,   '{"Access to the movie library","HD streaming where available","Valid for 7 days"}',  false, 1),
  ('monthly', 'Monthly', 12000,  30,  '{"Access to the movie library","HD streaming where available","Valid for 30 days"}', true,  2),
  ('yearly',  'Yearly',  100000, 365, '{"Access to the movie library","HD streaming where available","Valid for 365 days"}',false, 3)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.genres (name, slug)
VALUES
  ('Action', 'action'),
  ('Comedy', 'comedy'),
  ('Romance', 'romance'),
  ('Horror', 'horror'),
  ('Drama', 'drama'),
  ('Sci-Fi', 'sci-fi'),
  ('Thriller', 'thriller')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.categories (name, slug, description)
VALUES
  ('African Movies', 'african', 'Stories from across the continent'),
  ('Trending', 'trending', 'What everyone is watching right now'),
  ('Staff Picks', 'staff-picks', 'Hand-picked by the MovieStream team')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.yocinema_api_config (id, provider, base_url, sync_enabled, sync_interval_minutes, default_audio_type)
VALUES ('default', 'yocinema', 'https://api.yocinema.cc.cd/api/v1', true, 360, 'translated')
ON CONFLICT (id) DO NOTHING;
