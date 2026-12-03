-- Etapa 4.5: registro auditável de autorização escrita por linha.
-- Não cria sessões WAHA, não gera QR, não conecta números e não ativa automação.

CREATE TABLE IF NOT EXISTS connect_pilot_authorizations (
  id bigserial PRIMARY KEY,
  number_id text NOT NULL REFERENCES connect_waha_sessions(number_id) ON DELETE RESTRICT,
  approval_reference text NOT NULL,
  approver_role text NOT NULL,
  document_date date NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by text NOT NULL DEFAULT 'admin',
  revoked_at timestamptz,
  revoked_reason text,
  CHECK (approval_reference ~ '^[A-Za-z0-9][A-Za-z0-9._/#-]{2,79}$'),
  CHECK (length(trim(approver_role)) BETWEEN 2 AND 80),
  CHECK (recorded_by = 'admin'),
  CHECK (revoked_reason IS NULL OR length(trim(revoked_reason)) BETWEEN 5 AND 240),
  CHECK ((revoked_at IS NULL AND revoked_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_reason IS NOT NULL))
);

-- Uma autorização ativa por linha. Registros revogados permanecem como histórico.
CREATE UNIQUE INDEX IF NOT EXISTS connect_pilot_authorizations_one_active
  ON connect_pilot_authorizations(number_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS connect_pilot_authorizations_history
  ON connect_pilot_authorizations(number_id, recorded_at DESC);

INSERT INTO connect_migrations(id)
VALUES ('011_pilot_authorizations')
ON CONFLICT (id) DO NOTHING;
