-- Connection history contains only technical state transitions. It never stores
-- pairing codes, QR data, phone numbers, message content or WhatsApp identifiers.
CREATE TABLE IF NOT EXISTS connect_waha_session_events (
  id bigserial PRIMARY KEY,
  number_id text NOT NULL REFERENCES connect_waha_sessions(number_id) ON DELETE CASCADE,
  previous_status text,
  status text NOT NULL CHECK (status IN (
    'NOT_CONFIGURED','STOPPED','STARTING','SCAN_QR_CODE','WORKING',
    'FAILED','PASSKEY_REQUIRED','PASSKEY_CONFIRMATION_REQUIRED','UNKNOWN'
  )),
  source text NOT NULL CHECK (source IN ('webhook','monitor','admin','connect','reconnect','pairing')),
  error_code text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS connect_waha_session_events_recent
  ON connect_waha_session_events(number_id, occurred_at DESC, id DESC);
