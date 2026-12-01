# Bot no Slack: teste com um Slack de verdade

O que roda sem pessoa já está provado com o Slack falso (`src/adapters/slack/falso.ts`) nos testes de
integração `tests/integration/slack-*.test.ts`, inclusive o caminho inteiro em
`slack-ponta-a-ponta.test.ts`. Este roteiro é o que só dá para provar com um workspace real.
Decisões: [ADR-200](adr/adr-200-bot-no-slack.md).

## O que precisa existir antes

1. Servidor no modo compartilhado (`NOD_MODO=compartilhado`) com `NOD_URL_PUBLICA` em HTTPS e
   alcançável pela internet (o Slack chama `POST <url>/api/slack/eventos/<token>`).
2. A flag remota `canal.slack` ligada **só** para quem vai testar (ADR-170). Desligada, a rota de
   eventos responde 200 sem efeito e as telas somem: é o interruptor de emergência.
3. Um workspace de teste do Slack onde quem testa pode instalar apps, ou um admin disponível para
   aprovar o pedido (o caso `pendente_admin`).
4. Um App Configuration Token do workspace: em <https://api.slack.com/apps>, "Your App Configuration
   Tokens" › "Generate Token". Só o **Refresh Token** é colado no nod (o cartão de 3 passos).
   Ele gira sozinho a cada uso; o par colado deixa de valer no Slack.

## Roteiro

| # | Passo | Esperado |
|---|-------|----------|
| 1 | Abrir um bot › Slack › "Levar ao Slack" sem token de configuração | Cartão de 3 passos com o link para api.slack.com/apps |
| 2 | Colar o Refresh Token e guardar | O nod renova na hora; "Levar ao Slack" segue sozinho |
| 3 | O nod cria o app pelo manifesto | Em api.slack.com/apps aparece um app com o nome do bot; a URL de eventos está "Verified" |
| 4 | "Instalar no Slack" | Abre o consentimento com os escopos mínimos (ADR-200); depois, volta ao nod com "<bot> está no Slack" |
| 4b | (Workspace com aprovação de admin) "Pedi ao admin" | Estado "Pedido enviado em …"; aprovado pelo admin, instalar de novo conecta |
| 5 | Pela própria conta, DM ao bot | Resposta na DM em mrkdwn; a conversa aparece no painel do bot |
| 6 | Outra pessoa menciona o bot num canal (acesso padrão: só a dona) | Na thread: "Ainda não posso falar com você por aqui…"; no painel, o pedido com o nome dela |
| 7 | "Só para <nome>" no pedido; a pessoa menciona de novo | O bot responde na thread; o turno roda sem os apps, cofre, computador e navegador logado da dona (D8) |
| 8 | Quatro menções seguidas na mesma thread | A quarta recebe "Ainda estou na resposta anterior desta thread; te respondo logo depois." |
| 9 | Modo "Segue a thread"; responder na thread sem mencionar | O bot responde; numa thread que não é dele, não |
| 10 | Onde fala: "Alguns canais" com só #um-canal; mencionar em outro canal | Nenhuma resposta (desfecho `canal_fora`) |
| 11 | Desinstalar o app pelo Slack | Estado "removido no Slack"; menções seguintes não abrem turno |
| 12 | "Tirar do Slack" no nod | O app some de api.slack.com/apps e os segredos do bot saem do cofre |
| 13 | Desligar `canal.slack` com o app conectado | Menções não abrem turno; telas do Slack somem |

## O que ainda não está provado (fica para depois do teste real)

- Foto do bot: o manifesto não define ícone. Se não der para pôr a foto pelo `apps.icon.set` com o
  token de configuração, ligar `FOTO_POR_MENSAGEM` (`src/domain/slack/manifesto.ts`), que adiciona
  `chat:write.customize` e manda `icon_url` em cada mensagem.
- O link da mensagem original (`chat.getPermalink`) ainda não entra no contexto do turno.
- Evento perdido se o servidor cair entre o 200 e abrir o turno (o Slack não reenvia o que recebeu 200).
