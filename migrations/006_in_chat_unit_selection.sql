CREATE TABLE IF NOT EXISTS connect_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'connect_branches'
      AND column_name = 'destination_phone'
  ) THEN
    EXECUTE 'UPDATE connect_branches SET destination_phone = NULL WHERE destination_phone IS NOT NULL';
  END IF;
END $$;
WITH first_run AS (
  INSERT INTO connect_migrations(id) VALUES ('006_in_chat_unit_selection')
  ON CONFLICT DO NOTHING
  RETURNING id
)
UPDATE connect_profiles AS p
SET settings = jsonb_set(
  p.settings,
  '{messages}',
  COALESCE(p.settings->'messages', '{}'::jsonb) || jsonb_build_object(
    'menuOpen', CASE
      WHEN p.settings->'messages'->>'menuOpen' = 'Olá! Seja bem-vindo à FORP Segurança & Saúde do Trabalho. Para encaminhar você diretamente ao WhatsApp da unidade desejada, selecione uma das opções abaixo.'
        THEN 'Olá! Seja bem-vindo(a) ao atendimento regional da FORP Segurança & Saúde do Trabalho. Este número atende Cambuí, Monte Verde e Camanducaia. Selecione a unidade relacionada ao seu atendimento. Você continuará nesta mesma conversa.'
      ELSE COALESCE(p.settings->'messages'->>'menuOpen', 'Olá! Seja bem-vindo(a) ao atendimento regional da FORP Segurança & Saúde do Trabalho. Este número atende Cambuí, Monte Verde e Camanducaia. Selecione a unidade relacionada ao seu atendimento. Você continuará nesta mesma conversa.')
    END,
    'menuClosed', CASE
      WHEN p.settings->'messages'->>'menuClosed' = 'Olá! Seja bem-vindo à FORP Segurança & Saúde do Trabalho. No momento, estamos fora do expediente ({horario}). Selecione a unidade desejada para adiantar seu atendimento.'
        THEN 'Olá! Seja bem-vindo(a) ao atendimento regional da FORP Segurança & Saúde do Trabalho. Este número atende Cambuí, Monte Verde e Camanducaia. No momento, estamos fora do expediente ({horario}). Selecione a unidade relacionada ao seu atendimento. Você continuará nesta mesma conversa.'
      ELSE COALESCE(p.settings->'messages'->>'menuClosed', 'Olá! Seja bem-vindo(a) ao atendimento regional da FORP Segurança & Saúde do Trabalho. Este número atende Cambuí, Monte Verde e Camanducaia. No momento, estamos fora do expediente ({horario}). Selecione a unidade relacionada ao seu atendimento. Você continuará nesta mesma conversa.')
    END,
    'selectedOpen', CASE
      WHEN p.settings->'messages'->>'selectedOpen' = 'Você selecionou a unidade FORP — {unidade}.'
        THEN 'Perfeito! Você está falando com o atendimento da FORP referente à unidade {unidade}. Seu atendimento continuará por este mesmo WhatsApp. Nossa equipe dará continuidade assim que possível.'
      ELSE COALESCE(p.settings->'messages'->>'selectedOpen', 'Perfeito! Você está falando com o atendimento da FORP referente à unidade {unidade}. Seu atendimento continuará por este mesmo WhatsApp. Nossa equipe dará continuidade assim que possível.')
    END,
    'selectedClosed', CASE
      WHEN p.settings->'messages'->>'selectedClosed' = 'Você selecionou a unidade FORP — {unidade}. No momento, estamos fora do expediente ({horario}).'
        THEN 'Perfeito! Você está falando com o atendimento da FORP referente à unidade {unidade}. Seu atendimento continuará por este mesmo WhatsApp. No momento, estamos fora do expediente ({horario}) e retornaremos no próximo horário de atendimento.'
      ELSE COALESCE(p.settings->'messages'->>'selectedClosed', 'Perfeito! Você está falando com o atendimento da FORP referente à unidade {unidade}. Seu atendimento continuará por este mesmo WhatsApp. No momento, estamos fora do expediente ({horario}) e retornaremos no próximo horário de atendimento.')
    END
  ),
  true
)
WHERE EXISTS (SELECT 1 FROM first_run);
