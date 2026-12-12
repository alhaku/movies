-- Dual API Catalogue System: Persist each user's chosen catalogue provider on public.profiles
-- Allowed values: 'translated' (SoftWatch) | 'non_translated' (YOCINEMA) | NULL (not yet chosen)

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS content_preference text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'profiles_content_preference_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_content_preference_check
      CHECK (
        content_preference IS NULL
        OR content_preference IN ('translated', 'non_translated')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_content_preference
  ON public.profiles (content_preference);

GRANT UPDATE (content_preference) ON TABLE public.profiles TO authenticated;
