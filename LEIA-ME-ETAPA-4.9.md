# 40Hz Connect — Etapa 4.9
## Reconciliação segura de sessões e estabilidade após reinicialização

Esta etapa parte da versão com a Etapa 4.8 aplicada. O pacote contém somente arquivos novos ou alterados; não inclui `.git`, `node_modules`, `.env`, credenciais ou arquivos de sessão WAHA.

## O que mudou

1. **Reconciliação antes dos workers:** na inicialização, o servidor consulta o WAHA e reconcilia as três linhas comerciais antes de iniciar os workers de fila ou abrir o servidor HTTP. Se não conseguir consultar/reconciliar as três linhas, a inicialização falha fechada; não há janela de 30 segundos processando com estado antigo.
2. **Sessão ativa sem autorização ou sem conexão armada:** o monitor pausa a automação sob o lock do worker, expira mensagens `pending`/`processing` e tenta parar a sessão WAHA. Isso também cobre sessão iniciada fora do fluxo administrativo.
3. **Sessão desaparecida:** se uma sessão previamente preparada/conectada não existir mais no WAHA, o cadastro volta para `NOT_CONFIGURED`, a conexão e a automação ficam desligadas e a fila residual é expirada.
4. **Sem corrida com ações administrativas:** uma atualização do painel/monitor não interfere na sequência de conectar, parar ou reconectar que já esteja em andamento para a mesma linha.
5. **Pré-verificação de autostart:** bloqueia a preparação quando as variáveis `WHATSAPP_RESTART_ALL_SESSIONS` ou `WAHA_RESTART_ALL_SESSIONS` estão ativas, ou quando `WHATSAPP_START_SESSION` inclui uma das três sessões comerciais.
6. **Diagnóstico:** os códigos de erro seguros continuam visíveis no painel mesmo quando a sessão está `STOPPED`.

## Aplicação

1. Faça backup da pasta atual do projeto.
2. Extraia o ZIP na **raiz** do projeto `40hzconnect`, preservando a estrutura `src/` e `test/` e substituindo os arquivos correspondentes.
3. No PowerShell, dentro da raiz do projeto, execute:

```powershell
npm test

node --check src/server.js
node --check src/waha-multi-sessions.js
node --check test/waha-multi-sessions.test.js
node --check test/waha-preflight.test.js

git add src/server.js src/waha-multi-sessions.js test/waha-multi-sessions.test.js test/waha-preflight.test.js LEIA-ME-ETAPA-4.9.md RESUMO-ETAPA-4.9.txt

git commit -m "Etapa 4.9 - reconciliacao segura de sessoes WAHA"

git push
```

Não é necessário executar `npm install` e não há migração SQL nesta etapa.

## Conferências no Railway antes/depois do deploy

No **serviço WAHA**, confira:

- `WHATSAPP_RESTART_ALL_SESSIONS` deve estar `false` ou ausente.
- `WAHA_RESTART_ALL_SESSIONS` deve estar `false` ou ausente.
- `WHATSAPP_START_SESSION` não deve conter `forp_braganca`, `forp_demais` ou `forp_joanopolis`; o mais seguro nesta fase é deixar a variável ausente.
- O Volume persistente do Railway precisa estar montado exatamente em `/app/.sessions`. O health check do WAHA confirma que o diretório está saudável, mas não comprova sozinho que o volume persistente do Railway está anexado. Confira isso em Settings → Volumes no serviço WAHA.

No **serviço 40Hz Connect**, mantenha desligadas:

```env
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

Não gere QR Code, não solicite código de vinculação e não faça pareamento nesta etapa. A autorização formal das três linhas continua pendente e será solicitada somente quando a preparação técnica estiver concluída.

## O que conferir depois do deploy

1. Abra o painel e clique em **Atualizar sessões**.
2. As três linhas comerciais devem continuar `Preparada / pausada` (ou aparecer `Não preparada` somente se a sessão tiver realmente desaparecido do WAHA; nesse caso, não a recrie sem conferir o motivo).
3. Confirme que identidade permanece não confirmada, conexão administrativa desativada e automação desativada.
4. Confira a pré-verificação. A nova linha **Inicialização automática das sessões paradas** deve aparecer como `OK`; caso apareça bloqueada, corrija a variável indicada no serviço WAHA antes de prosseguir.

## Limites desta etapa

Os testes automatizados cobrem reconciliação, fail-closed, isolamento, bloqueio de autostart indevido e expiração de fila. Eles não substituem a validação operacional de um deploy/restart real no Railway, nem comprovam por si só a montagem do Volume persistente. Essa verificação será feita depois que você publicar o pacote e enviar a tela atualizada dos três cartões/preflight.
