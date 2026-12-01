-- ============================================================================
-- AUTH SECURITY MIGRATION: Atomic Account Lockouts & Security Event Indexes
-- ============================================================================
-- 1. Creates `public.auth_account_lockouts` for atomic, progressive temporary
--    lockouts (5 failed attempts -> 15m -> 30m -> 1h, automatic expiry).
-- 2. Creates row-locked SECURITY DEFINER RPCs for race-free concurrent enforcement:
--      - public.check_account_lockout(p_email, p_now)
--      - public.record_failed_login_attempt(p_email, p_user_id, p_ip_hint, p_user_agent, p_now)
--      - public.reset_account_lockout(p_email, p_user_id)
-- 3. Adds query indexes to existing `public.security_audit_events` for admin
--    Security Events monitoring without duplicating existing auth/audit tables.
-- ============================================================================

-- 1. Account lockout tracking table (strictly server/service_role only)
CREATE TABLE IF NOT EXISTS public.auth_account_lockouts (
  email_normalized TEXT PRIMARY KEY,
  user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  lockout_level INTEGER NOT NULL DEFAULT 0 CHECK (lockout_level >= 0),
  locked_until TIMESTAMPTZ NULL,
  last_failed_at TIMESTAMPTZ NULL,
  last_locked_at TIMESTAMPTZ NULL,
  last_ip_hint TEXT NOT NULL DEFAULT '',
  last_user_agent TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_account_lockouts_locked_until
  ON public.auth_account_lockouts (locked_until DESC)
  WHERE locked_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_auth_account_lockouts_user_id
  ON public.auth_account_lockouts (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_auth_account_lockouts_updated_at
  ON public.auth_account_lockouts (updated_at DESC);

ALTER TABLE public.auth_account_lockouts ENABLE ROW LEVEL SECURITY;

-- Zero client/public access; strictly accessible via service_role on the server
REVOKE ALL ON public.auth_account_lockouts FROM PUBLIC, anon, authenticated;

-- 2a. Atomic lockout status check (auto-expires expired temporary lockouts)
CREATE OR REPLACE FUNCTION public.check_account_lockout(
  p_email TEXT,
  p_now TIMESTAMPTZ DEFAULT now()
)
RETURNS TABLE (
  is_locked BOOLEAN,
  failed_attempts INTEGER,
  lockout_level INTEGER,
  locked_until TIMESTAMPTZ,
  remaining_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_row public.auth_account_lockouts%ROWTYPE;
BEGIN
  IF v_email = '' THEN
    RETURN QUERY SELECT FALSE, 0, 0, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  SELECT * INTO v_row
  FROM public.auth_account_lockouts
  WHERE email_normalized = v_email;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, 0, 0, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > p_now THEN
    RETURN QUERY SELECT
      TRUE,
      v_row.failed_attempts,
      v_row.lockout_level,
      v_row.locked_until,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - p_now)))::INTEGER);
    RETURN;
  END IF;

  -- Lockout has expired automatically (never permanent)
  RETURN QUERY SELECT
    FALSE,
    CASE
      WHEN v_row.locked_until IS NOT NULL AND v_row.locked_until <= p_now THEN 0
      WHEN v_row.last_failed_at IS NOT NULL AND v_row.last_failed_at < (p_now - INTERVAL '24 hours') THEN 0
      ELSE v_row.failed_attempts
    END,
    CASE
      WHEN v_row.last_failed_at IS NOT NULL AND v_row.last_failed_at < (p_now - INTERVAL '24 hours') THEN 0
      ELSE v_row.lockout_level
    END,
    NULL::TIMESTAMPTZ,
    0;
END;
$$;

