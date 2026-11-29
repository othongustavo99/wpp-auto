# 40Hz Connect — Fase 12 (v0.12.0)

## Objetivo

Esta fase implementa o atendimento por número de entrada e o encaminhamento por unidade, preservando WAHA/NOWEB, o backend Node.js, PostgreSQL e o painel administrativo existentes.

### Números de entrada da FORP

| Número de entrada | Perfil | Comportamento |
|---|---|---|
| `(11) 91462-2444` | `forp_01` | Saudação direta e exclusiva para Bragança Paulista; não apresenta menu |
| `(11) 99990-3346` | `forp_03` | Saudação direta e exclusiva para Joanópolis; não apresenta menu |
| `(35) 98885-0459` | `forp_02` | Menu com Monte Verde, Camanducaia e Cambuí |

### Destinos das unidades mineiras

- **Cambuí:** número informado `3588850459`, normalizado para `553588850459` (`+55 35 8885-0459`). A normalização acrescenta somente o código do Brasil `55`; não acrescenta o nono dígito. Confirme que essa sequência é o WhatsApp correto da unidade antes de disponibilizar o link a clientes.
- **Monte Verde:** destino ainda não informado; permanece sem link.
- **Camanducaia:** destino ainda não informado; permanece sem link.

Quando o cliente escolher uma unidade com destino cadastrado, o bot envia um link `wa.me` com mensagem pré-preenchida. O link abre **uma nova conversa** com o WhatsApp da unidade e o cliente precisa tocar em **Enviar**. O WhatsApp não permite mover/transferir automaticamente a conversa atual entre números independentes. Para unidades sem destino confirmado, o sistema avisa que o número ainda está pendente e não gera um link incorreto.

## O que foi implementado

- Saudações diretas personalizadas por perfil de entrada (Bragança e Joanópolis).
- Menu de três opções no perfil do número `0459`.
- Seleção por número (`1`, `2`, `3`), nome da unidade ou resposta de lista quando disponível.
- Link direto para o WhatsApp de destino depois da escolha da unidade.
- Mensagem segura quando o destino ainda não foi confirmado.
- Nova coluna `connect_branches.destination_phone`, criada pela migração `005_branch_destinations.sql`.
- Valores iniciais para Bragança, Joanópolis e Cambuí; Monte Verde e Camanducaia continuam vazios.
- Nova seção **WhatsApp de destino** no painel para editar os números posteriormente sem novo deploy.
- Validação de DDD/telefone brasileiro e salvamento transacional no PostgreSQL.
- Prévia do painel usa o mesmo motor de mensagens que o webhook.
- Estado de atendimento humano continua persistido: depois da seleção, o bot não responde a cada mensagem. `MENU` permite voltar ao menu.

## Instalação/atualização

1. Faça backup do repositório e do PostgreSQL.
2. Extraia este ZIP sobre a raiz do projeto atual, substituindo os arquivos. Preserve `.git` e quaisquer `.env` privados; não adicione `.env` ao repositório.
3. No terminal do VS Code, execute:

   ```powershell
   npm ci
   npm test
   ```

4. Envie ao GitHub:

   ```powershell
   git add .
   git commit -m "Fase 12 - Encaminhamento por unidade"
   git push
   ```

5. O Railway fará o deploy. A migração 005 será aplicada automaticamente no serviço `wpp-auto`; não apague nem recrie o banco ou o volume WAHA.

## Configuração dos destinos no painel

Após o deploy, abra `/admin` e entre com a senha administrativa. A seção **WhatsApp de destino** lista as cinco unidades.

- Informe DDD + número (10 dígitos para fixo ou 11 para celular), com ou sem pontuação. O sistema acrescenta `55` ao salvar.
- Cambuí deve aparecer como `553588850459`.
- Deixe Monte Verde e Camanducaia em branco até receber os números confirmados.
- Bragança e Joanópolis são preenchidos com seus próprios números de entrada, pois atendem diretamente nesses números.
- Clique em **Salvar destinos**. As próximas mensagens passam a usar os valores salvos no banco; nenhum deploy adicional é necessário.

A tela de prévia do perfil `forp_02` mostra o texto e o link de destino quando a unidade selecionada tem número cadastrado.

## Teste com o número piloto

Esta fase mantém o modo de teste e não ativa números comerciais. Use apenas a sessão de teste autorizada e o destinatário de teste, nunca conversas de clientes ou dados médicos.

1. Confirme `WAHA_AUTOMATION_ENABLED=true` somente durante o teste controlado e mantenha `WHATSAPP_AUTOMATION_ENABLED=false` e `FORP_PRODUCTION_ENABLED=false`.
2. Com `FORP_TEST_PROFILE=forp_02`, envie `MENU` para a sessão piloto.
3. Selecione `1` (Monte Verde) e `2` (Camanducaia): como os números ainda estão pendentes, o bot deve informar que não há link configurado e orientar a digitar `MENU`.
4. Selecione `3` (Cambuí): o bot deve incluir um link `https://wa.me/553588850459?...` com mensagem pré-preenchida.
5. Para simular as saudações diretas, configure temporariamente `FORP_TEST_PROFILE=forp_01` (Bragança) ou `forp_03` (Joanópolis) e faça novo teste com o destinatário autorizado. Isso apenas simula o perfil no número de teste; não conecta os números oficiais.
6. Após o teste, desligue `WAHA_AUTOMATION_ENABLED=false`.

## Limites desta fase

- O piloto ainda usa uma sessão WAHA de teste (`connect_test`) e simula um perfil por vez. A conexão simultânea dos três números oficiais e a identificação real da linha de entrada serão uma etapa posterior; não conecte números da FORP ainda.
- O link `wa.me` abre nova conversa, não transfere mensagens nem histórico entre números. O cliente precisa tocar em Enviar.
- Antes da implantação, é preciso testar se o número informado para Cambuí está registrado no WhatsApp e obter os destinos de Monte Verde e Camanducaia.
- WAHA/NOWEB é uma integração não oficial, com risco de desconexão ou bloqueio pelo WhatsApp. Use apenas com ciência e autorização da FORP.
- O teste que acessa PostgreSQL real é opcional e só roda se `TEST_DATABASE_URL` apontar para um banco descartável. No ambiente local sem essa variável, ele é ignorado.

## Validação local

- 65 testes aprovados.
- 1 teste de integração com PostgreSQL real ignorado por ausência de `TEST_DATABASE_URL`.
- A validação final de migração, navegação do painel, links e entrega no WAHA deve ser feita no Railway e nos telefones de teste.
