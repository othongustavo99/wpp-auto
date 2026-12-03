# 40Hz Connect — Etapa 4.8
## Pausa segura e descarte da fila quando uma sessão desconecta

Esta etapa fecha uma lacuna identificada na auditoria da base da Etapa 4.7: o estado da sessão já era marcado como desconectado, mas mensagens que estivessem aguardando na fila poderiam continuar pendentes para uma eventual reativação futura.

### O que muda

- Eventos WAHA `session.status` com `STOPPED` ou `FAILED` passam pelo gerenciador central de sessões.
- Antes de desabilitar a linha, o sistema aguarda o mesmo bloqueio PostgreSQL utilizado pelo worker de envio.
- Depois que o worker libera o bloqueio, os eventos pendentes ou em processamento daquela linha são expirados, e destinatário/intenção são apagados da fila.
- A mesma proteção é aplicada quando o monitoramento periódico identifica uma desconexão, sessão ausente, conflito de propriedade ou identidade divergente.
- A pausa manual também limpa a fila antes de solicitar ao WAHA que pare a sessão.
- Uma desconexão desativa a automação daquela linha. Reconectar não reativa a automação e não recupera mensagens antigas expiradas.
- As credenciais WAHA são preservadas: não é executado logout nem apagamento do volume de sessões.
- A identidade divergente em `WORKING` pausa a linha, expira a fila e tenta parar somente a sessão que pertence ao 40Hz Connect.

### O que permanece igual

- As três sessões comerciais podem permanecer preparadas e paradas.
- Esta etapa não inicia sessões, não gera QR Code nem código de vinculação.
- Não registra autorização fictícia e não exige que a autorização da FORP já exista.
- Não ativa automação comercial e não envia mensagens.
- O primeiro piloto comercial continua restrito a Bragança Paulista.
- Não há alteração de schema nem migração SQL.
- Não há dependências novas. Não execute `npm install`.

### Arquivos do pacote

| Arquivo | Operação |
|---|---|
| `src/waha-multi-sessions.js` | Substituir |
| `src/waha-commercial-webhook.js` | Substituir |
| `src/server.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |
| `test/waha-commercial-webhook.test.js` | Substituir |
| `LEIA-ME-ETAPA-4.8.md` | Novo |
| `RESUMO-ETAPA-4.8.txt` | Novo |

### Aplicação

1. Faça backup da pasta atual do projeto.
2. Extraia o ZIP na raiz do repositório `40hzconnect`, mantendo a estrutura `src/` e `test/`, e substitua os cinco arquivos listados.
3. Execute os testes e verificações:

```powershell
npm test
node --check src/waha-multi-sessions.js
node --check src/waha-commercial-webhook.js
node --check src/server.js
node --check test/waha-multi-sessions.test.js
node --check test/waha-commercial-webhook.test.js
```

Resultado esperado nesta base: **153 testes encontrados, 152 aprovados, 0 falhas e 1 ignorado**. O teste ignorado exige um PostgreSQL de testes isolado configurado em `TEST_DATABASE_URL`.

4. Faça commit e push:

```powershell
git add src/waha-multi-sessions.js src/waha-commercial-webhook.js src/server.js test/waha-multi-sessions.test.js test/waha-commercial-webhook.test.js LEIA-ME-ETAPA-4.8.md RESUMO-ETAPA-4.8.txt
git commit -m "Etapa 4.8 - pausa segura na desconexao WAHA"
git push
```

Não execute migração SQL. O Railway fará o deploy conforme a configuração atual do repositório.

### Conferência de configuração WAHA

No serviço WAHA do Railway, confirme que `WHATSAPP_RESTART_ALL_SESSIONS` não esteja definido como `true`. Deixe `false` ou remova a variável para manter o padrão do WAHA. Quando essa variável é `true`, o WAHA inicia todas as sessões que estão em `STOPPED` após reiniciar o container, o que não é desejável para as sessões preparadas aguardando autorização. Não altere o volume `/app/.sessions`, o motor NOWEB nem as demais configurações nesta etapa.

### Depois do deploy

1. Abra o painel e clique em **Atualizar sessões**.
2. Confirme que Bragança, Demais localidades e Joanópolis continuam em `Preparada / pausada`.
3. Confirme que a sessão `connect_test` continua independente.
4. Não clique em QR, código de vinculação ou iniciar pareamento. A autorização formal ainda será providenciada depois que a preparação técnica estiver concluída.
5. Mantenha `WAHA_AUTOMATION_ENABLED=false`, `FORP_WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`.

Os testes automatizados cobrem os caminhos de webhook, monitoramento e pausa manual. A validação final de desconexão/recuperação no Railway ainda precisa ser observada no ambiente real; os testes não simulam perda real de conectividade do WhatsApp.
