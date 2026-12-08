-- ============================================================================
-- Video Streaming Performance & Supabase Storage Optimization Migration
-- ============================================================================
-- 1. Configures the private `videos` bucket with explicit streaming MIME types
--    and large file support while preserving strict private access (no public
--    bucket enumeration; playback always uses short-lived authorized signed URLs).
-- 2. Configures the `artwork` bucket with image MIME types for fast CDN caching.
-- 3. Adds covering indexes on `media_sources` and `watch_history` to eliminate
--    table scans during high-concurrency playback authorization requests.

-- 1. Ensure `videos` private bucket is properly configured for MP4/HLS streaming
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'videos',
  'videos',
  false,
  5368709120, -- 5 GiB max video upload
  ARRAY[
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/x-m4v',
    'application/vnd.apple.mpegurl',
    'application/x-mpegURL',
    'text/vtt'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), 5368709120),
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Ensure `artwork` bucket allows fast-cached poster/backdrop image formats
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'artwork',
  'artwork',
  false,
  20971520, -- 20 MiB max artwork upload
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/avif'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), 20971520),
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. Lock down storage.objects on `videos` bucket: only admins can upload/modify/delete;
--    viewers stream strictly via backend-authorized signed URLs (never direct anon reads).
DROP POLICY IF EXISTS "Admins manage videos bucket" ON storage.objects;
CREATE POLICY "Admins manage videos bucket"
  ON storage.objects
  FOR ALL
  TO authenticated
  USING (bucket_id = 'videos' AND public.has_role(auth.uid(), 'admin'))
  WITH CHECK (bucket_id = 'videos' AND public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins manage artwork bucket" ON storage.objects;
CREATE POLICY "Admins manage artwork bucket"
  ON storage.objects
  FOR ALL
  TO authenticated
  USING (bucket_id = 'artwork' AND public.has_role(auth.uid(), 'admin'))
  WITH CHECK (bucket_id = 'artwork' AND public.has_role(auth.uid(), 'admin'));

-- 4. High-concurrency playback authorization & resume indexes
CREATE INDEX IF NOT EXISTS idx_media_sources_movie_id
  ON public.media_sources (movie_id)
  WHERE movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_media_sources_episode_id
  ON public.media_sources (episode_id)
  WHERE episode_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_watch_history_user_movie
  ON public.watch_history (user_id, movie_id)
  WHERE movie_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_watch_history_user_episode
  ON public.watch_history (user_id, episode_id)
  WHERE episode_id IS NOT NULL;
