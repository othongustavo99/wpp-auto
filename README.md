# 40Hz Connect — Fase 12 · Correção 12.1 (v0.12.1)

## Objetivo

Ajustar o atendimento da FORP para que a conversa permaneça sempre no número de WhatsApp em que o cliente iniciou o contato. **Não existem links `wa.me`, encaminhamento para outro número ou transferência para conversas externas.**

## Comportamento confirmado

| Número de entrada | Comportamento | Conversa |
|---|---|---|
| `(11) 99990-3346` | Saudação exclusiva da unidade Bragança Paulista | Continua neste número |
| `(11) 91462-2444` | Saudação exclusiva da unidade Joanópolis | Continua neste número |
| `(35) 98885-0459` | Menu com Cambuí, Monte Verde e Camanducaia | Continua neste número após a seleção |

### Menu do número regional (final 0459)

A ordem aprovada é:

1. Cambuí
2. Monte Verde
3. Camanducaia

Depois da escolha, o bot envia uma segunda saudação identificando a unidade selecionada. Essa seleção fica registrada na sessão do atendimento no PostgreSQL; a conversa continua no mesmo WhatsApp `0459`. Em seguida, o robô deixa a conversa para a equipe humana e não responde a cada mensagem. O cliente pode enviar `MENU` para reabrir a seleção.

## O que mudou nesta correção

- Removidos os links externos e a lógica de números de destino por unidade.
- Removida a seção **WhatsApp de destino** do painel administrativo.
- Removidas as rotas administrativas que cadastravam telefones externos de unidade.
- O número `0459` mantém Cambuí, Monte Verde e Camanducaia na mesma conversa.
- A confirmação após a escolha informa claramente a unidade e que o atendimento continua neste mesmo WhatsApp.
- Bragança e Joanópolis permanecem com saudações diretas, sem menu.
- A ordem do menu regional foi ajustada para Cambuí, Monte Verde e Camanducaia.
- A migração `006_in_chat_unit_selection.sql` atualiza os textos-padrão antigos no PostgreSQL e limpa os telefones de destino obsoletos da coluna legada, se ela existir.
- A coluna `destination_phone` pode permanecer fisicamente no banco antigo, mas o código desta versão não a consulta nem a utiliza. Não é necessário apagar ou recriar o banco.

## Atualização do projeto

1. Faça backup do repositório e do PostgreSQL.
2. Extraia este ZIP sobre a raiz do projeto atual, substituindo os arquivos. Preserve a pasta `.git` e arquivos privados (`.env`).
3. No terminal do VS Code, execute:

   ```powershell
   npm ci
   npm test
   ```

4. Envie as alterações ao GitHub:

   ```powershell
   git add .
   git commit -m "Fase 12.1 - Atendimento na mesma conversa"
   git push
   ```

5. O Railway fará o deploy. O backend executará automaticamente a migração 006. Não exclua nem recrie o PostgreSQL, o serviço WAHA ou o volume de sessões.

## Variáveis e configuração

- Não são necessárias novas variáveis.
- `WHATSAPP_PROVIDER=waha` e `WHATSAPP_DEFAULT_ENGINE=NOWEB` permanecem como estão.
- Mantenha `FORP_PRODUCTION_ENABLED=false` durante os testes com a sessão piloto.
- `WAHA_AUTOMATION_ENABLED` pode ser habilitada apenas durante um teste controlado e restrito ao destinatário autorizado.
- Se existir a variável antiga `FORP_BRANCH_ROUTES`, ela deixou de ser usada pelo código. Pode ser removida do Railway após o deploy, sem substituí-la por outra.

## Teste controlado

Use somente a sessão de teste já pareada e o destinatário de teste autorizado. Não conecte os números comerciais nem use dados de pacientes.

1. Com `FORP_TEST_PROFILE=forp_02`, envie `Olá` ou `MENU` para a sessão de teste.
2. O menu deve apresentar: `1 — Cambuí`, `2 — Monte Verde`, `3 — Camanducaia`.
3. Envie `1`. O bot deve confirmar que o atendimento é referente à unidade Cambuí e que continua pelo mesmo WhatsApp.
4. Envie outra mensagem comum. O bot não deve responder automaticamente; a conversa fica para a equipe humana.
5. Envie `MENU`. O menu deve ser apresentado novamente.
6. Repita com `2` e `3`, confirmando Monte Verde e Camanducaia.
7. Para testar saudações diretas, altere temporariamente `FORP_TEST_PROFILE` para `forp_01` (Bragança) e `forp_03` (Joanópolis), sempre usando a sessão de teste e o destinatário autorizado. Esses valores apenas simulam os perfis; não conectam os números oficiais.
8. Ao terminar, defina `WAHA_AUTOMATION_ENABLED=false`.

## Segurança e limites

- Os três números comerciais da FORP permanecem sem ativação nesta fase.
- O piloto opera uma única sessão WAHA (`connect_test`) por vez; o suporte a três sessões comerciais simultâneas será tratado em etapa própria.
- WAHA/NOWEB é integração não oficial, sujeita a desconexões, mudanças do WhatsApp e possível bloqueio. A FORP deve aprovar conscientemente esse risco antes da produção.
- O estado da escolha de unidade é persistido no PostgreSQL por contato e número de entrada.
- A automação não detecta se um atendente está efetivamente disponível; o aviso de equipe ocupada é configurável manualmente.

## Validação local

- **58 testes aprovados.**
- **1 teste de integração com PostgreSQL real ignorado** porque `TEST_DATABASE_URL` não foi configurada neste ambiente. A migração e a persistência real ainda precisam ser verificadas no Railway após o deploy.
- A validação final de mensagens deve ser feita com os dois telefones de teste antes de qualquer número comercial.
