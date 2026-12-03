# 40Hz Connect — Etapa 4.3
## Controle seguro de piloto comercial por uma única linha

Esta etapa adiciona controles administrativos e uma trava no PostgreSQL para permitir, futuramente, um piloto comercial controlado com **no máximo uma linha FORP ativa por vez**.

**Esta entrega NÃO autoriza iniciar o piloto.** O interruptor mestre permanece desligado e nenhuma sessão comercial deve ser ativada nesta etapa.

## O que muda

- Novo interruptor mestre `FORP_WAHA_AUTOMATION_ENABLED`, desligado por padrão.
- Ativação/desativação da automação por linha no painel, com confirmação explícita do identificador.
- Ativação só é permitida se a sessão WAHA pertencer ao 40Hz Connect, estiver `WORKING`, tiver identidade exatamente igual ao número cadastrado e o perfil estiver habilitado.
- O painel bloqueia as outras linhas quando já existe um piloto válido.
- Índice único parcial no PostgreSQL impede mais de uma linha com `automation_enabled=true` simultaneamente.
- Pausar uma linha aguarda o worker de envio liberar o lock, desativa a automação e expira itens `pending`/`processing` daquela linha; a conexão WhatsApp permanece ativa.
- Teste automatizado corrigido para falhar deterministicamente diante de adulteração de ciphertext.

## Arquivos e operações

Copie mantendo as pastas e substitua/adiciona:

| Caminho | Operação |
|---|---|
| `.env.example` | Substituir |
| `migrations/010_single_line_pilot.sql` | Adicionar |
| `src/persistence.js` | Substituir |
| `src/admin.js` | Substituir |
| `src/server.js` | Substituir |
| `src/waha-multi-sessions.js` | Substituir |
| `public/app.js` | Substituir |
| `public/index.html` | Substituir |
| `test/persistence.test.js` | Substituir |
| `test/waha-pilot.test.js` | Adicionar |
| `test/waha-commercial-automation.test.js` | Substituir |

Não substitua outros arquivos nesta etapa. Não há dependências novas.

## 1. Testes locais

Na pasta do projeto:

```powershell
npm test
```

Resultado desta versão:

```text
# tests 120
# pass 119
# fail 0
# skipped 1
```

O único teste ignorado é a integração com PostgreSQL real, que depende de `TEST_DATABASE_URL` configurada para um banco de teste isolado. Os testes simulados não comprovam o comportamento do banco real.

## 2. Variáveis do Railway

No serviço `wpp-auto`, mantenha explicitamente:

```text
FORP_WAHA_AUTOMATION_ENABLED=false
WAHA_AUTOMATION_ENABLED=false
FORP_PRODUCTION_ENABLED=false
```

`FORP_WAHA_AUTOMATION_ENABLED` é o novo interruptor mestre do piloto. Se a variável ainda não existir, adicione-a com `false`.

Não coloque nenhuma dessas variáveis em `true` nesta etapa. Não altere variáveis nem volume do serviço `waha`.

## 3. Publicar

```powershell
git add .env.example migrations/010_single_line_pilot.sql src/persistence.js src/admin.js src/server.js src/waha-multi-sessions.js public/app.js public/index.html test/persistence.test.js test/waha-pilot.test.js test/waha-commercial-automation.test.js

git commit -m "Etapa 4.3 - Controle seguro de piloto por linha"

git push
```

O Railway fará o deploy do `wpp-auto`. A migração 010 é executada pelo migrador na inicialização do backend. Não execute o SQL manualmente.

## 4. Conferir a migração no Railway

Em Postgres → Database → Data → Query, execute:

```sql
SELECT id, applied_at
FROM connect_migrations
WHERE id = '010_single_line_pilot';
```

Deve retornar exatamente uma linha.

Depois confira as três linhas:

```sql
SELECT
  number_id,
  connection_enabled,
  automation_enabled,
  status
FROM connect_waha_sessions
ORDER BY number_id;
```

E confirme que não existe piloto ativo:

```sql
SELECT count(*) AS active_pilots
FROM connect_waha_sessions
WHERE automation_enabled IS TRUE;
```

Resultado esperado nesta etapa: `active_pilots = 0`. Todas as linhas comerciais continuam com `automation_enabled=false`.

## 5. Conferir o painel

- Os três cartões de conexão continuam aparecendo.
- Cada cartão apresenta o estado da automação.
- Como `FORP_WAHA_AUTOMATION_ENABLED=false`, a ação **Ativar piloto nesta linha** deve permanecer bloqueada, com aviso da variável mestre.
- Não clique em conectar, gerar QR, reconectar ou ativar piloto como parte desta etapa.
- A sessão `connect_test` permanece separada.

## Critério de conclusão

A Etapa 4.3 estará validada quando o deploy estiver Online, a migração 010 aparecer em `connect_migrations`, a consulta mostrar três linhas desativadas e o painel mostrar o piloto bloqueado pelo interruptor mestre.

A ativação real de qualquer linha exige autorização operacional expressa da FORP e será feita em uma etapa de piloto separada. O sistema não inicia as sessões comerciais automaticamente.
