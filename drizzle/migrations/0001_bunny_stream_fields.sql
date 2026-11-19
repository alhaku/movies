ALTER TABLE public.media_sources
  ADD COLUMN IF NOT EXISTS bunny_video_id text,
  ADD COLUMN IF NOT EXISTS bunny_status text,
  ADD COLUMN IF NOT EXISTS bunny_encode_progress integer,
  ADD COLUMN IF NOT EXISTS bunny_thumbnail_url text,
  ADD COLUMN IF NOT EXISTS bunny_duration_seconds integer;