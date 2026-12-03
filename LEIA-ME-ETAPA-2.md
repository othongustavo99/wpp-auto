# 40Hz Connect — Etapa 2.1: diagnóstico somente leitura do WAHA

**Base de origem:** commit `f7e8d29` — `Fase 12.1 - Atendimento por unidade`  
**Objetivo:** identificar a versão real da imagem WAHA, o engine em execução, as configurações NOWEB, a saúde do volume de sessões e o tempo de atividade do serviço, antes de decidir por qualquer atualização.

## Arquivos deste pacote

Substitua estes arquivos na raiz do projeto:

- `src/waha.js`
- `public/app.js`

Adicione este novo teste:

- `test/waha-runtime-diagnostics.test.js`

Não substitua outros arquivos. Não copie pastas `.git`, `node_modules` ou `.env` a partir deste pacote.

## O que foi alterado

O diagnóstico administrativo do painel passa a consultar, somente por HTTP GET:

- `GET /ping`
- `GET /health`
- `GET /api/server/version`
- `GET /api/server/status`
- `GET /api/server/environment?all=false`
- `GET /api/sessions?all=true` (já utilizado pelo diagnóstico anterior)

A resposta apresentada no painel é filtrada. O código não devolve API keys, tokens, URLs de banco de dados, segredos HMAC, QR Codes ou números de telefone completos. A identificação da sessão continua limitada a `connect_test`.

**Este pacote não inicia, para, reinicia, cria, desconecta ou pareia sessões. Também não envia mensagens.**

## O que NÃO fazer nesta etapa

- Não alterar `WHATSAPP_DEFAULT_ENGINE`.
- Não alterar `WAHA_NOWEB_WA_VERSION` ou `WAHA_NOWEB_WA_VERSION_FORCE`.
- Não trocar a imagem Docker do serviço WAHA ainda.
- Não remover, recriar ou alterar o volume `waha-volume`.
- Não executar reset/logout da sessão.
- Não escanear um QR novamente sem instrução específica.
- Manter `WAHA_AUTOMATION_ENABLED=false`.
- Não conectar números comerciais da FORP.

A decisão de atualizar o WAHA será tomada depois de identificarmos a versão atualmente instalada e correlacionarmos isso com os logs reais.

## Aplicação no VS Code (Windows)

1. Faça uma cópia de segurança da pasta atual do projeto ou confirme que o Git está limpo.
2. Extraia o ZIP.
3. Copie a pasta `src` para a raiz do projeto, aceitando substituir `src/waha.js`.
4. Copie a pasta `public` para a raiz do projeto, aceitando substituir `public/app.js`.
5. Copie a pasta `test` para a raiz do projeto, adicionando o novo arquivo de teste.
6. No terminal integrado do VS Code, execute:

```powershell
npm test
```

Não há dependências novas; `npm ci` não é necessário para esta etapa.

### Resultado esperado

```text
# tests 70
# pass 69
# fail 0
# skipped 1
```

O teste ignorado continua sendo a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL`.

Se houver falhas, não faça deploy. Envie o erro completo do terminal, retirando eventuais dados privados.

## Deploy no Railway

Se o serviço `wpp-auto` está conectado ao GitHub com deploy automático:

```powershell
git add src/waha.js public/app.js test/waha-runtime-diagnostics.test.js
git commit -m "Etapa 2.1 - Diagnostico somente leitura WAHA"
git push
```

Aguarde o deploy do **backend `wpp-auto`** terminar. Não é necessário reiniciar o serviço WAHA nesta etapa.

## Como coletar o diagnóstico

1. Abra o painel administrativo do 40Hz Connect (`/admin`).
2. Entre com sua senha de administrador.
3. Na seção **Diagnóstico do WAHA**, clique em **Verificar integração**.
4. Aguarde os cartões serem atualizados.
5. Salve uma captura da tela com os resultados.

O painel deverá mostrar:

- resposta do ping;
- versão da imagem WAHA e engine real;
- engine configurada e versão WhatsApp Web configurada;
- backend de armazenamento de sessão;
- saúde do WAHA e caminho do armazenamento de sessões;
- tempo desde o último início do WAHA;
- estado da sessão `connect_test` e correspondência de identidade.

## O que enviar para continuar a Etapa 2

Envie:

1. A captura da seção **Diagnóstico do WAHA** depois da atualização do backend.
2. Os logs do serviço `waha` desde a inicialização mais recente, principalmente linhas com versão da imagem, NOWEB, `connect_test`, `Connection Failure`, `Stream Errored`, `FAILED`, `WORKING` e reconexões.
3. A identificação da imagem/tag Docker configurada no serviço Railway `waha`, se estiver visível.

Antes de enviar logs ou capturas, oculte API keys, tokens, cookies, QR Codes, URLs com credenciais e números completos. Não envie o `.env` nem copie as variáveis secretas no chat.

Com esses dados será possível decidir se a próxima ação é corrigir a configuração atual, atualizar a imagem WAHA para uma versão específica ou investigar um problema de autenticação/conectividade do WhatsApp. Só depois disso faremos um procedimento controlado de reconexão e teste de envio/recebimento.
