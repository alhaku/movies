-- MovieStream Performance Indexes (Idempotent Reference Script)
-- Run in Supabase SQL Editor to accelerate homepage sorting, genre/category joins, and search queries.
-- Safe to run multiple times (uses IF NOT EXISTS).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Fast homepage & catalog sorting for published movies
CREATE INDEX IF NOT EXISTS movies_published_rating_idx
  ON public.movies (published, rating DESC, created_at DESC)
  WHERE published = true;

CREATE INDEX IF NOT EXISTS movies_published_views_idx
  ON public.movies (published, view_count DESC)
  WHERE published = true;

CREATE INDEX IF NOT EXISTS movies_published_year_created_idx
  ON public.movies (published, release_year DESC, created_at DESC)
  WHERE published = true;

CREATE INDEX IF NOT EXISTS movies_slug_published_idx
  ON public.movies (slug)
  WHERE published = true;

-- Trigram indexes for fast ILIKE search on titles, directors, and VJ names
CREATE INDEX IF NOT EXISTS movies_title_trgm_idx
  ON public.movies USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS movies_vj_name_trgm_idx
  ON public.movies USING gin (vj_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS series_title_trgm_idx
  ON public.series USING gin (title gin_trgm_ops);

-- Composite join indexes for genre & category filtering
CREATE INDEX IF NOT EXISTS movie_genres_movie_genre_idx
  ON public.movie_genres (movie_id, genre_id);

CREATE INDEX IF NOT EXISTS movie_categories_movie_cat_idx
  ON public.movie_categories (movie_id, category_id);

-- Fast media source lookups for playback & downloads
CREATE INDEX IF NOT EXISTS media_sources_movie_id_idx
  ON public.media_sources (movie_id)
  WHERE movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS media_sources_episode_id_idx
  ON public.media_sources (episode_id)
  WHERE episode_id IS NOT NULL;

-- Fast watch history & subscription verification lookups
CREATE INDEX IF NOT EXISTS watch_history_user_movie_updated_idx
  ON public.watch_history (user_id, updated_at DESC)
  WHERE movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS subscriptions_active_lookup_idx
  ON public.subscriptions (user_id, status, expires_at DESC);
