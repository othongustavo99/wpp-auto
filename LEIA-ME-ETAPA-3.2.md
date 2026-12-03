# 40Hz Connect — Etapa 3.2
## Gerenciador de três sessões WAHA independentes

Esta etapa adiciona ao painel administrativo o gerenciamento individual das três sessões comerciais cadastradas na Etapa 3.1.

**Importante:** o pacote não cria nem conecta automaticamente nenhuma sessão comercial durante o deploy. A criação só acontece quando um administrador autenticado clicar em **Conectar** no cartão correspondente. A automação continua desligada.

## 1. Pré-requisitos

- Etapa 3.1 aplicada e validada no PostgreSQL.
- Tabelas `connect_companies`, `connect_numbers` e `connect_waha_sessions` presentes.
- Serviços `wpp-auto`, `waha` e `Postgres` operacionais.
- A sessão `connect_test` continua separada.
- No Railway, manter `WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`.
- O WAHA continua com NOWEB e o volume montado em `/app/.sessions`.

Não é necessário alterar variáveis de ambiente nesta etapa.

## 2. Arquivos do pacote

| Caminho | Operação |
|---|---|
| `src/waha-multi-sessions.js` | **Adicionar** |
| `src/admin.js` | Substituir |
| `src/server.js` | Substituir |
| `public/index.html` | Substituir |
| `public/app.js` | Substituir |
| `public/style.css` | Substituir |
| `test/waha-multi-sessions.test.js` | **Adicionar** |
| `test/admin.test.js` | Substituir |

Os demais arquivos devem permanecer como estão. Em especial, não substitua `src/persistence.js`, `src/waha.js`, `src/waha-registry.js` ou a migração 008: eles pertencem à etapa anterior e já foram validados.

## 3. Aplicação local

1. Baixe e extraia `40hzconnect_etapa3_2.zip`.
2. Copie os arquivos para a raiz do projeto, mantendo as pastas `src`, `public` e `test`.
3. Substitua os quatro arquivos indicados e adicione os dois arquivos novos.
4. Não execute `npm install`: não há dependências novas.
5. Rode:

```powershell
npm test
```

Resultado esperado nesta base:

```text
# tests 84
# pass 83
# fail 0
# skipped 1
```

O teste ignorado continua sendo o teste de integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` configurada localmente. Os novos testes de sessões usam mocks e não criam sessões reais no WAHA.

## 4. Publicação

Confirme no Railway que `WAHA_AUTOMATION_ENABLED=false` no serviço `wpp-auto`.

Depois execute no terminal, a partir da pasta do projeto:

```powershell
git add src/waha-multi-sessions.js src/admin.js src/server.js public/index.html public/app.js public/style.css test/waha-multi-sessions.test.js test/admin.test.js

git commit -m "Etapa 3.2 - Gerenciador de sessoes WAHA por numero"

git push
```

O Railway fará o deploy do `wpp-auto`. Não há alteração no serviço `waha`, na imagem Docker, no volume ou no PostgreSQL.

## 5. O que deve aparecer no painel

Depois do deploy, entre no painel administrativo e localize **Conexões WhatsApp — FORP**. Devem aparecer três cartões:

- Bragança Paulista — sessão `forp_braganca` — final 2444.
- Demais localidades — sessão `forp_demais` — final 0459.
- Joanópolis — sessão `forp_joanopolis` — final 3346.

Como nenhuma sessão comercial foi criada por este pacote, o resultado inicial esperado é:

- Estado: **Não criada**.
- Conexão administrativa: desabilitada.
- Automação: desativada.
- Botões de conexão disponíveis somente se o cadastro da linha estiver consistente e `WAHA_AUTOMATION_ENABLED=false`.

### Não clique em Conectar ainda

Nesta primeira validação, apenas confira se os três cartões aparecem corretamente e se continuam desativados. Não conecte um número comercial até escolhermos a primeira linha do piloto e confirmar a autorização operacional da FORP.

Quando houver autorização para conectar uma linha, o botão **Conectar** cria somente a sessão correspondente e solicita QR, caso necessário. O pareamento deve ser feito no WhatsApp oficial daquela unidade. As demais linhas não são iniciadas.

## 6. Controles adicionados

- **Atualizar sessões:** consulta o estado de cada sessão no WAHA e sincroniza o estado operacional no PostgreSQL.
- **Conectar:** cria ou inicia somente a sessão da linha selecionada e configura webhook com HMAC.
- **Mostrar QR:** só fica disponível quando aquela sessão está em `SCAN_QR_CODE`; a imagem é temporária e expira no painel.
- **Reconectar:** para e inicia novamente a sessão pertencente ao sistema, preservando autenticação.
- **Pausar sessão:** executa stop sem logout; não apaga credenciais nem o volume.

O sistema compara o número conectado com o número esperado. Se detectar identidade divergente em uma sessão própria, pausa a sessão e bloqueia a reconexão. Se já existir no WAHA uma sessão com o mesmo nome que não tenha o marcador de propriedade do 40Hz Connect, o sistema não a altera.

## 7. Verificação opcional no PostgreSQL

A consulta abaixo é somente leitura e confirma que o deploy não habilitou automação:

```sql
SELECT
  number_id,
  session_name,
  connection_enabled,
  automation_enabled,
  status
FROM connect_waha_sessions
WHERE number_id IN ('forp_01', 'forp_02', 'forp_03')
ORDER BY number_id;
```

Antes de conectar qualquer número, o esperado é `connection_enabled=false`, `automation_enabled=false` e `status=NOT_CONFIGURED`.

## 8. Limites desta etapa

- Esta etapa gerencia conexão e pareamento, mas **não processa mensagens comerciais**. O webhook WAHA continua sendo tratado pelo fluxo de teste existente; o motor comercial por sessão será desenvolvido na etapa seguinte.
- Não existe botão para ativar automação nesta etapa.
- Ainda não comprova envio/recebimento real dos três números.
- Não altera estados de conversa, horários ou mensagens.
- Não adiciona migrações nem dependências npm.

Depois de validar os três cartões no painel, envie o resultado em texto. A próxima etapa será integrar os webhooks e o motor de atendimento para selecionar perfil e número receptor corretamente, ainda mantendo automação comercial desativada até o piloto aprovado.
