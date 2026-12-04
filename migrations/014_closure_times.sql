-- Preserve every existing full-day exception; no change to session or profile data.
ALTER TABLE connect_closures ADD COLUMN IF NOT EXISTS start_time text NOT NULL DEFAULT '00:00' CHECK (start_time ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE connect_closures ADD COLUMN IF NOT EXISTS end_time text NOT NULL DEFAULT '24:00' CHECK (end_time ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' OR end_time = '24:00');
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'connect_closures'::regclass AND conname = 'connect_closures_valid_time_window') THEN
  ALTER TABLE connect_closures ADD CONSTRAINT connect_closures_valid_time_window CHECK (ends_on > starts_on OR start_time < end_time);
 END IF;
END $$;
INSERT INTO connect_migrations(id) VALUES ('014_closure_times') ON CONFLICT (id) DO NOTHING;
