# ADR-200 — Bot no Slack: um app por bot, conversa por thread, acesso separado

Status: proposta (2026-12-01) · Épico ADA-318 "Bot do time dentro do Slack (e depois do Teams)" · Segue o desenho da
rotina por webhook da [ADR-139](adr-139-rotina-por-webhook.md) (rota pública, token que alega o escopo, dedupe no banco),
guarda os segredos no cofre da [ADR-195](adr-195-um-cofre-cifrado-por-tenant.md) e liga tudo atrás de uma flag remota da
[ADR-170](adr-170-flags-remotas-e-canal-de-teste.md).

## Contexto

O time vive no Slack. Hoje o bot do nod só usa o Slack como ferramenta (o conector do Composio, por pessoa, para ler e
enviar com aprovação). Ninguém do time chama o bot com @ nem fala com ele por DM sem abrir o nod.

O nod não tem canal de entrada: o "Modo WhatsApp" (ADR-112) muda só o tom. O caminho de fora para dentro mais próximo é
a rotina por webhook (ADR-139), e o Slack segue o mesmo desenho.

A referência é o Grok Bot (engenharia reversa do pacote 1.4.0, 01/12): um app do Slack por bot, criado por manifesto;
estados de instalação com aprovação do admin; acesso escolhido pelo dono; cada DM e cada thread como conversa própria.

Decisões do Marlon que valem aqui: o acesso pelo Slack fica numa janela própria, com pessoas e canais do Slack separados
das pessoas do nod (Opção A, prancheta D1 do Paper "Jornada · Bot no Slack"); cada bot tem o próprio app, com nome e
foto próprios.

## Decisão

1. **Um app do Slack por bot**, criado por manifesto (`apps.manifest.create`) com o nome, a descrição e a cor do bot. O
   nod guarda `app_id`, `team_id`, `bot_user_id`, os escopos e o estado. Um workspace por bot por vez.
2. **Entrada pela Events API (HTTP), não Socket Mode.** O Socket Mode exige um token `xapp-` que só sai pela tela do
   Slack. O Slack funciona só no modo compartilhado (endereço público), como o webhook.
3. **Um endereço por app**: `POST /api/slack/eventos/<token>`, token `sk_` no padrão do `gt_` (escopo alegado no token, o
   banco guarda o hash). Assinatura `v0` (HMAC-SHA256 do signing secret) com janela de 5 min, comparada em tempo
   constante. O `url_verification` só responde para um token reservado e não tem efeito.
4. **Cada DM e cada thread do Slack é uma conversa própria do bot**, separada das internas, listada no painel do bot com o
   #canal no título. O mapeamento `(app, canal, thread_ts)` → conversa tem UNIQUE.
5. **O turno nasce com `origem = 'slack'` e `nao_confiavel`**: quem escreve no Slack é de fora. A ack ao Slack sai antes
   de qualquer trabalho pesado; o turno entra na fila na mesma transação do dedupe por `event_id`.
6. **A resposta volta na thread** (`chat.postMessage` com `thread_ts`), depois do commit, em mrkdwn, dividida em partes se
   for longa. Turno parado numa aprovação do dono avisa a thread (C1).
7. **Acesso no modelo da Opção A**: quem fala (`time`, `escolhidas`, `so_eu`), onde fala (o workspace todo ou alguns
   canais) e o modo de resposta (`so_mencoes`, padrão, ou `seguir_thread`). Quem não tem acesso gera o card de liberação
   no nod do dono (C2).
8. **O turno do Slack não usa o que é pessoal do dono** (`src/domain/slack/perfil-do-turno.ts`): sem conectores pessoais,
   sem cofre, sem computador e sem navegador logado. Fica o conhecimento do bot e a web. Os conectores compartilhados
   ficam para o Épico 3.
9. **Tudo atrás da flag `canal.slack`**, desligada por padrão.
10. **O Teams fica fora.** O código separa o que é do canal para o Teams entrar depois como outro adapter.

### Pontos que são do Marlon (isolados para trocar sem retrabalho)

- **D2 — só no modo compartilhado** (`src/domain/slack/onde-roda.ts`). A recusa `slack_so_compartilhado` diz o que fazer.
- **D8 — o que o bot usa no Slack** (`PERFIL_TURNO_SLACK`). A tela "Levar ao Slack" mostra a regra antes de confirmar.
- **App Configuration Token**: a pessoa gera uma vez por workspace; o nod guarda o access e o refresh token no cofre e
  renova sozinho (`tooling.tokens.rotate`) quando faltar menos de 1 h para vencer.

### Suposições a conferir no primeiro teste real

- **Escopos** (`ESCOPOS_MINIMOS` em `src/domain/slack/manifesto.ts`): lista tirada da documentação pública do Slack; a
  do Grok não foi confirmada.
- **Foto do bot**: o manifesto não tem campo de ícone. Se a API também não definir, `FOTO_POR_MENSAGEM` liga o
  `chat:write.customize` (com `icon_url` em cada mensagem) e ele passa para o mínimo.

## Alternativas descartadas

- **Um app único do nod, distribuído**, com nome e foto por mensagem (`chat:write.customize`). Dispensa o config token,
  mas o bot não aparece como membro próprio no Slack (não dá para @mencionar cada bot), contra a decisão do Marlon.
- **Socket Mode.** Funcionaria sem endereço público (inclusive no Mac), mas o token `xapp-` não sai por API: cada bot
  pediria um passo manual na tela do Slack.
- **Reaproveitar o conector Slack do Composio.** Ele é por pessoa e só de saída; não recebe eventos nem tem identidade de
  bot.

## Gatilho de reversão

- Se o config token travar a adoção (pessoas desistindo no passo 1), migrar para o app único distribuído, com nome e foto
  por mensagem.
- Se o perfil restrito do turno (D8) deixar o bot inútil no canal, abrir os conectores por escolha explícita do dono
  (Épico 3) em vez de liberar tudo.
- Retirar = desligar `canal.slack`. As tabelas ficam (migração só adiciona).
