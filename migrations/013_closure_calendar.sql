-- Full-day, inclusive calendar exceptions; no change to weekly schedules.
CREATE TABLE IF NOT EXISTS connect_closures (
  id bigserial PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 100),
  scope text NOT NULL CHECK (scope IN ('all','sp','mg','braganca','joanopolis','cambui','monte_verde','camanducaia')),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  message text NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 700),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connect_closures_active_dates ON connect_closures(starts_on, ends_on) WHERE enabled;
-- One unsolicited closure reminder per hashed contact, branch and local day.
-- No message content or raw phone number is stored here.
CREATE TABLE IF NOT EXISTS connect_closure_notices (
  number_id text NOT NULL REFERENCES connect_numbers(id),
  contact_hash text NOT NULL,
  branch_id text NOT NULL REFERENCES connect_branches(id),
  notice_day date NOT NULL,
  PRIMARY KEY(number_id, contact_hash, branch_id, notice_day)
);
CREATE INDEX IF NOT EXISTS connect_closure_notices_day ON connect_closure_notices(notice_day);
INSERT INTO connect_migrations(id) VALUES ('013_closure_calendar') ON CONFLICT (id) DO NOTHING;
