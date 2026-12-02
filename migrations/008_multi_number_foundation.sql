-- Etapa 3.1: base de dados para três sessões WAHA independentes da FORP.
-- Esta migração NÃO cria sessões no WAHA, NÃO ativa números e NÃO envia mensagens.

CREATE TABLE IF NOT EXISTS connect_companies (
  id text PRIMARY KEY,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (id ~ '^[a-z0-9_]{2,64}$'),
  CHECK (length(trim(name)) BETWEEN 2 AND 160)
);

INSERT INTO connect_companies(id, name)
VALUES ('forp', 'FORP Segurança & Saúde do Trabalho')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE connect_numbers
  ADD COLUMN IF NOT EXISTS company_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'connect_numbers_company_id_fkey'
      AND conrelid = 'connect_numbers'::regclass
  ) THEN
    ALTER TABLE connect_numbers
      ADD CONSTRAINT connect_numbers_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES connect_companies(id)
      ON DELETE RESTRICT;
  END IF;
END $$;

-- Associa somente as três linhas oficiais. A sessão de teste permanece sem empresa.
UPDATE connect_numbers
SET company_id = 'forp'
WHERE id IN ('forp_01', 'forp_02', 'forp_03')
  AND company_id IS NULL;

CREATE TABLE IF NOT EXISTS connect_waha_sessions (
  number_id text PRIMARY KEY REFERENCES connect_numbers(id) ON DELETE RESTRICT,
  session_name text NOT NULL UNIQUE,
  expected_number text NOT NULL,
  profile_id text NOT NULL REFERENCES connect_profiles(number_id) ON DELETE RESTRICT,
  connection_enabled boolean NOT NULL DEFAULT false,
  automation_enabled boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'NOT_CONFIGURED',
  last_status_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (session_name ~ '^[a-z0-9_]{3,64}$'),
  CHECK (expected_number ~ '^[0-9]{8,15}$'),
  CHECK (status IN (
    'NOT_CONFIGURED', 'STOPPED', 'STARTING', 'SCAN_QR_CODE', 'WORKING',
    'FAILED', 'PASSKEY_REQUIRED', 'PASSKEY_CONFIRMATION_REQUIRED', 'UNKNOWN'
  )),
  CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z0-9_-]{1,64}$'),
  CHECK (NOT automation_enabled OR connection_enabled)
);

CREATE INDEX IF NOT EXISTS connect_waha_sessions_enabled_status
  ON connect_waha_sessions(connection_enabled, status);

-- O cadastro é criado desligado. ON CONFLICT DO NOTHING preserva alterações futuras.
INSERT INTO connect_waha_sessions (
  number_id, session_name, expected_number, profile_id,
  connection_enabled, automation_enabled, status
)
SELECT seed.number_id, seed.session_name, seed.expected_number, seed.profile_id,
       false, false, 'NOT_CONFIGURED'
FROM (VALUES
  ('forp_01', 'forp_braganca', '5511914622444', 'forp_01'),
  ('forp_02', 'forp_demais', '5535988850459', 'forp_02'),
  ('forp_03', 'forp_joanopolis', '5511999903346', 'forp_03')
) AS seed(number_id, session_name, expected_number, profile_id)
JOIN connect_numbers n
  ON n.id = seed.number_id
 AND n.display_number = seed.expected_number
JOIN connect_profiles p
  ON p.number_id = seed.profile_id
ON CONFLICT (number_id) DO NOTHING;

INSERT INTO connect_migrations(id)
VALUES ('008_multi_number_foundation')
ON CONFLICT (id) DO NOTHING;
