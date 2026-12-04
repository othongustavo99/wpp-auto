# 40Hz Connect — Etapa 5.4
## Preparação técnica das três linhas comerciais

Base: Etapa 5.3, árvore main do GitHub `75f8d43beed6478e33b475fb9f9f71235532ab08`. Os hashes dos oito arquivos modificados na base local conferem com o GitHub. O pacote inclui somente esses arquivos e os dois documentos desta etapa.

### Alterações

- O cadastro e o carregamento dos perfis exigem exatamente as unidades previstas para cada número. Não basta haver alguma unidade cadastrada. Ordem diferente dos IDs no banco não interfere na ordem do menu. Unidades extras, ausentes ou divergentes são rejeitadas; o sistema não corrige cadastros automaticamente.
- A pré-verificação de cada linha informa explicitamente quando a preparação técnica para a autorização está confirmada: sessão própria em STOPPED, sem conexão/automação administrativa, cadastro e perfil válidos, infraestrutura saudável, isolamento das sessões, motores de teste e comercial desligados e consulta de autorizações bem-sucedida.
- O formulário de autorização agora deixa claro que o documento pode abranger as três linhas, embora o registro seja individual. A mesma referência, data e área responsável podem ser registradas separadamente, **somente após o recebimento efetivo da autorização escrita**. Nenhum registro é criado automaticamente.
- O primeiro piloto comercial permanece restrito a Bragança Paulista. O pacote não amplia o escopo comercial, não pareia números e não altera o estado das sessões WAHA.

### Aplicação

1. Preserve uma cópia local do projeto. Extraia o ZIP na raiz do 40hzconnect, mantendo subpastas, .git, .env e arquivos privados.
2. No PowerShell, na raiz:

```powershell
npm test
node --check src/profiles.js
node --check src/waha-registry.js
node --check src/waha-multi-sessions.js
node --check public/app.js
```

Resultado local: 182 testes encontrados, 181 aprovados, 0 falhas, 1 ignorado (PostgreSQL real requer TEST_DATABASE_URL). Verificação sintática dos oito JS modificados aprovada.

```powershell
git add src/profiles.js src/waha-registry.js src/waha-multi-sessions.js public/app.js test/profiles.test.js test/waha-registry.test.js test/waha-preflight.test.js test/waha-authorization.test.js LEIA-ME-ETAPA-5.4.md RESUMO-ETAPA-5.4.txt
git commit -m "Etapa 5.4 - Preparacao tecnica das tres linhas FORP"
git push
```

Sem dependências novas ou migração SQL. Não reinicie o WAHA nem altere o volume de sessões.

### Validação no Railway

Mantenha `WAHA_AUTOMATION_ENABLED=false`, `FORP_WAHA_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`. A sessão de teste pode continuar conectada, com o motor de respostas desligado.

1. Após o deploy, acesse o painel e clique em Atualizar sessões.
2. Nos cartões de Bragança Paulista, Demais localidades e Joanópolis, clique em **Pré-verificar piloto**, um de cada vez, sem atualizar a lista entre eles se quiser conservar os três relatórios visíveis.
3. Confirme a associação de unidades: final 2444 — Bragança; final 0459 — Cambuí, Monte Verde, Camanducaia; final 3346 — Joanópolis.
4. Esperamos sessão parada, cadastro e perfil válidos, ausência de bloqueios e a mensagem **Preparação técnica da linha confirmada** em cada relatório. A autorização, a identidade do WhatsApp real, a conexão e o interruptor mestre continuam pendentes. Se houver bloqueio ou se a confirmação técnica não aparecer, envie a tela para análise; não recrie sessões.
5. Não registre autorização de demonstração, não inicie pareamento e não habilite automação comercial nesta etapa.

Limites: a pré-verificação é somente leitura. Ela não valida uma identidade ainda não pareada, não prova persistência após restart do container e não substitui o piloto real. A validação do PostgreSQL real permanece pendente. O horário semanal por unidade regional ainda não é individualizado; o calendário de exceções por unidade e horário permanece disponível. Nenhuma alteração foi realizada diretamente no GitHub nem nas variáveis Railway.
