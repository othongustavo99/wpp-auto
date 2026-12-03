# 40Hz Connect — Etapa 4.4
## Pré-verificação operacional e trava de autorização por linha

Esta etapa prepara o piloto da primeira linha comercial (Bragança Paulista / `forp_01`) sem conectar o WhatsApp e sem ativar respostas automáticas.

## O que muda

- Adiciona o endpoint administrativo somente de leitura `GET /admin/api/waha-numbers/:numberId/preflight`.
- Adiciona o botão **Pré-verificar piloto** em cada cartão de conexão.
- O relatório verifica o cadastro PostgreSQL, acesso ao WAHA, versão retornada, motor NOWEB, armazenamento local em `/app/.sessions`, estado/identidade/ownership da sessão, perfil, exclusividade do piloto e interruptores de automação.
- A leitura aceita `up` ou `ok` como estado saudável do indicador de armazenamento do WAHA, mantendo a checagem do caminho `/app/.sessions`.
- Exige referência da autorização escrita da FORP vinculada a um único número antes de permitir criar/conectar uma sessão comercial ou ativar o piloto.
- A referência nunca é devolvida pelo endpoint, exibida no painel ou gravada em logs. Deve ser apenas um identificador/protocolo, nunca o texto do e-mail ou documento.
- Não cria sessão, não gera QR, não envia mensagens e não altera o PostgreSQL durante a pré-verificação.

## Arquivos incluídos

Copie estes arquivos por cima dos existentes, preservando a estrutura:

- `.env.example`
- `src/waha-multi-sessions.js`
- `src/server.js`
- `src/admin.js`
- `public/app.js`
- `public/style.css`
- `test/waha-multi-sessions.test.js`
- `test/waha-pilot.test.js`
- `test/waha-preflight.test.js` (novo)

Não há migração SQL nem dependências novas nesta etapa. Não substitua outros arquivos.

## Testes locais

Na pasta principal do projeto:

```powershell
npm test
```

Resultado validado nesta base:

```text
# tests 128
# pass 127
# fail 0
# skipped 1
```

O único teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` apontando para uma base de testes isolada.

Também foram executados `node --check` nos arquivos JavaScript alterados.

## Railway — manter bloqueado

No serviço `wpp-auto`, mantenha:

```text
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

Não preencha agora as duas variáveis abaixo. Deixe-as ausentes ou vazias até receber autorização escrita da FORP para a linha específica:

```text
FORP_PILOT_APPROVAL_REFERENCE=
FORP_PILOT_APPROVAL_NUMBER_ID=
```

Quando houver autorização formal para uma linha, a referência deverá ser um identificador/protocolo não sensível, vinculado ao número exato. Exemplo ilustrativo, não usar sem autorização real:

```text
FORP_PILOT_APPROVAL_REFERENCE=FORP-AUTORIZACAO-2026-001
FORP_PILOT_APPROVAL_NUMBER_ID=forp_01
```

O número permitido precisa ser exatamente `forp_01`, `forp_02` ou `forp_03`. A combinação vincula a autorização a uma única linha. Não reutilize a referência para outro número.

## Publicar

```powershell
git add .env.example src/waha-multi-sessions.js src/server.js src/admin.js public/app.js public/style.css test/waha-multi-sessions.test.js test/waha-pilot.test.js test/waha-preflight.test.js

git commit -m "Etapa 4.4 - Preflight e autorizacao individual do piloto"

git push
```

O deploy é somente do backend `wpp-auto` e dos arquivos estáticos servidos por ele. Não altere imagem, variáveis ou volume do serviço `waha`.

## Validação após o deploy

1. Confirme que `wpp-auto` está Online.
2. Entre no painel administrativo.
3. Na linha Bragança (`forp_01`), clique em **Pré-verificar piloto**.
4. Não clique em Conectar, Mostrar QR, Reconectar ou Ativar piloto nesta etapa.
5. Como ainda não há autorização registrada nem sessão comercial pareada, é esperado que a tela mostre pendências de autorização, sessão, identidade e interruptor mestre. Isso não é falha do deploy.

O pré-check é somente leitura: não cria sessão, não inicia pareamento, não envia mensagens e não altera flags.

## O que enviar para a próxima etapa

Informe o resumo exibido no painel para `forp_01`:

- status geral;
- quantidade de bloqueios e pendências;
- status das verificações API WAHA, motor, armazenamento, webhook, cadastro e perfil.

Não envie QR Codes, tokens, API keys, URLs de banco ou telefones completos.

## Limite desta etapa

A Etapa 4.4 não autoriza o piloto e não declara que o atendimento comercial está pronto. A conexão da linha e qualquer envio automático exigem autorização escrita da FORP, referência vinculada ao número, validação técnica concluída e uma etapa posterior de operação controlada.
