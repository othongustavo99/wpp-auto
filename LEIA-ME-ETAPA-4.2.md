# 40Hz Connect — Etapa 4.2
## Motor comercial de atendimento por sessão WAHA

Esta etapa conecta o webhook comercial ao motor de atendimento existente, reaproveitando `profiles.js`, horários, mensagens editáveis, limite de tentativas, expiração e seleção de unidade.

**Segurança padrão:** o motor comercial permanece desativado. Não conecte números comerciais nem altere as flags para `true` nesta etapa.

## O que muda

- Motor comercial independente por sessão/número e contato (hash HMAC).
- Bragança e Joanópolis: saudação direta, sem menu, seguida de handoff.
- Demais localidades: menu Cambuí, Monte Verde e Camanducaia; seleção por número, nome ou frase curta; confirmação e handoff no mesmo WhatsApp.
- `MENU` reinicia o menu da linha regional.
- Primeira mensagem com mídia inicia o fluxo pelo tipo da mídia, sem baixar nem armazenar o arquivo ou a legenda.
- Mensagem enviada manualmente pela equipe (`fromMe`, evento `message.any`) pausa a automação daquela conversa via `HUMAN_HANDOFF`.
- Eventos enviados pela API do WAHA são distinguidos dos enviados pelo aplicativo; o eco do bot também tem proteção por ID e por HMAC temporário de conteúdo, sem salvar o texto.
- Novos estados persistentes: `NEW`, `MENU_PENDING`, `UNIT_SELECTED`, `HUMAN_HANDOFF`, `PAUSED`, `CLOSED` e `EXPIRED`, preservando os estados legados da sessão de teste.
- JID do destinatário fica criptografado temporariamente na fila; contato e IDs ficam em HMAC. O texto livre do cliente e o conteúdo da mídia não são persistidos.
- Envio comercial só ocorre se três condições forem verdadeiras: flag global `FORP_WAHA_AUTOMATION_ENABLED=true`, linha habilitada no banco e perfil com automação habilitada. Todas permanecem desligadas neste deploy.

## Arquivos do ZIP

Copie mantendo os diretórios e substitua/adiciona:

| Arquivo | Operação |
|---|---|
| `.env.example` | Substituir |
| `migrations/009_waha_conversation_engine.sql` | Adicionar |
| `src/persistence.js` | Substituir |
| `src/profiles.js` | Substituir |
| `src/server.js` | Substituir |
| `src/waha-commercial-automation.js` | Adicionar |
| `src/waha-commercial-webhook.js` | Substituir |
| `src/waha-multi-sessions.js` | Substituir |
| `src/waha.js` | Substituir |
| `test/profiles.test.js` | Substituir |
| `test/waha-commercial-automation.test.js` | Adicionar |
| `test/waha-commercial-transport.test.js` | Adicionar |
| `test/waha-commercial-webhook.test.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |

Não apague outros arquivos. Não substitua arquivos do painel que não estão listados.

## Aplicação local

Na pasta raiz do projeto, execute:

```powershell
npm test
```

Resultado desta versão do pacote:

```text
# tests 110
# pass 109
# fail 0
# skipped 1
```

O teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` apontando para um banco de testes separado. Os testes automatizados usam mocks para WAHA e PostgreSQL; eles não comprovam envio/recebimento real das linhas comerciais.

Não há dependências npm novas; não precisa executar `npm install`.

## Variáveis no Railway

No serviço `wpp-auto`, crie ou confirme:

```text
FORP_WAHA_AUTOMATION_ENABLED=false
WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

`FORP_WAHA_AUTOMATION_ENABLED` é o interruptor mestre da automação WAHA comercial. Se estiver ausente, o código também assume `false`, mas recomendamos deixá-la explícita.

Não altere `WAHA_API_KEY`, `WAHA_WEBHOOK_SECRET`, `CONNECT_SECRET`, `WAHA_BASE_URL`, engine, volume ou mount path. Não ative `automation_enabled` nas linhas comerciais.

## Deploy

Depois que `npm test` terminar sem falhas:

```powershell
git add .env.example migrations/009_waha_conversation_engine.sql src/persistence.js src/profiles.js src/server.js src/waha-commercial-automation.js src/waha-commercial-webhook.js src/waha-multi-sessions.js src/waha.js test/profiles.test.js test/waha-commercial-automation.test.js test/waha-commercial-transport.test.js test/waha-commercial-webhook.test.js test/waha-multi-sessions.test.js

git commit -m "Etapa 4.2 - Motor de atendimento comercial por sessao"

git push
```

O Railway deve publicar o `wpp-auto`. A migração `009_waha_conversation_engine` é aplicada automaticamente pelo `migrate()` na inicialização do backend. Não execute o arquivo SQL manualmente e não recrie tabelas.

## Validação no PostgreSQL

Depois de o deploy terminar, execute na aba Database → Data → Query do serviço Postgres:

```sql
SELECT id, applied_at
FROM connect_migrations
WHERE id = '009_waha_conversation_engine';
```

Deve retornar uma linha.

Confira que as linhas comerciais continuam desativadas:

```sql
SELECT
  number_id,
  session_name,
  connection_enabled,
  automation_enabled,
  status
FROM connect_waha_sessions
ORDER BY number_id;
```

Nesta etapa, esperamos `connection_enabled=false` e `automation_enabled=false` para as três linhas. O status continua `NOT_CONFIGURED` enquanto nenhuma sessão comercial for conectada pelo painel.

## Importante sobre eventos WAHA

A configuração de webhook das sessões comerciais passa a assinar `message.any` e `session.status`. A documentação do WAHA define `message.any` como evento de todas as criações de mensagem, inclusive as próprias; o evento `message` não substitui esse comportamento. Isso é necessário para detectar o atendente que responde pelo celular. Fonte: https://waha.devlike.pro/docs/how-to/events/.

O motor envia texto via `/api/sendText`. O menu regional aparece como texto numerado (1, 2, 3), pois o transporte WAHA desta integração não envia uma lista interativa nativa. O cliente pode responder com número ou nome da unidade.

## Limites desta etapa

- Não conectar nem parear nenhum número comercial ainda.
- Não ativar `FORP_WAHA_AUTOMATION_ENABLED`.
- Não marcar `connection_enabled` ou `automation_enabled` como `true` manualmente.
- A detecção de `fromMe`, os ecos do bot e a seleção por frase precisam ser validados em um piloto real, com autorização da FORP, antes da ativação comercial.
- O teste PostgreSQL real permanece pendente até configurar `TEST_DATABASE_URL` em ambiente de teste. Não use a URL do banco de produção para isso.