-- 2b. Atomic failed login attempt recorder with row-level locking (SELECT ... FOR UPDATE)
-- Prevents concurrent requests from bypassing the 5-attempt threshold.
-- Progressive lockout tiers: 15m (level 1) -> 30m (level 2) -> 60m (level 3+).
CREATE OR REPLACE FUNCTION public.record_failed_login_attempt(
  p_email TEXT,
  p_user_id UUID DEFAULT NULL,
  p_ip_hint TEXT DEFAULT '',
  p_user_agent TEXT DEFAULT '',
  p_now TIMESTAMPTZ DEFAULT now(),
  p_max_attempts INTEGER DEFAULT 5,
  p_base_lockout_seconds INTEGER DEFAULT 900
)
RETURNS TABLE (
  is_locked BOOLEAN,
  newly_locked BOOLEAN,
  failed_attempts INTEGER,
  lockout_level INTEGER,
  locked_until TIMESTAMPTZ,
  remaining_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_max INTEGER := GREATEST(1, COALESCE(p_max_attempts, 5));
  v_base INTEGER := GREATEST(60, COALESCE(p_base_lockout_seconds, 900));
  v_row public.auth_account_lockouts%ROWTYPE;
  v_attempts INTEGER;
  v_level INTEGER;
  v_locked_until TIMESTAMPTZ;
  v_newly_locked BOOLEAN := FALSE;
  v_duration_seconds INTEGER := 0;
BEGIN
  IF v_email = '' THEN
    RETURN QUERY SELECT FALSE, FALSE, 0, 0, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  -- Upsert initial row atomically, then acquire exclusive row lock for concurrent safety
  INSERT INTO public.auth_account_lockouts (
    email_normalized,
    user_id,
    failed_attempts,
    lockout_level,
    locked_until,
    last_failed_at,
    last_ip_hint,
    last_user_agent,
    updated_at
  )
  VALUES (
    v_email,
    p_user_id,
    0,
    0,
    NULL,
    NULL,
    left(COALESCE(p_ip_hint, ''), 64),
    left(COALESCE(p_user_agent, ''), 200),
    p_now
  )
  ON CONFLICT (email_normalized) DO NOTHING;

  SELECT * INTO v_row
  FROM public.auth_account_lockouts
  WHERE email_normalized = v_email
  FOR UPDATE;

  -- If already inside an active temporary lockout, keep it locked without resetting
  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > p_now THEN
    UPDATE public.auth_account_lockouts
    SET
      user_id = COALESCE(p_user_id, user_id),
      last_failed_at = p_now,
      last_ip_hint = left(COALESCE(p_ip_hint, ''), 64),
      last_user_agent = left(COALESCE(p_user_agent, ''), 200),
      updated_at = p_now
    WHERE email_normalized = v_email;

    RETURN QUERY SELECT
      TRUE,
      FALSE,
      v_row.failed_attempts,
      v_row.lockout_level,
      v_row.locked_until,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - p_now)))::INTEGER);
    RETURN;
  END IF;

  v_attempts := v_row.failed_attempts;
  v_level := v_row.lockout_level;
  v_locked_until := NULL;

  -- Decay stale failure/lockout history after 24 hours of quiet
  IF v_row.last_failed_at IS NOT NULL AND v_row.last_failed_at < (p_now - INTERVAL '24 hours') THEN
    v_attempts := 0;
    v_level := 0;
  ELSIF v_row.locked_until IS NOT NULL AND v_row.locked_until <= p_now THEN
    -- Previous temporary lockout expired within 24h: reset attempt counter, preserve level for progressive escalation
    v_attempts := 0;
  END IF;

  v_attempts := v_attempts + 1;

  IF v_attempts >= v_max THEN
    v_level := LEAST(v_level + 1, 3);
    -- Progressive lockout durations: 15m (1x), 30m (2x), 60m (4x)
    IF v_level = 1 THEN
      v_duration_seconds := v_base;
    ELSIF v_level = 2 THEN
      v_duration_seconds := v_base * 2;
    ELSE
      v_duration_seconds := v_base * 4;
    END IF;
    v_locked_until := p_now + make_interval(secs => v_duration_seconds);
    v_newly_locked := TRUE;
  END IF;

  UPDATE public.auth_account_lockouts
  SET
    user_id = COALESCE(p_user_id, user_id),
    failed_attempts = v_attempts,
    lockout_level = v_level,
    locked_until = v_locked_until,
    last_failed_at = p_now,
    last_locked_at = CASE WHEN v_newly_locked THEN p_now ELSE last_locked_at END,
    last_ip_hint = left(COALESCE(p_ip_hint, ''), 64),
    last_user_agent = left(COALESCE(p_user_agent, ''), 200),
    updated_at = p_now
  WHERE email_normalized = v_email;

  RETURN QUERY SELECT
    (v_locked_until IS NOT NULL AND v_locked_until > p_now),
    v_newly_locked,
    v_attempts,
    v_level,
    v_locked_until,
    CASE
      WHEN v_locked_until IS NOT NULL AND v_locked_until > p_now
        THEN GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_locked_until - p_now)))::INTEGER)
      ELSE 0
    END;
END;
$$;

-- 2c. Atomic reset after successful login or explicit admin unlock
CREATE OR REPLACE FUNCTION public.reset_account_lockout(
  p_email TEXT,
  p_user_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF v_email = '' THEN
    RETURN;
  END IF;

  UPDATE public.auth_account_lockouts
  SET
    user_id = COALESCE(p_user_id, user_id),
    failed_attempts = 0,
    lockout_level = 0,
    locked_until = NULL,
    updated_at = now()
  WHERE email_normalized = v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.check_account_lockout(TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_failed_login_attempt(TEXT, UUID, TEXT, TEXT, TIMESTAMPTZ, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_account_lockout(TEXT, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.check_account_lockout(TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_failed_login_attempt(TEXT, UUID, TEXT, TEXT, TIMESTAMPTZ, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_account_lockout(TEXT, UUID) TO service_role;

-- 3. Additional monitoring indexes on existing `public.security_audit_events`
CREATE INDEX IF NOT EXISTS idx_security_audit_events_ip_hint
  ON public.security_audit_events (ip_hint, created_at DESC)
  WHERE ip_hint <> '';

CREATE INDEX IF NOT EXISTS idx_security_audit_events_identifier_hint
  ON public.security_audit_events (identifier_hint, created_at DESC)
  WHERE identifier_hint <> '';

CREATE INDEX IF NOT EXISTS idx_security_audit_events_severity
  ON public.security_audit_events (severity, created_at DESC);
