# 40Hz Connect — Etapa 6.0.1
## Correção dos números oficiais antes do pareamento

Base: Etapa 5.5, árvore main do GitHub `150451ec074e7f05b3ec64499df0b515fabd403c`. Todos os hashes dos arquivos modificados já existentes conferem com o GitHub.

### Cadastro correto

| Unidade | WhatsApp | ID | Sessão WAHA |
|---|---|---|---|
| Bragança Paulista | (11) 99990-3346 | forp_01 | forp_braganca |
| Demais localidades | (35) 98885-0459 | forp_02 | forp_demais |
| Joanópolis | (11) 91462-2444 | forp_03 | forp_joanopolis |

O número regional permanece o mesmo já confirmado no documento. O cadastro central, a referência legada, o painel, o formulário de autorização, o README e os testes foram ajustados. A migração 015 corrige `display_number` e `expected_number` de Bragança e Joanópolis numa única transação de migração; mantém IDs, nomes de sessão, unidades, perfis, horários, calendário e registros existentes. Não modifica as migrações históricas. A migração é executada uma única vez e recusa estados inesperados, autorizações ativas, linhas habilitadas ou atendimentos em andamento nas duas linhas corrigidas. Não executa comandos WAHA.

### Antes de aplicar

Mantenha `WAHA_AUTOMATION_ENABLED=false`, `FORP_WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`. As três sessões comerciais devem estar paradas. Não registre a autorização assinada antes desta correção, não gere QR e não faça pareamento. Preserve a pasta atual e faça backup do PostgreSQL pelos recursos disponíveis no seu ambiente, sem compartilhar credenciais. Não exclua banco, volume ou sessões.

Extraia o ZIP na raiz do projeto `40hzconnect`, preservando `.git`, `.env`, `node_modules` e as subpastas. Execute no PowerShell:

```powershell
npm test
node --check src/numbers.js
node --check src/routing.js
node --check src/persistence.js
node --check public/app.js
```

Resultado local: 190 testes, 189 aprovados, 0 falhas e 1 ignorado (integração com PostgreSQL real). Verificação sintática dos JS alterados aprovada. Os testes adicionais rejeitam os números invertidos no cadastro e no envio comercial simulado, com testes positivos para ambos os números corretos. O teste de PostgreSQL real inclui a verificação da migração e da sua idempotência, mas não foi executado neste ambiente.

Se os testes passarem, confira os arquivos no `git status --short` e execute:

```powershell
git add README.md migrations/015_correct_forp_numbers.sql public/app.js public/index.html src/numbers.js src/persistence.js src/routing.js test/persistence.test.js test/production.test.js test/profiles.test.js test/waha-commercial-automation.test.js test/waha-commercial-transport.test.js test/waha-commercial-webhook.test.js test/waha-multi-sessions.test.js test/waha-preflight.test.js test/waha-registry.test.js test/waha-session-history.test.js test/waha.test.js LEIA-ME-ETAPA-6.0.1.md RESUMO-ETAPA-6.0.1.txt
git commit -m "Etapa 6.0.1 - corrigir numeros oficiais FORP"
git push
```

O Railway executa a migração 015 no deploy do 40Hz Connect. Não execute SQL manual nem reinicie o WAHA. Se a inicialização falhar, não force a migração: envie os logs sanitizados para análise. Nenhuma dependência ou variável nova é necessária.

### Conferência depois do deploy

1. Confirme nos logs do 40Hz Connect que `database_migrated`, `waha_startup_reconciled` e `server_started` foram registrados, sem `startup_failed`.
2. Abra o painel e atualize as sessões. Bragança deve exibir final 3346, demais localidades 0459 e Joanópolis 2444. Os três cartões devem estar preparados/parados, conexão administrativa e automação desativadas, sem autorização registrada.
3. Execute a pré-verificação de cada linha. A preparação técnica deve ser confirmada, sem bloqueios e com as pendências esperadas de autorização, identidade, conexão, estado e interruptor mestre.
4. Confira o formulário de autorização conjunta e a seção Atendimento por unidade; não salve o formulário ainda.
5. Confira que `connect_test` permanece isolada, com seu número de teste original. Envie a captura das três pré-verificações e do cadastro corrigido.

A autorização assinada já obtida deve permanecer guardada. A próxima etapa será registrar sua referência real, cargo/área responsável e data, após confirmar a correção. A identidade efetiva dos aparelhos e os horários reais das unidades ainda precisam ser validados antes da ativação comercial. Nenhuma alteração foi feita diretamente no GitHub ou Railway.
