ALTER TABLE public.subscriptions ADD COLUMN cancelled_at timestamptz;
ALTER TABLE public.subscriptions ADD COLUMN plan_name text NOT NULL DEFAULT '';
ALTER TABLE public.subscriptions ADD COLUMN price_ugx integer NOT NULL DEFAULT 0;
ALTER TABLE public.subscriptions ADD COLUMN duration_days integer NOT NULL DEFAULT 0;
UPDATE public.subscriptions s SET plan_name = p.name, price_ugx = p.price_ugx, duration_days = p.duration_days FROM public.subscription_plans p WHERE p.id = s.plan_id;
ALTER TABLE public.subscription_plans ADD COLUMN description text NOT NULL DEFAULT '';

CREATE TABLE public.free_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  content_key text NOT NULL,
  seconds_used integer NOT NULL DEFAULT 0,
  last_beat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, content_key)
);
GRANT SELECT ON public.free_previews TO authenticated;
GRANT ALL ON public.free_previews TO service_role;
ALTER TABLE public.free_previews ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own previews" ON public.free_previews FOR SELECT TO authenticated USING (user_id = auth.uid());