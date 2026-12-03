# 40Hz Connect — Etapa 4.5
## Registro auditável da autorização escrita do piloto

### Objetivo

Esta etapa cria um registro de autorização por linha no PostgreSQL e um formulário protegido no painel administrativo. **Nesta versão, somente `forp_01` (Bragança Paulista, final 2444) pode receber o registro do primeiro piloto.**

A etapa NÃO cria uma sessão WAHA, NÃO conecta o WhatsApp, NÃO gera QR Code, NÃO envia mensagens e NÃO liga a automação.

> Registre a autorização somente depois que a autorização escrita real tiver sido recebida da FORP. A confirmação no formulário é uma declaração do administrador; o sistema não autentica o documento nem substitui a aprovação da FORP.

### Dados armazenados

O PostgreSQL guarda somente:

- identificador ou protocolo do documento;
- cargo ou área responsável pela autorização (não exige nome pessoal);
- data do documento;
- data/hora do registro;
- estado de revogação e, quando aplicável, o motivo.

O documento, e-mail, anexos, dados de clientes e conteúdo de conversas não são enviados nem armazenados por esse formulário. O campo `recorded_by` identifica o tipo de acesso (`admin`), não um usuário individual; o painel ainda utiliza a credencial administrativa compartilhada existente.

### Arquivos incluídos

| Arquivo | Operação |
|---|---|
| `.env.example` | Substituir |
| `migrations/011_pilot_authorizations.sql` | Adicionar |
| `src/persistence.js` | Substituir |
| `src/waha-multi-sessions.js` | Substituir |
| `src/server.js` | Substituir |
| `src/admin.js` | Substituir |
| `public/app.js` | Substituir |
| `public/style.css` | Substituir |
| `test/persistence.test.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |
| `test/waha-pilot.test.js` | Substituir |
| `test/waha-preflight.test.js` | Substituir |
| `test/waha-authorization.test.js` | Adicionar |

Não substitua outros arquivos. Esta é uma atualização incremental sobre a Etapa 4.4.

### 1. Aplicar os arquivos

Extraia o ZIP na pasta principal do projeto e mescle as pastas `migrations`, `src`, `public` e `test`, substituindo apenas os arquivos listados acima.

### 2. Testar localmente

No terminal do VS Code:

```powershell
npm test
```

Resultado esperado desta versão:

```text
# tests 135
# pass 134
# fail 0
# skipped 1
```

O único teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` apontar para um banco de testes descartável. Não configure essa variável com o Postgres de produção.

Não há dependências novas; não é necessário `npm install`.

### 3. Conferir variáveis no Railway

No serviço `wpp-auto`, mantenha:

```text
WAHA_AUTOMATION_ENABLED=false
FORP_WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

As antigas variáveis `FORP_PILOT_APPROVAL_REFERENCE` e `FORP_PILOT_APPROVAL_NUMBER_ID` deixaram de ser utilizadas. Caso tenham sido criadas em etapas anteriores, remova-as ou deixe-as vazias. A fonte oficial da autorização passa a ser a tabela `connect_pilot_authorizations`.

Não altere variáveis do serviço `waha`, o volume `/app/.sessions` ou a imagem Docker do WAHA.

### 4. Publicar

```powershell
git add .env.example migrations/011_pilot_authorizations.sql src/persistence.js src/waha-multi-sessions.js src/server.js src/admin.js public/app.js public/style.css test/persistence.test.js test/waha-multi-sessions.test.js test/waha-pilot.test.js test/waha-preflight.test.js test/waha-authorization.test.js

git commit -m "Etapa 4.5 - Registro auditável de autorização do piloto"

git push
```

O backend executará a migração `011_pilot_authorizations` no boot. Não execute o SQL manualmente.

### 5. Confirmar a migração no Railway

Em Railway → serviço Postgres → Database → Data → Query, execute:

```sql
SELECT id, applied_at
FROM connect_migrations
WHERE id = '011_pilot_authorizations';
```

Deve aparecer uma linha.

Antes de receber a autorização escrita, a consulta abaixo deve retornar zero linhas:

```sql
SELECT number_id, approval_reference, approver_role, document_date,
       recorded_at, revoked_at, revoked_reason
FROM connect_pilot_authorizations
WHERE number_id = 'forp_01'
ORDER BY recorded_at DESC;
```

### 6. Conferir o painel

1. Entre no painel 40Hz Connect.
2. Na seção **Conexões WhatsApp — FORP**, localize Bragança Paulista.
3. Deve aparecer o botão **Registrar autorização escrita**.
4. O formulário pede protocolo/referência, cargo/área responsável e data do documento, além de uma confirmação expressa.
5. **Não preencha o formulário sem já ter recebido a autorização escrita real da FORP.** Se ainda não recebeu, deixe a autorização pendente e encerre a etapa depois de verificar que o formulário aparece.

O formulário não aceita registrar autorização para `forp_02` ou `forp_03` nesta fase. Não preencha dados fictícios para avançar.

Se a autorização real já tiver sido recebida, registre somente a referência do documento, a área/cargo responsável e a data. Não cole o documento ou e-mail no sistema.

### 7. O que acontece depois do registro

Registrar a autorização não cria sessão e não ativa automação. A conexão ainda depende de clique individual em **Conectar**, confirmação de identidade do número correto e das demais verificações do painel. O interruptor mestre continua desligado.

Se uma autorização registrada precisar ser retirada, use **Revogar autorização**. A operação mantém histórico no banco, pausa a automação daquela linha e expira itens pendentes da fila; a conexão WAHA existente é preservada para não executar logout no aparelho.

### Critério de aceite da Etapa 4.5

- suíte local: 134 aprovados, 0 falhas, 1 ignorado;
- migração 011 registrada no banco;
- painel exibe o formulário somente para Bragança;
- nenhuma sessão comercial foi criada por esta etapa;
- `WAHA_AUTOMATION_ENABLED=false`;
- `FORP_WAHA_AUTOMATION_ENABLED=false`;
- automação comercial segue desativada.

### Próxima etapa

Etapa 4.6 — conexão controlada de `forp_braganca`, somente depois de existir autorização escrita real registrada para essa linha. A conexão/pareamento será uma ação separada e explícita; as outras duas linhas permanecerão bloqueadas.
