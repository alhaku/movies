-- ============================================================================
-- Phase 1 Security Migration: Comprehensive RLS, Least-Privilege Policies,
-- RPC Hardening, and Immutable Admin Audit Logging
-- ============================================================================
-- Idempotent migration safe to apply via Supabase CLI (`supabase db push`)
-- or directly in the Supabase SQL Editor.

-- ----------------------------------------------------------------------------
-- 1. Harden public.has_role() against cross-user role enumeration
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    -- Allow checking own role, internal/service-role calls (auth.uid() IS NULL),
    -- or calls made by an existing admin. Deny arbitrary cross-user enumeration.
    WHEN auth.uid() IS NULL OR _user_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role = 'admin'
    ) THEN EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = _user_id AND role = _role
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

-- Prevent direct execution of auth trigger function by clients
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'handle_new_user'
  ) THEN
    REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Immutable Admin Audit Log Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL,
  actor_email text NOT NULL DEFAULT '',
  action text NOT NULL,
  target_type text NOT NULL DEFAULT '',
  target_id text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_hint text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  aal text NOT NULL DEFAULT 'aal1',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor
  ON public.admin_audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action
  ON public.admin_audit_logs (action, created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.admin_audit_logs TO authenticated;
GRANT SELECT, INSERT ON TABLE public.admin_audit_logs TO service_role;

DROP POLICY IF EXISTS "Admins read admin audit logs" ON public.admin_audit_logs;
CREATE POLICY "Admins read admin audit logs"
  ON public.admin_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.prevent_admin_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only and cannot be modified or deleted';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_admin_audit_log_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_admin_audit_log_mutation ON public.admin_audit_logs;
CREATE TRIGGER trg_prevent_admin_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_admin_audit_log_mutation();

-- ----------------------------------------------------------------------------
-- 3. Lock Down User Roles, Profiles, Subscriptions, Payments & Free Previews
--    (Users can NEVER modify their own roles, subscriptions, or payment status)
-- ----------------------------------------------------------------------------

-- public.user_roles: read-own / admin-read only; zero direct client mutations
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_roles TO authenticated;
GRANT ALL ON TABLE public.user_roles TO service_role;

DROP POLICY IF EXISTS "Users read own roles" ON public.user_roles;
DROP POLICY IF EXISTS "Admins manage roles" ON public.user_roles;
DROP POLICY IF EXISTS "Admins read all roles" ON public.user_roles;

CREATE POLICY "Users read own roles"
  ON public.user_roles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Admins read all roles"
  ON public.user_roles
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- public.profiles: users read/update own safe fields only; no client deletes or inserts
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, DELETE ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE SELECT, UPDATE ON TABLE public.profiles FROM anon;
GRANT SELECT, UPDATE (full_name, phone, avatar_url, updated_at) ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins read all profiles" ON public.profiles;

CREATE POLICY "Users read own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

CREATE POLICY "Users update own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Admins read all profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- public.subscriptions: strictly server-managed mutations; users read own only
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.subscriptions FROM PUBLIC, anon, authenticated;
REVOKE SELECT ON TABLE public.subscriptions FROM anon;
GRANT SELECT ON TABLE public.subscriptions TO authenticated;
GRANT ALL ON TABLE public.subscriptions TO service_role;

DROP POLICY IF EXISTS "Users read own subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Admins read subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Admins manage subscriptions" ON public.subscriptions;

CREATE POLICY "Users read own subscriptions"
  ON public.subscriptions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Admins read subscriptions"
  ON public.subscriptions
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- public.payments: strictly server-managed mutations; users read own only
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.payments FROM PUBLIC, anon, authenticated;
REVOKE SELECT ON TABLE public.payments FROM anon;
GRANT SELECT ON TABLE public.payments TO authenticated;
GRANT ALL ON TABLE public.payments TO service_role;

DROP POLICY IF EXISTS "Users read own payments" ON public.payments;
DROP POLICY IF EXISTS "Admins read payments" ON public.payments;

CREATE POLICY "Users read own payments"
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Admins read payments"
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- public.free_previews: strictly server-managed mutations; users read own only
DO $$
BEGIN
  IF to_regclass('public.free_previews') IS NOT NULL THEN
    ALTER TABLE public.free_previews ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.free_previews FROM PUBLIC, anon, authenticated;
    REVOKE SELECT ON TABLE public.free_previews FROM anon;
    GRANT SELECT ON TABLE public.free_previews TO authenticated;
    GRANT ALL ON TABLE public.free_previews TO service_role;

    DROP POLICY IF EXISTS "Users read own free previews" ON public.free_previews;
    DROP POLICY IF EXISTS "Admins read free previews" ON public.free_previews;

    CREATE POLICY "Users read own free previews"
      ON public.free_previews
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id);

    CREATE POLICY "Admins read free previews"
      ON public.free_previews
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- public.subscription_plans: public read active only; mutations server-only
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.subscription_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_plans TO anon, authenticated;
GRANT ALL ON TABLE public.subscription_plans TO service_role;

