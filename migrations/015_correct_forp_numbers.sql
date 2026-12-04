-- Etapa 6.0.1: corrigir a associação dos telefones antes do primeiro pareamento.
-- Mantém os IDs, perfis, unidades, nomes de sessões e todos os registros existentes.
-- Executada na transação de migrate(); não acessa o WAHA nem ativa linhas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM connect_migrations WHERE id='015_correct_forp_numbers') THEN
    RETURN;
  END IF;
  -- Serializar com o worker comercial e as alterações de ativação/autorização.
  PERFORM pg_advisory_xact_lock(40400302);
  PERFORM pg_advisory_xact_lock(40400303);
  -- Esta correção é exclusivamente pré-implantação. Qualquer estado inesperado
  -- interrompe a migração inteira, em vez de alterar identidades já em uso.
  IF (SELECT count(*) FROM connect_waha_sessions WHERE number_id IN ('forp_01','forp_02','forp_03')) <> 3
     OR EXISTS (SELECT 1 FROM connect_waha_sessions WHERE number_id IN ('forp_01','forp_02','forp_03')
                AND (connection_enabled OR automation_enabled OR status NOT IN ('STOPPED','NOT_CONFIGURED')))
     OR EXISTS (SELECT 1 FROM connect_pilot_authorizations WHERE number_id IN ('forp_01','forp_02','forp_03') AND revoked_at IS NULL)
     OR EXISTS (SELECT 1 FROM connect_numbers WHERE id IN ('forp_01','forp_02','forp_03') AND (enabled OR is_test OR company_id IS DISTINCT FROM 'forp'))
     OR EXISTS (SELECT 1 FROM connect_sessions WHERE number_id IN ('forp_01','forp_03'))
     OR EXISTS (SELECT 1 FROM connect_events WHERE number_id IN ('forp_01','forp_03') AND status IN ('pending','processing'))
  THEN
    RAISE EXCEPTION 'Migracao 015: linhas devem estar paradas, sem autorizacao ativa ou atendimento pendente; revise o cadastro antes de prosseguir.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('forp_01','forp_braganca','5511914622444','5511999903346'),
      ('forp_02','forp_demais','5535988850459','5535988850459'),
      ('forp_03','forp_joanopolis','5511999903346','5511914622444')
    ) AS expected(id,session_name,old_phone,new_phone)
    LEFT JOIN connect_numbers n ON n.id=expected.id
    LEFT JOIN connect_waha_sessions w ON w.number_id=expected.id
    WHERE n.id IS NULL OR w.number_id IS NULL
       OR w.session_name IS DISTINCT FROM expected.session_name
       OR w.profile_id IS DISTINCT FROM expected.id
       OR n.display_number IS DISTINCT FROM w.expected_number
       OR w.expected_number NOT IN (expected.old_phone,expected.new_phone)
       OR n.display_number IS NULL
  ) THEN
    RAISE EXCEPTION 'Migracao 015: cadastro inesperado; nenhuma associacao sera alterada.';
  END IF;
  UPDATE connect_numbers
  SET display_number=CASE id WHEN 'forp_01' THEN '5511999903346' WHEN 'forp_03' THEN '5511914622444' END
  WHERE id IN ('forp_01','forp_03');
  UPDATE connect_waha_sessions
  SET expected_number=CASE number_id WHEN 'forp_01' THEN '5511999903346' WHEN 'forp_03' THEN '5511914622444' END,
      updated_at=now()
  WHERE number_id IN ('forp_01','forp_03');
  INSERT INTO connect_migrations(id) VALUES ('015_correct_forp_numbers');
END $$;
