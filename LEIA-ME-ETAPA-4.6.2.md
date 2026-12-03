# 40Hz Connect — Etapa 4.6.2
## Preparação antecipada e início do pareamento somente quando a unidade estiver pronta

Esta etapa separa a preparação da sessão WAHA do início efetivo do pareamento. Assim, o administrador pode preparar a sessão com antecedência e só iniciar o WhatsApp Web quando a pessoa da unidade estiver com o celular em mãos.

A documentação do WAHA informa que a sessão inicia automaticamente por padrão, mas permite criar a sessão com `start: false`. Nesse caso, a sessão fica em `STOPPED` até receber `POST /api/sessions/{session}/start`:

- https://waha.devlike.pro/docs/how-to/sessions/

## O que muda

- O primeiro clique passa a se chamar **Preparar conexão**.
- A sessão é criada com `start: false`, em estado `STOPPED`; nenhum QR é gerado nessa fase.
- Quando a unidade confirmar que está pronta, o administrador clica em **Iniciar pareamento**.
- Só então o 40Hz Connect inicia a sessão. Se as credenciais ainda forem válidas, ela pode conectar sem solicitar novo QR; se o WhatsApp exigir autenticação, o painel libera **Mostrar / atualizar QR**.
- O painel mantém a imagem QR visível por até 2 minutos antes de removê-la localmente. Esse tempo é apenas de exibição: não altera nem estende a validade determinada pelo WhatsApp.
- A ação de reconectar deixa de aparecer como alternativa duplicada quando a sessão está `STOPPED` ou `FAILED`; esses estados são tratados pelo botão principal de conexão.
- A automação comercial continua desativada. Esta etapa não altera os interruptores de produção nem libera outras linhas.

## Arquivos do pacote

| Arquivo | Operação |
|---|---|
| `src/waha-multi-sessions.js` | Substituir |
| `public/app.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |
| `LEIA-ME-ETAPA-4.6.2.md` | Adicionar |
| `RESUMO-ETAPA-4.6.2.txt` | Adicionar |

Não há migração de banco, dependências novas ou necessidade de `npm install`.

## Aplicação no computador

1. Faça uma cópia de segurança da pasta atual do projeto.
2. Extraia o ZIP na raiz do repositório `40hzconnect`, aceitando substituir os três arquivos existentes.
3. Abra o PowerShell na pasta do projeto e execute:

```powershell
npm test
node --check src/waha-multi-sessions.js
node --check public/app.js
```

Resultado esperado nesta base: **144 testes encontrados, 143 aprovados, 0 falhas e 1 ignorado**. O teste ignorado depende de `TEST_DATABASE_URL` apontando para um PostgreSQL de testes isolado.

## Deploy

Mantenha no Railway os três interruptores mestres em `false`:

```env
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

Não altere o serviço WAHA, o motor `NOWEB`, o volume nem o mount path `/app/.sessions`. Não é necessário executar SQL manualmente.

Depois:

```powershell
git add src/waha-multi-sessions.js public/app.js test/waha-multi-sessions.test.js
git commit -m "Etapa 4.6.2 - preparacao sob demanda do pareamento WAHA"
git push
```

## Como usar depois do deploy

1. Abra o cartão de Bragança e execute **Pré-verificar piloto**.
2. Confirme que a autorização formal real da FORP está registrada e que não há bloqueios. Não registre autorização fictícia.
3. Clique em **Preparar conexão**. O painel deverá mostrar `Preparada / pausada`; não haverá QR nessa etapa.
4. Combine com a pessoa da unidade. Quando ela estiver com o celular pronto, peça que abra WhatsApp → Aparelhos conectados → Conectar dispositivo.
5. Nesse momento, clique em **Iniciar pareamento** no painel.
6. Quando o estado ficar **Aguardando QR Code**, clique em **Mostrar / atualizar QR** e peça para a pessoa escanear imediatamente.
7. Aguarde `Conectada` e confira a identidade confirmada. Se o WhatsApp não pedir QR porque já existem credenciais válidas, isso é normal.

Se o QR expirar, clique novamente em **Mostrar / atualizar QR** enquanto a sessão continuar aguardando autenticação.

## Segurança e limites

- O escopo comercial continua restrito à linha piloto `forp_01` (Bragança). `forp_02` e `forp_03` permanecem bloqueadas.
- Preparar ou parear uma sessão não ativa respostas automáticas.
- Os 2 minutos representam somente o tempo em que a imagem permanece visível no painel. A validade efetiva do QR continua sendo controlada pelo WhatsApp/WAHA e pode terminar antes.
- Os testes automatizados usam mocks. O pareamento real e o funcionamento com o telefone oficial ainda precisam ser verificados após o deploy.
