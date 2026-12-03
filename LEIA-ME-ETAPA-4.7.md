# 40Hz Connect — Etapa 4.7
## Preparação independente das três linhas FORP

Esta etapa prepara a arquitetura operacional das três linhas comerciais da FORP sem exigir que a autorização formal já tenha sido emitida e sem vincular nenhum WhatsApp real.

### O que muda

- Bragança, Demais localidades e Joanópolis podem ter suas sessões WAHA preparadas individualmente.
- **Preparar conexão** cria a sessão WAHA com `start: false`, em `STOPPED`. Isso não abre WhatsApp Web, não solicita QR Code, não pede código de vinculação e não registra a linha como conectada.
- **Iniciar pareamento** continua bloqueado até existir autorização escrita real registrada para a linha correspondente.
- QR Code, código de vinculação e reconexão continuam exigindo autorização ativa para a linha.
- Sessões próprias das outras unidades passam a coexistir. A validação continua bloqueando sessões com nome conhecido mas metadados de propriedade divergentes.
- Os cartões mostram que a autorização está pendente e distinguem preparação de pareamento.
- A automação comercial continua desligada. O primeiro piloto de automação segue restrito a Bragança e a regra de piloto único permanece no banco.

### Limites desta etapa

- Não registra autorização fictícia.
- Não conecta números de WhatsApp, não gera QR e não acessa contas de WhatsApp durante a preparação parada.
- Não altera `WAHA_AUTOMATION_ENABLED`, `FORP_WAHA_AUTOMATION_ENABLED` ou `FORP_PRODUCTION_ENABLED`.
- Não libera automação simultânea nas três linhas. A expansão da ativação comercial será tratada depois da validação controlada do primeiro piloto.

### Arquivos do pacote

| Arquivo | Operação |
|---|---|
| `src/waha-multi-sessions.js` | Substituir |
| `public/app.js` | Substituir |
| `test/waha-multi-sessions.test.js` | Substituir |
| `test/waha-preflight.test.js` | Substituir |
| `test/waha-authorization.test.js` | Substituir |
| `test/waha-pilot.test.js` | Substituir |

Sem migração SQL e sem dependências novas. Não execute `npm install`.

### Aplicação

1. Faça backup da pasta atual.
2. Extraia o ZIP na raiz do repositório `40hzconnect`, substituindo os cinco arquivos listados.
3. Execute:

```powershell
npm test
node --check src/waha-multi-sessions.js
node --check public/app.js
```

Resultado esperado nesta base: **148 testes encontrados, 147 aprovados, 0 falhas e 1 ignorado**. O teste ignorado depende de `TEST_DATABASE_URL` apontando para um PostgreSQL de testes isolado.

4. Confira `git status`. Se houver arquivos da etapa anterior ainda modificados (especialmente `src/waha-multi-sessions.js`, `public/app.js` e `test/waha-multi-sessions.test.js`), inclua também essas alterações já aplicadas no mesmo commit; não descarte as mudanças da Etapa 4.6.2.
5. Faça commit e push:

```powershell
git add src/waha-multi-sessions.js public/app.js test/waha-multi-sessions.test.js test/waha-preflight.test.js test/waha-authorization.test.js test/waha-pilot.test.js
git commit -m "Etapa 4.7 - preparacao independente das tres linhas FORP"
git push
```

O Railway fará o deploy conforme a configuração atual do repositório. Não altere o serviço WAHA, engine NOWEB, volume nem mount path `/app/.sessions`.

### Depois do deploy

1. Abra o painel e atualize os cartões das três linhas.
2. Execute a pré-verificação de cada linha.
3. Quando todas estiverem sem bloqueios, use **Preparar conexão** em cada cartão. Cada uma deverá ficar em `STOPPED / Preparada`.
4. Não clique em **Iniciar pareamento**, QR ou código de vinculação antes de receber a autorização escrita da FORP.
5. Quando houver um documento que cubra expressamente os três números/unidades, registre a mesma referência, data e área responsável em cada cartão. Só depois disso será permitido iniciar o pareamento de cada unidade, quando o responsável estiver com o celular pronto.

As três sessões podem permanecer preparadas e paradas. A conexão real, a identidade do WhatsApp e o comportamento de mensagens só poderão ser validados após a autorização e o pareamento de cada número.
