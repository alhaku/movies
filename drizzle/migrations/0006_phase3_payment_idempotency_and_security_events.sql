-- ============================================================================
-- PHASE 3 & 4 MIGRATION: Payment Idempotency & Structured Security Audit Events
-- ============================================================================
-- 1. Enforces unique transaction references on payments & unique payment_id on subscriptions
-- 2. Creates `public.payment_webhook_events` for durable webhook replay/idempotency protection
-- 3. Creates append-only `public.security_audit_events` for server-side security monitoring
-- ============================================================================

-- 1. Unique transaction reference & one-subscription-per-payment idempotency guards
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reference_unique
  ON public.payments (reference)
  WHERE reference IS NOT NULL AND reference <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_payment_id_unique
  ON public.subscriptions (payment_id)
  WHERE payment_id IS NOT NULL;

-- 2. Durable webhook event idempotency table (strictly server/service_role only)
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL,
  payment_reference TEXT NOT NULL DEFAULT '',
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payment_webhook_events_provider_key_unique UNIQUE (provider, event_key)
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_received_at
  ON public.payment_webhook_events (received_at DESC);

ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.payment_webhook_events FROM PUBLIC, anon, authenticated;

-- 3. Append-only structured security monitoring table (admin-read, service_role-insert)
CREATE TABLE IF NOT EXISTS public.security_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warn',
  actor_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  identifier_hint TEXT NOT NULL DEFAULT '',
  ip_hint TEXT NOT NULL DEFAULT '',
  request_path TEXT NOT NULL DEFAULT '',
  status_code INTEGER NULL,
  reason TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_events_created_at
  ON public.security_audit_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_events_event_type
  ON public.security_audit_events (event_type, created_at DESC);

ALTER TABLE public.security_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.security_audit_events FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.security_audit_events FROM authenticated;
REVOKE UPDATE, DELETE ON public.security_audit_events FROM service_role;
GRANT SELECT ON public.security_audit_events TO authenticated;

DROP POLICY IF EXISTS "Admins read security audit events" ON public.security_audit_events;
CREATE POLICY "Admins read security audit events"
  ON public.security_audit_events
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.prevent_security_audit_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'security_audit_events is append-only and cannot be modified or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_security_audit_event_mutation ON public.security_audit_events;
CREATE TRIGGER trg_prevent_security_audit_event_mutation
  BEFORE UPDATE OR DELETE ON public.security_audit_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_security_audit_event_mutation();