DROP POLICY IF EXISTS "Public read plans" ON public.subscription_plans;
DROP POLICY IF EXISTS "Admins manage plans" ON public.subscription_plans;
CREATE POLICY "Public read plans"
  ON public.subscription_plans
  FOR SELECT
  USING (active = true OR public.has_role(auth.uid(), 'admin'));

-- ----------------------------------------------------------------------------
-- 4. Watch History & Watchlist: strictly scoped to own user_id
-- ----------------------------------------------------------------------------
ALTER TABLE public.watch_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.watch_history FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.watch_history TO authenticated;
GRANT ALL ON TABLE public.watch_history TO service_role;

DROP POLICY IF EXISTS "Users own watch history" ON public.watch_history;
CREATE POLICY "Users own watch history"
  ON public.watch_history
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

ALTER TABLE public.watchlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.watchlist FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.watchlist TO authenticated;
GRANT ALL ON TABLE public.watchlist TO service_role;

DROP POLICY IF EXISTS "Users own watchlist" ON public.watchlist;
CREATE POLICY "Users own watchlist"
  ON public.watchlist
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 5. Catalog & Media Sources: tighten unpublished episodes & protect media URLs
-- ----------------------------------------------------------------------------
ALTER TABLE public.episodes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read episodes" ON public.episodes;
CREATE POLICY "Public read episodes"
  ON public.episodes
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.series s
      WHERE s.id = episodes.series_id AND s.published = true
    )
    OR public.has_role(auth.uid(), 'admin')
  );

DO $$
BEGIN
  IF to_regclass('public.seasons') IS NOT NULL THEN
    ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public read seasons" ON public.seasons;
    CREATE POLICY "Public read seasons"
      ON public.seasons
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.series s
          WHERE s.id = seasons.series_id AND s.published = true
        )
        OR public.has_role(auth.uid(), 'admin')
      );
  END IF;
END $$;

-- media_sources contains upstream video links/keys; never readable by anon or regular users
ALTER TABLE public.media_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.media_sources FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.media_sources FROM authenticated;
GRANT SELECT ON TABLE public.media_sources TO authenticated;
GRANT ALL ON TABLE public.media_sources TO service_role;

