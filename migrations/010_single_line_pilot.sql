-- Etapa 4.3: no máximo uma linha comercial em piloto na v1 FORP.
-- A trava é aplicada no banco, inclusive para concorrência entre instâncias do backend.
DO $$
BEGIN
  IF (SELECT count(*) FROM connect_waha_sessions WHERE automation_enabled IS TRUE) > 1 THEN
    RAISE EXCEPTION 'Mais de uma linha comercial já está habilitada; desative as linhas excedentes antes da migração 010.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS connect_waha_single_active_pilot
  ON connect_waha_sessions (automation_enabled)
  WHERE automation_enabled IS TRUE;

INSERT INTO connect_migrations(id)
VALUES ('010_single_line_pilot')
ON CONFLICT (id) DO NOTHING;
