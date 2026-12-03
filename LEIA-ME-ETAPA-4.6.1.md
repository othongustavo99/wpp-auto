# 40Hz Connect — Etapa 4.6.1
## Pareamento por QR Code ou código de vinculação e monitoramento de sessões

Esta etapa adiciona uma segunda forma de pareamento (Pairing Code) e monitora o estado das sessões WAHA, mantendo o QR Code como alternativa. Também registra um histórico técnico das mudanças de estado e mostra alertas de desconexão no painel.

**Escopo de segurança:** somente a linha piloto `forp_01` (Bragança) pode solicitar código de vinculação nesta fase. As linhas `forp_02` e `forp_03` continuam bloqueadas. O pareamento não liga a automação. Mantenha todas estas variáveis em `false`:

```env
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

## O que foi adicionado

- Botão **Solicitar código de vinculação** no cartão da linha elegível.
- Uso do endpoint oficial WAHA `POST /api/{session}/auth/request-code`, com `phoneNumber` do número cadastrado e autorizado.
- Código mostrado somente na resposta autenticada do painel, sem cache, sem gravação em log e sem persistência no PostgreSQL.
- O painel esconde o código após 60 segundos. Esse é apenas o tempo de exibição local; não representa uma validade oficial do código. Siga o prazo/aviso indicado pelo WhatsApp.
- QR Code permanece disponível como alternativa.
- Monitor automático a cada 30 segundos, além dos webhooks `session.status` já configurados.
- Histórico técnico de transições de estado por sessão, com retenção de 90 dias; o painel exibe até cinco transições recentes por linha.
- Alerta quando uma sessão muda de `WORKING` para `STOPPED` ou `FAILED`.
- Quando a conexão cai ou falha, a automação daquela linha é desativada no banco.
- Pausar a sessão usa `stop`; não usa `logout`, não exclui a sessão e não apaga o volume de credenciais.

## Arquivos do pacote

| Arquivo | Operação |
|---|---|
| `migrations/012_waha_session_monitoring.sql` | Adicionar |
| `src/waha-session-history.js` | Adicionar |
| `src/persistence.js` | Substituir |
| `src/waha.js` | Substituir |
| `src/waha-multi-sessions.js` | Substituir |
| `src/waha-commercial-webhook.js` | Substituir |
| `src/admin.js` | Substituir |
| `src/server.js` | Substituir |
| `public/app.js` | Substituir |
| `public/style.css` | Substituir |
| `test/persistence.test.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |
| `test/waha-commercial-webhook.test.js` | Substituir |
| `test/waha-sessions.test.js` | Substituir |
| `test/waha-pilot.test.js` | Substituir |
| `test/waha-session-history.test.js` | Adicionar |

Não substitua outros arquivos que não estejam nesta relação. Não há dependências novas e não é necessário executar `npm install`.

## Aplicação no computador

1. Faça uma cópia de segurança da pasta atual do projeto.
2. Extraia o ZIP na raiz do projeto e aceite mesclar as pastas `migrations`, `src`, `public` e `test`.
3. Confirme que os arquivos existentes foram substituídos e os dois arquivos novos foram adicionados.
4. Abra o terminal na raiz do projeto e execute:

```powershell
npm test
```

Resultado esperado desta base: `143` testes encontrados, `142` aprovados, `0` falhas e `1` ignorado. O teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` apontando para um banco de testes isolado.

5. Opcionalmente, confira a sintaxe:

```powershell
node --check src/server.js
node --check src/waha-multi-sessions.js
node --check public/app.js
```

## Deploy no Railway

No serviço `wpp-auto`, confirme as três variáveis mestres em `false`:

```env
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

Não altere o serviço `waha`, a imagem Docker, o motor `NOWEB`, o volume ou o mount path `/app/.sessions`.

Depois execute:

```powershell
git add migrations/012_waha_session_monitoring.sql src/waha-session-history.js src/persistence.js src/waha.js src/waha-multi-sessions.js src/waha-commercial-webhook.js src/admin.js src/server.js public/app.js public/style.css test/persistence.test.js test/waha-multi-sessions.test.js test/waha-commercial-webhook.test.js test/waha-sessions.test.js test/waha-pilot.test.js test/waha-session-history.test.js

git commit -m "Etapa 4.6.1 - Pairing code e monitoramento de sessoes WAHA"

git push
```

O serviço `wpp-auto` executa automaticamente a migração 012 no boot. Não execute a migração manualmente.

## Verificação após o deploy

No Railway → Postgres → Database → Data → Query, verifique a migração:

```sql
SELECT id, applied_at
FROM connect_migrations
WHERE id = '012_waha_session_monitoring';
```

Deve retornar uma linha.

No painel 40Hz Connect, abra o cartão de Bragança. O restante do status e da pré-verificação deve permanecer como antes. A seção de histórico pode estar vazia até ocorrer uma transição de estado.

## Como usar o código de vinculação

1. Confirme que a autorização formal de `forp_01` continua ativa e que o pré-check não apresenta bloqueios.
2. No cartão **Bragança**, clique em **Conectar**. Isso prepara/inicia a sessão autorizada, mas não ativa a automação comercial.
3. Aguarde o estado `SCAN_QR_CODE`.
4. O botão **Solicitar código de vinculação** fica disponível. Clique nele e confirme a ação.
5. No celular oficial do número de Bragança, abra WhatsApp → Aparelhos conectados → Conectar dispositivo → Vincular com número de telefone. Digite o código exibido no painel.
6. Aguarde `WORKING` e identidade confirmada.
7. Se o código não for gerado ou o WhatsApp não o aceitar, use **Mostrar / atualizar QR** como alternativa.

O Pairing Code pode não estar disponível em todas as tentativas. A documentação oficial do WAHA recomenda manter o fluxo de QR como fallback. O código é uma credencial temporária: não o publique em grupos nem o envie por canais abertos. O painel o oculta após 60 segundos por segurança; isso não deve ser confundido com o prazo oficial de validade informado pelo WhatsApp.

## Monitoramento e recuperação

- O backend consulta as sessões a cada 30 segundos e também recebe `session.status` pelo webhook assinado.
- Se o estado mudar de `WORKING` para `STOPPED` ou `FAILED`, o painel mostra um alerta e a automação da linha é desativada.
- A área **Histórico da conexão** mostra o estado anterior, o novo estado, horário, origem técnica e código de erro sanitizado.
- Para recuperar, confira primeiro se o celular oficial ainda mostra o 40Hz Connect em Aparelhos conectados e se o WAHA e o volume continuam saudáveis. Depois use **Atualizar estado** e, quando permitido, **Reconectar** ou faça novo pareamento com QR/código.
- O botão de pausar preserva as credenciais: ele não faz logout. Não use a operação de logout, não exclua a sessão e não remova/recrie o volume como tentativa inicial de recuperação.

## Limites e cuidados

Este monitor detecta mudanças de estado e facilita a recuperação, mas não pode impedir que WhatsApp/WAHA encerre uma sessão. O uso do WAHA é uma integração não oficial e continua sujeito a falhas, mudanças do WhatsApp e restrições de conta. O volume persistente reduz a necessidade de parear novamente após reinicializações, mas não garante conexão permanente.

O recurso de código foi testado por mocks e validado contra a documentação do endpoint; o pareamento real ainda precisa ser confirmado no telefone oficial. Esta etapa **não ativa a automação comercial** e não cria as sessões das outras duas linhas.