DROP POLICY IF EXISTS "Admins manage media_sources" ON public.media_sources;
DROP POLICY IF EXISTS "Admins read media_sources" ON public.media_sources;
CREATE POLICY "Admins read media_sources"
  ON public.media_sources
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- ----------------------------------------------------------------------------
-- 6. Device Security Tables (Previously Missing RLS!)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.device_settings') IS NOT NULL THEN
    ALTER TABLE public.device_settings ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.device_settings FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.device_settings TO authenticated;
    GRANT ALL ON TABLE public.device_settings TO service_role;

    DROP POLICY IF EXISTS "Authenticated read device settings" ON public.device_settings;
    CREATE POLICY "Authenticated read device settings"
      ON public.device_settings
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;

  IF to_regclass('public.user_devices') IS NOT NULL THEN
    ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.user_devices FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.user_devices TO authenticated;
    GRANT ALL ON TABLE public.user_devices TO service_role;

    DROP POLICY IF EXISTS "Users read own devices" ON public.user_devices;
    DROP POLICY IF EXISTS "Admins read all devices" ON public.user_devices;

    CREATE POLICY "Users read own devices"
      ON public.user_devices
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id);

    CREATE POLICY "Admins read all devices"
      ON public.user_devices
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.device_events') IS NOT NULL THEN
    ALTER TABLE public.device_events ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.device_events FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.device_events TO authenticated;
    GRANT ALL ON TABLE public.device_events TO service_role;

    DROP POLICY IF EXISTS "Admins read device events" ON public.device_events;
    CREATE POLICY "Admins read device events"
      ON public.device_events
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. Android App Release & Download Telemetry Tables (Previously Missing RLS!)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.android_app_releases') IS NOT NULL THEN
    ALTER TABLE public.android_app_releases ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.android_app_releases FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.android_app_releases TO anon, authenticated;
    GRANT ALL ON TABLE public.android_app_releases TO service_role;

    DROP POLICY IF EXISTS "Public read published android releases" ON public.android_app_releases;
    CREATE POLICY "Public read published android releases"
      ON public.android_app_releases
      FOR SELECT
      USING (is_published = true OR public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.android_apk_downloads') IS NOT NULL THEN
    ALTER TABLE public.android_apk_downloads ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.android_apk_downloads FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.android_apk_downloads TO authenticated;
    GRANT ALL ON TABLE public.android_apk_downloads TO service_role;

    DROP POLICY IF EXISTS "Admins read apk downloads" ON public.android_apk_downloads;
    CREATE POLICY "Admins read apk downloads"
      ON public.android_apk_downloads
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Referral Program Tables (Least-Privilege Policies + Revoke Client Writes)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.referral_settings') IS NOT NULL THEN
    ALTER TABLE public.referral_settings ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.referral_settings FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.referral_settings TO authenticated;
    GRANT ALL ON TABLE public.referral_settings TO service_role;

    DROP POLICY IF EXISTS "Authenticated read referral settings" ON public.referral_settings;
    CREATE POLICY "Authenticated read referral settings"
      ON public.referral_settings
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;

  IF to_regclass('public.referral_codes') IS NOT NULL THEN
    ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.referral_codes FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.referral_codes TO authenticated;
    GRANT ALL ON TABLE public.referral_codes TO service_role;

    DROP POLICY IF EXISTS "Users read own referral code" ON public.referral_codes;
    CREATE POLICY "Users read own referral code"
      ON public.referral_codes
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.referrals') IS NOT NULL THEN
    ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.referrals FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.referrals TO authenticated;
    GRANT ALL ON TABLE public.referrals TO service_role;

    DROP POLICY IF EXISTS "Users read own referrals" ON public.referrals;
    CREATE POLICY "Users read own referrals"
      ON public.referrals
      FOR SELECT
      TO authenticated
      USING (
        auth.uid() = referrer_user_id
        OR auth.uid() = referred_user_id
        OR public.has_role(auth.uid(), 'admin')
      );
  END IF;

  IF to_regclass('public.referral_rewards') IS NOT NULL THEN
    ALTER TABLE public.referral_rewards ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.referral_rewards FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.referral_rewards TO authenticated;
    GRANT ALL ON TABLE public.referral_rewards TO service_role;

    DROP POLICY IF EXISTS "Users read own referral rewards" ON public.referral_rewards;
    CREATE POLICY "Users read own referral rewards"
      ON public.referral_rewards
      FOR SELECT
      TO authenticated
      USING (auth.uid() = referrer_user_id OR public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.referral_withdrawals') IS NOT NULL THEN
    ALTER TABLE public.referral_withdrawals ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.referral_withdrawals FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.referral_withdrawals TO authenticated;
    GRANT ALL ON TABLE public.referral_withdrawals TO service_role;

    DROP POLICY IF EXISTS "Users read own referral withdrawals" ON public.referral_withdrawals;
    CREATE POLICY "Users read own referral withdrawals"
      ON public.referral_withdrawals
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.referral_audit_logs') IS NOT NULL THEN
    ALTER TABLE public.referral_audit_logs ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.referral_audit_logs FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.referral_audit_logs TO authenticated;
    GRANT ALL ON TABLE public.referral_audit_logs TO service_role;

    DROP POLICY IF EXISTS "Admins read referral audit logs" ON public.referral_audit_logs;
    CREATE POLICY "Admins read referral audit logs"
      ON public.referral_audit_logs
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. Promo Code Tables (Least-Privilege Policies + Revoke Client Writes)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.promo_codes') IS NOT NULL THEN
    ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.promo_codes FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.promo_codes TO authenticated;
    GRANT ALL ON TABLE public.promo_codes TO service_role;

    DROP POLICY IF EXISTS "Admins read promo codes" ON public.promo_codes;
    CREATE POLICY "Admins read promo codes"
      ON public.promo_codes
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.promo_code_redemptions') IS NOT NULL THEN
    ALTER TABLE public.promo_code_redemptions ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.promo_code_redemptions FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.promo_code_redemptions TO authenticated;
    GRANT ALL ON TABLE public.promo_code_redemptions TO service_role;

    DROP POLICY IF EXISTS "Users read own promo redemptions" ON public.promo_code_redemptions;
    CREATE POLICY "Users read own promo redemptions"
      ON public.promo_code_redemptions
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.promo_redemption_attempts') IS NOT NULL THEN
    ALTER TABLE public.promo_redemption_attempts ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.promo_redemption_attempts FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.promo_redemption_attempts TO authenticated;
    GRANT ALL ON TABLE public.promo_redemption_attempts TO service_role;

    DROP POLICY IF EXISTS "Admins read promo attempts" ON public.promo_redemption_attempts;
    CREATE POLICY "Admins read promo attempts"
      ON public.promo_redemption_attempts
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.user_promo_onboarding') IS NOT NULL THEN
    ALTER TABLE public.user_promo_onboarding ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.user_promo_onboarding FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.user_promo_onboarding TO authenticated;
    GRANT ALL ON TABLE public.user_promo_onboarding TO service_role;

    DROP POLICY IF EXISTS "Users read own promo onboarding" ON public.user_promo_onboarding;
    CREATE POLICY "Users read own promo onboarding"
      ON public.user_promo_onboarding
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 10. Provider Sync Log & Metadata Tables
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.yocinema_sync_logs') IS NOT NULL THEN
    ALTER TABLE public.yocinema_sync_logs ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.yocinema_sync_logs FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.yocinema_sync_logs TO authenticated;
    GRANT ALL ON TABLE public.yocinema_sync_logs TO service_role;

    DROP POLICY IF EXISTS "Admins read yocinema sync logs" ON public.yocinema_sync_logs;
    CREATE POLICY "Admins read yocinema sync logs"
      ON public.yocinema_sync_logs
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.munowatch_sync_logs') IS NOT NULL THEN
    ALTER TABLE public.munowatch_sync_logs ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.munowatch_sync_logs FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.munowatch_sync_logs TO authenticated;
    GRANT ALL ON TABLE public.munowatch_sync_logs TO service_role;

    DROP POLICY IF EXISTS "Admins read munowatch sync logs" ON public.munowatch_sync_logs;
    CREATE POLICY "Admins read munowatch sync logs"
      ON public.munowatch_sync_logs
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.munowatch_vjs') IS NOT NULL THEN
    ALTER TABLE public.munowatch_vjs ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.munowatch_vjs FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.munowatch_vjs TO anon, authenticated;
    GRANT ALL ON TABLE public.munowatch_vjs TO service_role;

    DROP POLICY IF EXISTS "Public read munowatch vjs" ON public.munowatch_vjs;
    CREATE POLICY "Public read munowatch vjs"
      ON public.munowatch_vjs
      FOR SELECT
      USING (true);
  END IF;

  IF to_regclass('public.munowatch_sections') IS NOT NULL THEN
    ALTER TABLE public.munowatch_sections ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.munowatch_sections FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.munowatch_sections TO anon, authenticated;
    GRANT ALL ON TABLE public.munowatch_sections TO service_role;

    DROP POLICY IF EXISTS "Public read munowatch sections" ON public.munowatch_sections;
    CREATE POLICY "Public read munowatch sections"
      ON public.munowatch_sections
      FOR SELECT
      USING (true);
  END IF;

  IF to_regclass('public.munowatch_channels') IS NOT NULL THEN
    ALTER TABLE public.munowatch_channels ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.munowatch_channels FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.munowatch_channels TO authenticated;
    GRANT ALL ON TABLE public.munowatch_channels TO service_role;

    DROP POLICY IF EXISTS "Admins read munowatch channels" ON public.munowatch_channels;
    CREATE POLICY "Admins read munowatch channels"
      ON public.munowatch_channels
      FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
