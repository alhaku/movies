-- Delete all movies, series, episodes, media sources, and external movie API sync data
-- (Munowatch, YoCinema, Direct Link MP4, etc.) while preserving user accounts, roles,
-- subscriptions, plans, payments, promo codes, referrals, devices, and site settings.

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'playback_failure_reports',
    'streaming_import_runs',
    'movie_streaming_sources',
    'munowatch_channels',
    'munowatch_sync_logs',
    'yocinema_sync_logs',
    'watch_history',
    'watchlist',
    'media_sources',
    'movie_genres',
    'movie_categories',
    'episodes',
    'series',
    'movies'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I', tbl);
    END IF;
  END LOOP;
END $$;
