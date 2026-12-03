# 40Hz Connect — Etapa 3.1: fundação do cadastro multi-número

## Objetivo

Preparar o PostgreSQL para representar três sessões WAHA independentes da FORP e vincular cada número ao seu próprio perfil e empresa, preservando `connect_test`.

**Esta etapa não cria sessões no WAHA, não solicita QR Code, não conecta números comerciais e não ativa automação.** Os três registros comerciais são criados com `connection_enabled=false`, `automation_enabled=false` e `status='NOT_CONFIGURED'`.

## Base utilizada

- Projeto 40Hz Connect v0.12.1 / Fase 12.1.
- Inclui as alterações da Etapa 2.1 que adicionam diagnóstico WAHA somente leitura.
- Engine NOWEB e sessão de teste continuam sem alteração nesta etapa.

## Arquivos para substituir/adicionar

Substitua:

- `src/persistence.js`
- `test/persistence.test.js`

Adicione:

- `migrations/008_multi_number_foundation.sql`
- `src/waha-registry.js`
- `test/waha-registry.test.js`

Não copie `.git`, `node_modules`, `.env` ou variáveis do Railway.

## O que a migração cria

1. Tabela `connect_companies`, com o cadastro inicial da FORP.
2. Coluna `company_id` em `connect_numbers`, vinculando somente `forp_01`, `forp_02` e `forp_03` à empresa FORP. A sessão `waha_test` continua separada.
3. Tabela `connect_waha_sessions`, com o vínculo número → sessão WAHA → perfil.
4. Registros iniciais:
   - `forp_braganca` → `5511914622444` → `forp_01`.
   - `forp_demais` → `5535988850459` → `forp_02`.
   - `forp_joanopolis` → `5511999903346` → `forp_03`.
5. Flags de conexão e automação começam desligadas.

A migração é idempotente e preserva registros já existentes. Não exclui tabelas, mensagens, filas, conversas nem arquivos do volume WAHA.

## Aplicação no Windows / VS Code

1. Faça backup do projeto e confirme que o Git está limpo ou que as alterações anteriores estão commitadas.
2. Extraia o ZIP.
3. Copie os arquivos respeitando os caminhos acima.
4. No terminal, execute:

```powershell
npm test
```

Resultado esperado para esta base:

```text
# tests 75
# pass 74
# fail 0
# skipped 1
```

O teste ignorado é o teste opt-in com PostgreSQL real; ele exige um banco de teste separado em `TEST_DATABASE_URL`.

**Não faça deploy se qualquer teste falhar.**

## Deploy

Depois dos testes locais aprovados:

```powershell
git add migrations/008_multi_number_foundation.sql src/persistence.js src/waha-registry.js test/persistence.test.js test/waha-registry.test.js
git commit -m "Etapa 3.1 - Fundacao do cadastro multi-sessao FORP"
git push
```

O Railway fará deploy do `wpp-auto`. No boot, a aplicação executará a migração 008 dentro da transação já utilizada pelo migrador.

## Validação após deploy

No Railway → Postgres → Query, execute somente estas consultas de leitura:

```sql
SELECT id, name, active FROM connect_companies ORDER BY id;

SELECT
  n.id AS number_id,
  n.display_number,
  n.company_id,
  s.session_name,
  s.profile_id,
  s.connection_enabled,
  s.automation_enabled,
  s.status
FROM connect_numbers n
LEFT JOIN connect_waha_sessions s ON s.number_id = n.id
WHERE n.id IN ('forp_01', 'forp_02', 'forp_03')
ORDER BY n.id;
```

Esperado: exatamente três mapeamentos, com aliases `forp_braganca`, `forp_demais` e `forp_joanopolis`; todas as flags `false`; status `NOT_CONFIGURED`.

Não execute `UPDATE`, `DELETE`, `DROP`, nem crie as sessões manualmente no WAHA nesta etapa.

## Critério de conclusão

- Deploy do `wpp-auto` concluído sem erro.
- Consultas mostram as três associações corretas.
- Sessão de teste `connect_test` permanece funcionando.
- As três sessões comerciais permanecem desligadas.

A próxima subetapa irá adicionar o gerenciador WAHA de múltiplas sessões, ainda sem liberar respostas automáticas comerciais.
