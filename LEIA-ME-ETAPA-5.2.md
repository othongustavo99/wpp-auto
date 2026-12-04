# 40Hz Connect — Etapa 5.2
## Revisão funcional: fechamentos por data e horário

Base: Etapa 5.1, árvore `main` consultada no GitHub (`f5a98188dcf56636c299a6c8fa9fbee46534f330`). A base de trabalho foi reconstruída a partir dos ZIPs anteriores; os hashes dos arquivos centrais da Etapa 5.1 foram conferidos contra o GitHub. A execução local antes das alterações teve 169 aprovados, zero falhas e um teste ignorado.

### Mudança

O calendário da Etapa 5.1 trabalhava apenas com dias completos. Agora cada exceção tem hora inicial e hora final opcional, no fuso do servidor (padrão America/Sao_Paulo). A hora inicial é inclusiva; a final, exclusiva. Uma hora final vazia representa 24:00 da data final. Para um intervalo de vários dias, o fechamento é contínuo, não se repete diariamente. A migração 014 preserva as exceções antigas com 00:00–24:00 e não altera sessões, perfis, credenciais ou filas.

O motor de teste e o comercial compartilham a decisão de calendário, que agora considera também a hora atual. A prioridade unidade > estado > empresa, o menu regional, a deduplicação de avisos espontâneos por contato/unidade/dia e os bloqueios de produção permanecem os mesmos. Para evitar ambiguidade nesta etapa, mantém-se a restrição de não permitir duas exceções ativas de mesma abrangência com datas coincidentes, mesmo que os horários não coincidam. Não há alteração dos horários semanais. A prévia usa a data e a hora escolhidas para as exceções; o seletor Dentro/Fora do expediente continua simulando o horário semanal. O estado exibido na lista reflete a última consulta ao servidor; clique em Atualizar calendário para atualizar.

### Aplicação

1. Faça backup da pasta do projeto. Extraia o ZIP na raiz do `40hzconnect`, substituindo somente os arquivos incluídos e preservando `.git`, `.env`, `node_modules`, banco e WAHA.
2. No PowerShell do VS Code:

```powershell
npm test
node --check src/closures.js
node --check src/admin.js
node --check src/persistence.js
node --check public/app.js
node --check test/closures.test.js
node --check test/persistence.test.js
```

Resultado local: 172 testes encontrados, 171 aprovados, 0 falhas, 1 ignorado (PostgreSQL real sem TEST_DATABASE_URL). Verificações de sintaxe e referências de identificadores HTML também passaram. Não execute testes de integração contra o banco de produção.

3. Se os testes passarem:

```powershell
git add src/closures.js src/admin.js src/persistence.js public/app.js public/index.html migrations/014_closure_times.sql test/closures.test.js test/persistence.test.js LEIA-ME-ETAPA-5.2.md RESUMO-ETAPA-5.2.txt
git commit -m "Etapa 5.2 - excecoes de funcionamento por horario"
git push
```

O Railway aplicará a migração 014 ao iniciar o serviço 40Hz Connect. Não há dependências novas nem variáveis novas; não reinicie o WAHA. Não apague volumes ou sessões. Mantenha WAHA_AUTOMATION_ENABLED=false, FORP_WAHA_AUTOMATION_ENABLED=false e FORP_PRODUCTION_ENABLED=false durante a validação somente pela prévia. Não conecte as linhas comerciais.

### Validação após deploy

- Confira a saúde do 40Hz Connect, a existência das exceções anteriores e as três sessões comerciais preparadas/paradas.
- Na seção Exceções de funcionamento, crie uma exceção de demonstração com nome TESTE, abrangência Toda a FORP, data inicial e final 15/12/2026, hora inicial 11:00 e hora final vazia. Mensagem: `TESTE — devido à confraternização, hoje a FORP encerrou o atendimento às 11h. Retornaremos no próximo dia de funcionamento.` Se houver uma exceção ativa de mesmo escopo nessa data, use uma data livre para a demonstração, sem modificar a configuração definitiva.
- Na prévia, escolha Dentro do expediente, data 15/12/2026 e hora 10:59: mensagem normal. Hora 11:00: aviso especial. Dia 16/12/2026, 08:00: mensagem normal. Confira Bragança, Joanópolis e as três escolhas do menu regional. Ajuste a data do teste se tiver escolhido outra data livre.
- Desative a exceção de demonstração quando concluir. Nenhum evento definitivo foi pré-cadastrado. A abrangência real da confraternização deve ser confirmada pela FORP antes de cadastrar o evento definitivo.
- Se desejar validar o WhatsApp real, somente após a prévia estar correta, use o número de teste e destinatário autorizado. Não habilite as linhas comerciais.

### Limites

O PostgreSQL real, o navegador e o envio no Railway não foram executados neste ambiente. Os testes automatizados cobrem o limite de horário, intervalo contínuo, validação, persistência simulada e prévia HTTP autenticada. Os horários semanais continuam configurados por perfil/número, não individualmente por unidade do perfil regional; esta é uma lacuna para revisão posterior se as unidades tiverem expedientes distintos. Esta etapa não altera segurança de pareamento, ativação ou recuperação de sessões.
