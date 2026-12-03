# 40Hz Connect — Etapa 5.1
## Calendário de exceções de funcionamento

Base auditada: árvore `main` do repositório `othongustavo99/wpp-auto`, SHA da árvore `e0c70cc06393f1a9efcf2ebce84865a46c575293` (Etapa 5.0). Os hashes dos arquivos existentes que foram alterados neste pacote correspondem aos da árvore consultada. Somente arquivos novos e alterados são incluídos.

### O que muda

- Nova seção **Exceções de funcionamento** no painel administrativo: nome, abrangência, data inicial e final (inclusive), mensagem de até 700 caracteres, habilitação, edição e desativação. Para um único dia, use a mesma data nos dois campos.
- Abrangência: toda a FORP; São Paulo (Bragança Paulista e Joanópolis); Minas Gerais (Cambuí, Monte Verde e Camanducaia); ou qualquer uma das cinco unidades.
- Prioridade: unidade > estado > empresa. O cadastro recusa sobreposição de períodos ativos com a mesma abrangência; exceções de abrangências diferentes podem coexistir.
- O calendário é consultado a cada decisão de atendimento, usando a data atual no fuso `TZ` do servidor (padrão `America/Sao_Paulo`). A exceção prevalece sobre o expediente semanal e o aviso de equipe ocupada. Após a data final, expira automaticamente; o calendário não modifica o horário semanal.
- Para as linhas diretas, o aviso identifica a unidade. Para a linha regional, o menu continua com as três opções. Se todas tiverem a mesma mensagem (sem a variável `{unidade}`), o menu já mostra o aviso; caso contrário, indica que há alteração e exibe a mensagem específica depois da seleção. As unidades não afetadas seguem o fluxo normal.
- Uma conversa anterior em handoff, com unidade conhecida, pode receber um aviso adicional quando o cliente voltar a escrever num dia de exceção. Esse aviso espontâneo é limitado a um por contato/unidade/dia, persistido antes do envio. `MENU` e uma nova seleção continuam funcionando normalmente. Uma conversa regional sem unidade conhecida não recebe aviso específico por suposição. Sessões explicitamente pausadas/encerradas e perfis desativados não são reativados.
- A mensagem personalizada é inserida entre a identificação da unidade e a orientação do perfil; `{unidade}` é substituída pelo nome. Em conversas que já estavam em atendimento, não se repete a orientação inicial.
- A prévia do painel ganhou o campo **Data da exceção (opcional)**. Sem data, reproduz o comportamento da prévia semanal anterior. Com data, consulta as exceções salvas; o seletor de período continua simulando o horário semanal. A prévia não envia WhatsApp nem registra avisos.
- A migração 013 cria `connect_closures` e `connect_closure_notices` sem alterar registros anteriores. Os marcadores de aviso armazenam apenas identificadores internos e hash do contato, não armazenam telefone nem texto do cliente. Limpeza de marcadores antigos após sete dias pelo processo de limpeza do servidor.

### Aplicação

1. Faça uma cópia da pasta do projeto atual. Extraia o ZIP na raiz do `40hzconnect`, mantendo as subpastas e substituindo os arquivos correspondentes. Não substitua `.env`, `.git`, `node_modules` ou qualquer arquivo de sessão.
2. No PowerShell, na raiz do projeto:

```powershell
npm test
node --check src/closures.js
node --check src/admin.js
node --check src/persistence.js
node --check src/profiles.js
node --check src/server.js
node --check src/waha-commercial-automation.js
node --check public/app.js
```

3. Se os testes passarem:

```powershell
git add src/closures.js src/admin.js src/persistence.js src/profiles.js src/server.js src/waha-commercial-automation.js public/app.js public/index.html public/style.css migrations/013_closure_calendar.sql test/closures.test.js test/persistence.test.js test/waha-commercial-automation.test.js test/waha-flow.test.js LEIA-ME-ETAPA-5.1.md RESUMO-ETAPA-5.1.txt
git commit -m "Etapa 5.1 - calendario de excecoes de funcionamento"
git push
```

Não há novas dependências nem variáveis. O Railway aplica a migração 013 automaticamente quando o serviço 40Hz Connect iniciar. Não execute SQL manualmente, não reinicie o serviço WAHA nem altere o volume de sessões.

### Segurança

Mantenha `FORP_WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`. Não conecte, gere QR ou habilite automação das linhas comerciais. O motor `WAHA_AUTOMATION_ENABLED` deve ficar `true` somente durante teste controlado com o número e o destinatário previamente autorizados de `connect_test`; volte a `false` ao concluir. A alteração de uma exceção no painel não ativa nenhuma linha.

### Validação após o deploy

1. Abra o painel e procure **Exceções de funcionamento**. Confira que as linhas comerciais continuam preparadas/paradas e que a aplicação está saudável.
2. Crie uma exceção de demonstração para 15/12/2026, abrangência Toda a FORP, com mensagem de confraternização. Na prévia, use a data 15/12/2026 e selecione Dentro do expediente: o aviso deve prevalecer. Alterne os três perfis comerciais e escolha as unidades do menu regional. Mude a data para 16/12/2026: deve voltar ao texto normal do período simulado. Desative essa exceção de demonstração se ela não for a configuração definitiva.
3. Para validar o WhatsApp real de teste, cadastre uma exceção **temporária**, apenas para Cambuí, com a data atual no Brasil nos dois campos. Ex.: `TESTE — hoje a unidade {unidade} estará fechada para confraternização.` Confirme `FORP_TEST_PROFILE=forp_02` e o motor de teste habilitado, usando exclusivamente o destinatário de teste já autorizado.
4. No segundo celular, envie `MENU`, depois `1`. O menu permanece com as três unidades; a confirmação de Cambuí deve exibir o aviso de teste. Envie outra mensagem comum: não deve repetir o aviso. Envie `MENU`, depois `2`: Monte Verde deve receber a mensagem semanal normal, sem o aviso de Cambuí.
5. Desative a exceção temporária, envie `MENU` e selecione `1` novamente. O texto normal deverá voltar. Ao concluir os testes, desabilite o motor de teste. Nenhum número comercial deve enviar mensagens nesta etapa.

### Testes executados e limites

`npm test`: 170 testes encontrados, 169 aprovados, zero falhas, um ignorado (integração com PostgreSQL real exige `TEST_DATABASE_URL`). Verificação sintática dos arquivos JavaScript alterados e validação estática dos identificadores HTML também aprovadas. Os testes exercitam datas/fuso, escopos, prioridade, conflito, autenticação/CSRF, edição, prévia, envio de teste simulado e envio comercial simulado, handoff e deduplicação. O deploy, a migração em PostgreSQL real, a interface em navegador e a entrega real pelo WhatsApp ainda precisam ser validados no seu ambiente. A primeira versão trabalha com fechamentos de dias inteiros, não com meio expediente nem feriados carregados automaticamente. Nenhum evento real de confraternização foi pré-cadastrado no banco.
