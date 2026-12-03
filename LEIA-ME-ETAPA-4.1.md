# 40Hz Connect — Etapa 4.1
## Roteamento seguro dos webhooks das três sessões comerciais

Esta etapa fecha a ligação que faltava entre as sessões cadastradas na Etapa 3.2 e o endpoint `/webhook/waha`.

O servidor agora reconhece separadamente `forp_braganca`, `forp_demais` e `forp_joanopolis`, valida o marcador de propriedade do 40Hz Connect, confere a identidade do número e atualiza o estado da sessão a partir do evento `session.status`.

**Limite deliberado desta etapa:** mensagens das linhas comerciais ainda NÃO entram no motor de respostas. O roteador apenas registra um diagnóstico mínimo com HMAC e classifica texto/mídia. Não baixa anexos, não guarda conteúdo, não armazena telefone do cliente, não enfileira resposta e não envia mensagem. A sessão `connect_test` continua no transporte de teste existente.

## 1. Pré-requisitos

- Etapa 3.1 aplicada e consulta do PostgreSQL validada para os três números.
- Etapa 3.2 aplicada e os três cartões aparecem no painel.
- Serviços `wpp-auto`, `waha` e PostgreSQL operacionais.
- `WAHA_AUTOMATION_ENABLED=false`.
- `FORP_PRODUCTION_ENABLED=false`.
- Nenhuma linha comercial precisa ser conectada nesta etapa.

## 2. Arquivos do pacote

| Caminho | Operação |
|---|---|
| `src/waha-commercial-webhook.js` | **Adicionar** |
| `src/server.js` | Substituir |
| `test/waha-commercial-webhook.test.js` | **Adicionar** |

Os demais arquivos devem permanecer como estão. Não substitua `src/waha.js`, `src/waha-multi-sessions.js`, `src/waha-registry.js`, `src/persistence.js`, `src/admin.js` nem os arquivos do painel.

Não há migração SQL nem dependência npm nova.

## 3. O que o roteador verifica

1. Mapeia o nome de sessão WAHA para exatamente um registro FORP.
2. Exige `metadata.connect.owner=40hz-connect-forp` e `metadata.connect.number_id` correspondente à linha.
3. Confere a identidade `event.me.id` com o telefone oficial cadastrado.
4. Trata `session.status` e atualiza o estado no PostgreSQL. Identidade divergente em `WORKING` coloca a linha em `FAILED`, desliga flags e grava código de erro genérico.
5. Para evento `message`, aceita somente mensagem recebida (`fromMe=false`) de conversa direta, rejeitando grupo e mensagem própria.
6. Conta a entrada usando HMAC do ID da mensagem e `scope` igual ao ID interno da linha. O texto, telefone do remetente, ID bruto, URL e nome de arquivo da mídia não são persistidos nem registrados.
7. Reconhece a primeira mensagem com mídia sem baixar ou guardar o anexo.
8. Mantém `automation_enabled=false`; não cria fila nem envia resposta comercial nesta etapa.

A estrutura dos eventos e campos usados (`event`, `session`, `metadata`, `me`, `payload`, `fromMe`, `hasMedia`) segue os exemplos oficiais de eventos e recebimento de mensagens do WAHA:
- https://waha.devlike.pro/docs/how-to/events/
- https://waha.devlike.pro/docs/how-to/receive-messages/

## 4. Aplicação local

1. Extraia `40hzconnect_etapa4_1.zip`.
2. Copie `src/waha-commercial-webhook.js` para `src/` (novo arquivo).
3. Substitua `src/server.js` pelo arquivo do ZIP.
4. Copie `test/waha-commercial-webhook.test.js` para `test/` (novo arquivo).
5. Não execute `npm install`; não há dependências novas.
6. Execute:

```powershell
npm test
```

Resultado desta base:

```text
# tests 91
# pass 90
# fail 0
# skipped 1
```

O teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` configurada localmente. Os testes novos simulam banco e WAHA; não comprovam entrega real de mensagens nas três linhas.

## 5. Deploy

Antes de publicar, confira no Railway:

```text
WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

Depois execute no terminal, na pasta do repositório:

```powershell
git add src/waha-commercial-webhook.js src/server.js test/waha-commercial-webhook.test.js

git commit -m "Etapa 4.1 - Roteamento seguro dos webhooks comerciais"

git push
```

O Railway deve publicar somente o backend `wpp-auto`. Não altere a imagem, variáveis ou volume do serviço `waha`.

## 6. Validação após deploy

- `/health` deve continuar respondendo normalmente.
- Painel deve continuar acessível.
- Cartões comerciais devem continuar com automação desligada.
- A sessão `connect_test` deve continuar funcionando como antes.
- As sessões comerciais devem continuar sem serem criadas/conectadas, caso ainda não tenham sido pareadas.

Consulta opcional, somente leitura, para observar contagens quando houver uma linha autorizada e conectada:

```sql
SELECT scope, kind, count(*) AS total, max(observed_at) AS ultima_entrada
FROM connect_diagnostics
WHERE scope IN ('forp_01', 'forp_02', 'forp_03')
GROUP BY scope, kind
ORDER BY scope, kind;
```

Não espere contagens comerciais antes de conectar uma linha. Não conecte nem pareie os números agora apenas para gerar eventos; isso exige autorização da FORP e será feito em etapa de piloto controlado.

## 7. Próxima etapa

A Etapa 4.2 implementará o motor comercial persistente por número: normalização de texto/mídia, estados por conversa, idempotência, perfil correto e preparação de envio isolado por sessão. O envio comercial continuará bloqueado até haver autorização explícita para o piloto.
