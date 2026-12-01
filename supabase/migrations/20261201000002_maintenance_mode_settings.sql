-- Movie Stream Admin-Controlled Maintenance Mode Settings
-- Persistent singleton application settings record with strict Row-Level Security.
-- Safe to run repeatedly (idempotent) and never modifies existing user, movie, payment, or admin tables.

CREATE TABLE IF NOT EXISTS public.app_settings (
  id text PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  maintenance_enabled boolean NOT NULL DEFAULT false,
  maintenance_title text NOT NULL DEFAULT 'We’ll Be Back Soon!',
  maintenance_message text NOT NULL DEFAULT 'We’re currently performing scheduled maintenance to improve your streaming experience. We’ll be back shortly with an even better Movie Stream.',
  maintenance_announcement text NOT NULL DEFAULT '',
  maintenance_end_time timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.app_settings (
  id,
  maintenance_enabled,
  maintenance_title,
  maintenance_message,
  maintenance_announcement,
  maintenance_end_time
)
VALUES (
  'global',
  false,
  'We’ll Be Back Soon!',
  'We’re currently performing scheduled maintenance to improve your streaming experience. We’ll be back shortly with an even better Movie Stream.',
  '',
  NULL
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Lock down direct client access: never expose updated_by or internal settings to anonymous/regular users.
-- Public maintenance status is served exclusively via server endpoints (/api/maintenance/status).
REVOKE ALL ON TABLE public.app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.app_settings TO authenticated;
GRANT ALL ON TABLE public.app_settings TO service_role;

DROP POLICY IF EXISTS "Admins manage app settings" ON public.app_settings;
CREATE POLICY "Admins manage app settings"
  ON public.app_settings
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
