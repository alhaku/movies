-- Enforce strict zero-duplicate guarantees on public.bunny_stream_mirrors
-- so no movie or episode can ever be uploaded twice across concurrent workers or restarts.

ALTER TABLE public.bunny_stream_mirrors
  ADD COLUMN IF NOT EXISTS dedupe_key text NULL,
  ADD COLUMN IF NOT EXISTS source_url_hash text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS bunny_stream_mirrors_dedupe_key_uidx
  ON public.bunny_stream_mirrors (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS bunny_stream_mirrors_source_hash_uidx
  ON public.bunny_stream_mirrors (source_url_hash)
  WHERE source_url_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS bunny_stream_mirrors_lib_video_uidx
  ON public.bunny_stream_mirrors (bunny_library_id, bunny_video_id)
  WHERE bunny_video_id NOT LIKE 'pending:%';
