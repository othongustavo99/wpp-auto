# 40Hz Connect — Etapa 5.5
## Revisão de segurança e autorização conjunta das três linhas

Base: Etapa 5.4, árvore main do GitHub `dc2f38a4785a961d0db83279d60e8ef8df72502f`. A base local foi reconstruída a partir dos pacotes anteriores e os arquivos relevantes confrontados com os hashes do GitHub. O pacote contém apenas arquivos modificados e estes dois documentos.

### Alterações

- Registro conjunto: quando as três linhas estão cadastradas e não têm autorização ativa, o cartão de Bragança apresenta **Registrar autorização dos três números**. O administrador informa uma única referência, cargo/área responsável, data e confirmação expressa de que o documento cobre os três números. A API autenticada e protegida por CSRF faz um único INSERT SQL, com três registros por número e a mesma referência. O índice único de autorização ativa impede duplicação e a instrução é atômica no PostgreSQL: conflito em qualquer linha rejeita o lote. Não se armazena o documento nem se solicita upload. Se houver registro parcial anterior, o fluxo individual continua disponível para as linhas restantes, desde que cobertas pela autorização real.
- As sessões e interruptores não são alterados pelo registro. O primeiro piloto comercial continua restrito a Bragança Paulista. A revogação permanece individual: se a FORP retirar o documento inteiro, revogue a autorização em todos os três cartões. Revogar desarma conexão e automação no banco e expira a fila da linha, sob a trava do worker; o monitor tenta parar a sessão WAHA correspondente. Confira a parada real no painel. Não apague o volume nem use logout.
- A ativação comercial confere novamente a autorização dentro da transação que compartilha a trava de revogação. Enfileiramento e seleção de tarefas comerciais exigem autorização ativa no banco. O motor de teste e o comercial não podem ser habilitados simultaneamente; configuração conflitante impede a inicialização do backend.
- O formulário aberto é preservado durante atualização periódica do painel e mudança de visibilidade da aba. A atualização manual ainda pode fechá-lo.

### Aplicação

Extraia na raiz do projeto `40hzconnect`, depois de preservar uma cópia. Não substitua `.git`, `.env`, `node_modules` ou credenciais. No PowerShell:

```powershell
npm test
node --check src/admin.js
node --check src/waha.js
node --check src/waha-multi-sessions.js
node --check src/waha-commercial-automation.js
node --check public/app.js

git add src/admin.js src/waha.js src/waha-multi-sessions.js src/waha-commercial-automation.js public/app.js test/waha-authorization.test.js test/waha-pilot.test.js test/waha-commercial-automation.test.js test/waha.test.js LEIA-ME-ETAPA-5.5.md RESUMO-ETAPA-5.5.txt
git commit -m "Etapa 5.5 - seguranca e autorizacao conjunta FORP"
git push
```

Não há dependência nova, migração SQL ou variável nova. Não reinicie o WAHA. Mantenha WAHA_AUTOMATION_ENABLED=false, FORP_WAHA_AUTOMATION_ENABLED=false e FORP_PRODUCTION_ENABLED=false.

### Validação no Railway (sem autorização fictícia)

1. Confirme que o deploy ficou saudável. Verifique integração: sessão de teste independente e três comerciais paradas, próprias e sem automação.
2. Atualize sessões. No cartão de Bragança deve aparecer **Registrar autorização dos três números**; os outros dois indicam o registro conjunto. Não clique em confirmar abertura do formulário se o documento ainda não foi recebido. Nenhuma autorização deve ser registrada nesta validação.
3. Execute novamente as três pré-verificações. Esperamos zero bloqueios e as cinco pendências intencionais da etapa anterior. Se houver divergência, investigue antes de parear.
4. Depois da autorização escrita real, na etapa 6.0, registre a referência uma única vez. A aprovação precisa cobrir os números oficiais finais 2444, 0459 e 3346, conexão e automação controlada. Preserve o documento original fora do painel. Confirme os três cartões autorizados e parados. Ainda não ligue o interruptor mestre; o pareamento deve ser feito de forma controlada, linha por linha.

### Revisão e limites

Na revisão dirigida foram conferidos os controles de login e CSRF da API administrativa, HMAC de webhooks, validação de identidade/propriedade WAHA, restrição de piloto único, fila e autorização. Não é auditoria independente nem teste de intrusão. Os testes locais da base antes das alterações: 182, 181 aprovados, 0 falhas, 1 ignorado. Após as alterações: 188, 187 aprovados, 0 falhas, 1 ignorado (PostgreSQL real requer TEST_DATABASE_URL). Os testes de registro em lote, conflitos e fila usam mocks; a instrução SQL, integração no PostgreSQL real e interface no navegador ainda precisam ser verificadas. A prova de persistência após reinício do container WAHA e a conexão comercial real permanecem pendentes. O expediente semanal é por perfil, não individualizado por unidade regional; confirme se atende ao funcionamento real antes de ativar essas unidades. As exceções de funcionamento individuais continuam disponíveis. WAHA é não oficial, com risco de desconexão ou bloqueio; autorização formal não elimina esse risco. Nenhum número comercial foi acessado, nenhuma autorização foi criada, nem houve alteração direta no GitHub ou Railway.
