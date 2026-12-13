-- Dedicated Bunny Stream Mirror mapping table for fast HLS playback of translated movies & episodes.
-- Maps external catalog IDs (SoftWatch / MunoWatch movie or episode IDs) to videos stored in the
-- separate BUNNY_MIRROR_* Bunny Stream library without altering the primary BUNNY_STREAM_* library.

CREATE TABLE IF NOT EXISTS public.bunny_stream_mirrors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('movie', 'episode')),
  title text NOT NULL,
  series_title text NULL,
  season_number integer NULL,
  episode_number integer NULL,
  vj_name text NULL,
  poster_url text NULL,
  bunny_library_id text NOT NULL,
  bunny_video_id text NOT NULL,
  bunny_cdn_hostname text NULL,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('queued', 'processing', 'transcoding', 'ready', 'failed')),
  encode_progress integer NOT NULL DEFAULT 0,
  duration_seconds integer NULL,
  available_resolutions text NULL,
  source_url_host text NULL,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (external_id, media_type)
);

CREATE INDEX IF NOT EXISTS bunny_stream_mirrors_status_idx
  ON public.bunny_stream_mirrors (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS bunny_stream_mirrors_video_idx
  ON public.bunny_stream_mirrors (bunny_library_id, bunny_video_id);

ALTER TABLE public.bunny_stream_mirrors ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.bunny_stream_mirrors FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.bunny_stream_mirrors TO service_role;
