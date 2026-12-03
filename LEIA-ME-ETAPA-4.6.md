# 40Hz Connect — Etapa 4.6
## Conexão comercial controlada do primeiro piloto (Bragança Paulista)

Esta etapa restringe a criação, reconexão, leitura de QR e ativação de automação comercial à linha `forp_01` (Bragança Paulista, final 2444). As linhas `forp_02` (Demais localidades) e `forp_03` (Joanópolis) continuam bloqueadas no backend, mesmo que alguém tente chamar diretamente as rotas administrativas.

A Etapa 4.6 **não liga a automação comercial**. O objetivo é parear e comprovar a conexão de Bragança. A variável mestre deve permanecer desligada durante todo o processo.

## Conteúdo do ZIP

| Arquivo | Operação |
|---|---|
| `src/waha-multi-sessions.js` | Substituir |
| `public/app.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |
| `test/waha-pilot.test.js` | Substituir |

Não há migração SQL, alteração de dependências ou mudança no serviço WAHA nesta etapa.

## Pré-requisitos

1. Etapa 4.5 aplicada e migração `011_pilot_authorizations` presente.
2. Autorização escrita real da FORP registrada e ainda ativa especificamente para `forp_01`. A simples existência do formulário ou uma mensagem de log não substitui a autorização formal.
3. Serviço WAHA online com imagem `devlikeapro/waha:noweb-2026.11.1`, engine NOWEB e volume persistente montado em `/app/.sessions`.
4. Pré-verificação de Bragança sem bloqueios técnicos.
5. Nenhuma sessão comercial de `forp_02` ou `forp_03` criada no WAHA ou registrada como conectada.
6. Disponibilidade do aparelho oficial da linha de Bragança para fazer o pareamento.

## Aplicação

Extraia o ZIP na raiz do repositório, mantendo a estrutura de pastas e substituindo os quatro arquivos listados.

Não execute `npm install`; não foram adicionadas dependências.

Execute os testes:

```powershell
npm test
```

Resultado esperado nesta base:

```text
# tests 137
# pass 136
# fail 0
# skipped 1
```

O único teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` configurada para um banco de teste isolado.

## Variáveis Railway — manter desligadas

No serviço `wpp-auto`, confirme:

```env
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

Não altere as variáveis do serviço `waha`, a imagem, o engine, a rede privada ou o volume. Não é necessário novo deploy do serviço WAHA.

## Commit e deploy

```powershell
git add src/waha-multi-sessions.js public/app.js test/waha-multi-sessions.test.js test/waha-pilot.test.js

git commit -m "Etapa 4.6 - Primeiro piloto comercial restrito a Braganca"

git push
```

Aguarde o deploy de `wpp-auto` terminar e confira que o painel administrativo abre normalmente.

## Procedimento no painel — conectar Bragança

Só execute o pareamento se a FORP já tiver autorizado formalmente a conexão dessa linha e a autorização estiver registrada/ativa no painel.

1. Abra **Conexões WhatsApp — FORP** e atualize o estado das sessões.
2. Em Bragança (`forp_01`), execute **Pré-verificar piloto**. Confira a autorização ativa, zero bloqueios técnicos, WAHA online, NOWEB e volume saudável.
3. Confirme que o botão **Conectar** está disponível somente no cartão de Bragança. Os botões de conexão/QR/reconexão das outras linhas devem permanecer bloqueados.
4. Confirme novamente que as três variáveis de automação acima estão `false`.
5. Com o aparelho oficial da linha de Bragança disponível, clique em **Conectar** somente no cartão Bragança. Essa ação cria/inicia a sessão WAHA `forp_braganca`, mas não habilita respostas automáticas.
6. Quando o estado indicar `SCAN_QR_CODE`, clique em **Mostrar / atualizar QR** e faça a leitura no aparelho oficial: WhatsApp → Aparelhos conectados → Conectar um aparelho.
7. Não compartilhe, fotografe ou envie o QR Code. Ele é uma credencial temporária de acesso à conta.
8. Aguarde `WORKING` e identidade confirmada. O número exibido no painel deve corresponder ao número cadastrado, com final 2444.
9. Atualize o estado e execute a pré-verificação novamente. A sessão deverá constar como pertencente ao 40Hz Connect, `WORKING`, identidade confirmada e conexão registrada. A automação deverá continuar desligada.

A criação da sessão é uma operação explícita no painel; o deploy não cria sessões automaticamente. O WAHA cria/inicia a sessão ao receber a operação de criação, e o usuário conclui a autenticação pelo QR, conforme a API de sessões do WAHA.

## Resultado esperado no PostgreSQL

Execute em Railway → Postgres → Database → Data → Query:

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

Depois de conectar e parear Bragança, o esperado é:

- `forp_01`: `connection_enabled=true`, `automation_enabled=false`, status `WORKING`.
- `forp_02`: conexão e automação `false`, status `NOT_CONFIGURED`.
- `forp_03`: conexão e automação `false`, status `NOT_CONFIGURED`.

Se a autorização não estiver ativa, se outro número comercial existir, se a identidade não corresponder ou se a pré-verificação apontar bloqueio, o backend deve recusar a operação. Não tente contornar essas proteções por SQL.

## Se a identidade estiver divergente ou o pareamento falhar

Interrompa o procedimento. Não tente parear um número diferente, não use `logout`, não exclua o volume e não crie sessões manualmente pelo Swagger/WAHA. O sistema pausa uma sessão com identidade divergente e registra o erro. Revise o aparelho, a autorização e os logs antes de tentar novamente.

## Limite desta etapa

A Etapa 4.6 termina quando Bragança estiver conectada e identificada corretamente, com automação ainda `false`. **Não ative `FORP_WAHA_AUTOMATION_ENABLED` nem `WAHA_AUTOMATION_ENABLED` nesta etapa.** Envio e recebimento comercial e liberação do fluxo de atendimento exigem uma etapa posterior de validação do piloto, com aprovação operacional da FORP.
