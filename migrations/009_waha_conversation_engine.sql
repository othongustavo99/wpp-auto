-- Etapa 4.2: estados do atendimento WAHA e controle de ecos de mensagens enviadas.
-- Mantém os estados legados usados pela sessão de teste durante a transição.
DO $$
DECLARE constraint_row record;
BEGIN
  FOR constraint_row IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'connect_sessions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%state%'
  LOOP
    EXECUTE format('ALTER TABLE connect_sessions DROP CONSTRAINT %I', constraint_row.conname);
  END LOOP;
END $$;

ALTER TABLE connect_sessions
  ADD CONSTRAINT connect_sessions_state_allowed CHECK (state IN (
    'menu', 'reminded', 'handoff',
    'NEW', 'MENU_PENDING', 'UNIT_SELECTED', 'HUMAN_HANDOFF',
    'PAUSED', 'CLOSED', 'EXPIRED'
  ));

ALTER TABLE connect_sessions
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS connect_sessions_active_by_number
  ON connect_sessions(number_id, expires_at DESC);

-- Guarda apenas HMAC do ID de mensagens enviadas pelo bot para não confundir
-- o eco fromMe do próprio WAHA com intervenção manual da equipe.
CREATE TABLE IF NOT EXISTS connect_waha_outbound (
  event_hash text PRIMARY KEY,
  number_id text NOT NULL REFERENCES connect_numbers(id) ON DELETE CASCADE,
  contact_hash text NOT NULL,
  content_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS connect_waha_outbound_expiry
  ON connect_waha_outbound(expires_at);
CREATE INDEX IF NOT EXISTS connect_waha_outbound_content
  ON connect_waha_outbound(number_id, contact_hash, content_hash, created_at)
  WHERE content_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS connect_events_waha_pending
  ON connect_events(created_at)
  WHERE status='pending' AND number_id IN ('forp_01','forp_02','forp_03');

INSERT INTO connect_migrations(id)
VALUES ('009_waha_conversation_engine')
ON CONFLICT (id) DO NOTHING;
