# 40Hz Connect — Etapa 5.3
## Recuperação segura e proteção adicional do envio comercial

Base: Etapa 5.2 aplicada, árvore main do repositório othongustavo99/wpp-auto, SHA da árvore 03733e218e99d6cce40c43f04dae53383d063883. Os quatro arquivos alterados foram conferidos por hash Git contra a árvore remota. A base local passou em 171 testes, zero falhas e um teste ignorado.

### Mudanças

- Uma linha comercial ativa que entra em STARTING, SCAN_QR_CODE, PASSKEY_REQUIRED, PASSKEY_CONFIRMATION_REQUIRED ou estado desconhecido passa pela pausa segura sob o lock PostgreSQL do worker. A fila pendente/em processamento é expirada e a automação é desabilitada. Isso cobre o webhook, o monitor e a reconciliação de inicialização. Uma conexão já armada pode permanecer armada nos estados transitórios; o retorno a WORKING não reabilita a automação. STOPPED/FAILED continuam desarmando a conexão e a automação.
- O pareamento autorizado que ainda não tinha automação ativa continua funcionando como antes.
- O histórico sinaliza a transição de WORKING para qualquer estado diferente de WORKING, quando ela é o último evento registrado.
- O envio comercial confirma a associação fixa entre sessão e número, o estado WORKING, a identidade exata e os metadados de propriedade da sessão (`connect.owner` e `connect.number_id`) antes de chamar sendText. Se faltar informação, o envio é bloqueado. Não há retry automático após envio incerto.
- Nenhuma alteração no calendário, nas mensagens, nos horários, nos dados do cliente, nas autorizações ou no motor de teste. Nenhuma dependência, variável ou migração nova.

### Aplicação

Faça uma cópia da pasta atual do projeto. Extraia o ZIP na raiz do 40hzconnect, preservando a estrutura de subpastas. Substitua somente os quatro arquivos indicados e adicione os dois documentos. Não altere .env, .git, node_modules nem arquivos de sessão.

```powershell
npm test
node --check src/waha.js
node --check src/waha-multi-sessions.js
node --check test/waha-commercial-transport.test.js
node --check test/waha-multi-sessions.test.js
```

Resultado local: 178 testes encontrados, 177 aprovados, zero falhas, um ignorado (PostgreSQL real sem TEST_DATABASE_URL). Se o teste local falhar, não publique a atualização; confira a mensagem.

```powershell
git add src/waha.js src/waha-multi-sessions.js test/waha-commercial-transport.test.js test/waha-multi-sessions.test.js LEIA-ME-ETAPA-5.3.md RESUMO-ETAPA-5.3.txt
git commit -m "Etapa 5.3 - Recuperacao segura e verificacao de propriedade WAHA"
git push
```

### Conferência após o deploy

Mantenha `WAHA_AUTOMATION_ENABLED=false`, `FORP_WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`. Não altere o serviço WAHA, o volume ou o PostgreSQL. Não conecte as linhas comerciais, não gere QR nem código de vinculação, não registre autorização fictícia. O deploy é apenas do 40Hz Connect.

1. No painel, clique em Verificar integração e Atualizar sessões. As três linhas comerciais devem continuar STOPPED, preparadas, com propriedade confirmada e automação desativada. Confira se o serviço está saudável e se connect_test está WORKING com identidade esperada.
2. Teste opcional controlado de recuperação: apenas se connect_test estiver WORKING, com propriedade e identidade corretas, e as três flags desligadas, use Pausar sessão exclusivamente no cartão de teste. Confirme STOPPED. Em seguida use Preparar conexão no mesmo cartão. Deve recuperar WORKING sem QR se as credenciais ainda forem válidas. Caso peça QR, falhe ou não volte a WORKING, pare o teste e informe o estado; não use Reset, Logout ou exclusão. Não reinicie WAHA. Se connect_test já estiver STOPPED, não há necessidade de pausá-lo: inicie somente essa sessão de teste pelo painel e confira o estado.
3. Confirme novamente que as três linhas comerciais não mudaram e que não houve envios automáticos. Deixe todas as flags desligadas. Envie os estados dos quatro cartões (sem dados privados).

### Limites

Testes de unidade e integração simulada não comprovam a estabilidade do WhatsApp real, a montagem persistente do volume após reinício do WAHA ou as respostas reais da API comercial. A exigência de metadados no GET individual é fail-closed: será preciso confirmar o formato dessa resposta na validação comercial autorizada; se vier sem metadados, o envio será impedido. A pausa segura cobre estados de falha efetivamente observados; uma desconexão muito breve não observada pelo webhook/monitor não pode ser garantida. O código revalida a sessão antes de cada envio, mas isso não torna o envio atômico em relação a mudanças externas de sessão. A recuperação comercial real continua pendente até autorização formal. Não é necessário reiniciar o WAHA nesta etapa.
