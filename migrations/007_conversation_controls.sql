-- Persist the configurable number of invalid menu attempts without retaining message content.
ALTER TABLE connect_sessions ADD COLUMN IF NOT EXISTS attempts smallint NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'connect_sessions_attempts_nonnegative'
  ) THEN
    ALTER TABLE connect_sessions
      ADD CONSTRAINT connect_sessions_attempts_nonnegative CHECK (attempts >= 0);
  END IF;
END $$;
