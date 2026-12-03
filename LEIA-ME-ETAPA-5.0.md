# 40Hz Connect — Etapa 5.0
## Diagnóstico privado das quatro sessões WAHA

Esta etapa parte da versão com a Etapa 4.9 aplicada. O pacote contém apenas arquivos novos ou alterados; não inclui `.git`, `node_modules`, `.env`, credenciais ou arquivos de sessão WAHA.

## O que mudou

1. O botão **Verificar integração** continua usando a rota administrativa autenticada e somente consultas GET ao WAHA.
2. O diagnóstico passa a mostrar as quatro sessões conhecidas: `connect_test`, `forp_braganca`, `forp_demais` e `forp_joanopolis`.
3. Para cada sessão, mostra apenas nome conhecido, rótulo, estado WAHA normalizado e, quando aplicável, confirmação booleana dos metadados de propriedade do 40Hz Connect.
4. Para `connect_test`, mostra apenas o resultado da comparação da identidade com o número esperado; o telefone completo nunca é devolvido.
5. Sessões desconhecidas do WAHA são ignoradas. Status não reconhecidos são reduzidos a `UNKNOWN`.
6. A resposta não devolve `me.id`, telefones, metadados brutos, webhooks, chaves HMAC, credenciais ou configurações internas.
7. Se o GET `/api/sessions?all=true` falhar, o painel mostra a listagem como indisponível/erro, sem inventar estados.

## Aplicação

1. Faça uma cópia de segurança da pasta atual do projeto.
2. Extraia o ZIP na **raiz** do projeto `40hzconnect`, preservando a estrutura `src/`, `public/` e `test/` e substituindo os arquivos correspondentes.
3. No PowerShell, dentro da raiz do projeto, execute:

```powershell
npm test

node --check src/waha.js
node --check public/app.js
node --check test/waha-runtime-diagnostics.test.js

git add src/waha.js public/app.js public/index.html test/waha-runtime-diagnostics.test.js LEIA-ME-ETAPA-5.0.md RESUMO-ETAPA-5.0.txt

git commit -m "Etapa 5.0 - diagnostico privado das quatro sessoes WAHA"

git push
```

Não é necessário executar `npm install` e não há migração SQL nesta etapa.

## Segurança e limites

- A consulta usa `GET /api/sessions?all=true`, autenticado com a chave WAHA já configurada no backend.
- Nenhum endpoint de iniciar, parar, reiniciar, logout, QR, código de vinculação ou envio de mensagem é chamado pelo diagnóstico.
- O WAHA permanece privado na rede Railway; não gere domínio público.
- Mantenha `WAHA_AUTOMATION_ENABLED=false`, `FORP_WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`.
- Não clique em Start, Restart, Reconnect, QR ou código de vinculação para executar esta etapa.

## Validação depois do deploy

Abra o painel administrativo e clique em **Verificar integração**. O resultado mostrará `connect_test` e as três sessões comerciais. Envie o resultado para conferirmos se elas existem no WAHA e quais estados estão persistidos. O diagnóstico é somente leitura e não substitui uma verificação posterior de persistência real após reinicialização.
