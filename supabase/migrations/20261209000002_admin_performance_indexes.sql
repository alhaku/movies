-- MovieStream / Movie Room — Admin Dashboard Performance Indexes
-- Idempotent PostgreSQL index migration covering hot admin pagination, filtering,
-- RBAC authorization, overview statistics, referrals, devices, and promo queries.
-- Safe to run multiple times; guards check table & column existence before creating indexes.

DO $$
BEGIN
  -- 1. Profiles: paginated user directory & 14-day overview signup counts
  IF to_regclass('public.profiles') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_profiles_created_at_desc ON public.profiles (created_at DESC)';
  END IF;

  -- 2. User Roles: fast admin RBAC checks (has_role) and role-filtered user pagination
  IF to_regclass('public.user_roles') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_user_roles_user_id_role ON public.user_roles (user_id, role)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_user_roles_role ON public.user_roles (role)';
  END IF;

  -- 3. Subscriptions: active subscription lookup per user, paginated subscriptions, overview stats
  IF to_regclass('public.subscriptions') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_subscriptions_user_expires_desc ON public.subscriptions (user_id, expires_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_subscriptions_expires_desc ON public.subscriptions (expires_at DESC)';
  END IF;

  -- 4. Payments: paginated transaction list, status filter, confirmed revenue rollup, ref search
  IF to_regclass('public.payments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_created_at_desc ON public.payments (created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_status_created_at_desc ON public.payments (status, created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_user_id_created_at_desc ON public.payments (user_id, created_at DESC)';
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'reference'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_reference ON public.payments (reference)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'provider_reference'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_provider_reference ON public.payments (provider_reference)';
    END IF;
  END IF;

  -- 5. Movies & Series: paginated admin catalog, status/featured filters, top viewed list
  IF to_regclass('public.movies') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_movies_created_at_desc ON public.movies (created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_movies_view_count_desc ON public.movies (view_count DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_movies_published_created_at_desc ON public.movies (published, created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_movies_featured_created_at_desc ON public.movies (is_featured, created_at DESC)';
  END IF;

  IF to_regclass('public.series') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_series_created_at_desc ON public.series (created_at DESC)';
  END IF;

  IF to_regclass('public.episodes') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_episodes_series_season_ep ON public.episodes (series_id, season_number, episode_number)';
  END IF;

  -- 6. Catalog Join Tables: page-scoped .in("movie_id", ...) & .in("episode_id", ...) lookups
  IF to_regclass('public.movie_genres') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_movie_genres_movie_id ON public.movie_genres (movie_id)';
  END IF;

  IF to_regclass('public.movie_categories') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_movie_categories_movie_id ON public.movie_categories (movie_id)';
  END IF;

  IF to_regclass('public.media_sources') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_media_sources_movie_id ON public.media_sources (movie_id) WHERE movie_id IS NOT NULL';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_media_sources_episode_id ON public.media_sources (episode_id) WHERE episode_id IS NOT NULL';
  END IF;

  -- 7. Referrals & Withdrawals: paginated transactions and payout queues
  IF to_regclass('public.referral_rewards') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_referral_rewards_created_at_desc ON public.referral_rewards (created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_referral_rewards_status_created_at_desc ON public.referral_rewards (status, created_at DESC)';
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'referral_rewards' AND column_name = 'referrer_user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_referral_rewards_referrer_user_id ON public.referral_rewards (referrer_user_id)';
    END IF;
  END IF;

  IF to_regclass('public.referral_withdrawals') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_referral_withdrawals_created_at_desc ON public.referral_withdrawals (created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_referral_withdrawals_status_created_at_desc ON public.referral_withdrawals (status, created_at DESC)';
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'referral_withdrawals' AND column_name = 'user_id'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_referral_withdrawals_user_id ON public.referral_withdrawals (user_id)';
    END IF;
  END IF;

  -- 8. User Devices: paginated device management & status filtering
  IF to_regclass('public.user_devices') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_user_devices_last_active_desc ON public.user_devices (last_active_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_user_devices_status_last_active_desc ON public.user_devices (status, last_active_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_user_devices_user_id ON public.user_devices (user_id)';
  END IF;

  -- 9. Promo Redemptions: fast stale promo expiry batch updates & dashboard queries
  IF to_regclass('public.promo_redemptions') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'promo_redemptions' AND column_name = 'access_expires_at'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_promo_redemptions_status_expires ON public.promo_redemptions (status, access_expires_at)';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'promo_redemptions' AND column_name = 'redeemed_at'
    ) THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_promo_redemptions_redeemed_at_desc ON public.promo_redemptions (redeemed_at DESC)';
    END IF;
  END IF;
END $$;
