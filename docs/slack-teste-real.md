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

### Agente de IA e app do Mac/Windows (ADA-338)

| # | Passo | Esperado |
|---|-------|----------|
| 14 | Slack › Agentes e ferramentas › Todos os agentes | O bot aparece com o nome e a descrição dele, como o Claude e o Cursor (pode depender do plano do workspace e de "Agents & AI Apps") |
| 15 | Abrir o bot no painel lateral | O painel mostra os 3 prompts sugeridos |
| 16 | Mandar uma mensagem pelo painel | "está pensando…" aparece e a resposta chega no próprio painel (a conversa aparece no painel do bot no nod) |
| 17 | App de antes (instalado sem `assistant:write`) | DM, menção e thread seguem iguais; a seção Slack do bot mostra o convite "Atualizar no Slack" |
| 18 | "Atualizar no Slack" | O Slack pede para aprovar as permissões novas; aprovado, o convite some e os passos 14–16 valem |
| 19 | No app do **Mac**: "Levar ao Slack" e "Instalar no Slack" | O Slack abre no navegador do sistema; aprovado, a aba diz "Pronto" e o app mostra "<bot> está no Slack" |
| 20 | No app do **Windows** (VM de QA): o mesmo do passo 19 | Igual ao Mac |
| 21 | No app: "Pedi ao admin" e, aprovado, "Instalar no Slack" | Termina em "<bot> está no Slack" |
| 22 | Abrir de novo, no navegador, o mesmo link de consentimento já usado | "O Slack recusou a instalação" (o state é de uso único) |

## O que ainda não está provado (fica para depois do teste real)

- ADA-338: `assistant_thread_context_changed` é aceito e não muda nada (o canal em foco ainda não entra no turno).
- Foto do bot (ADA-341): o manifesto não define ícone; o servidor desenha o personagem do bot (forma e
  cor, PNG 512 px, `src/domain/slack/icone.ts`) e manda pelo `apps.icon.set` com o token de configuração,
  ao levar, ao atualizar, a cada troca de perfil e quando a dona abre o painel do Slack de um app que ainda
  não tem a foto. A descrição curta do app é o título do bot; a frase de "Todos os agentes" é a descrição.
  A conferir no primeiro teste real: se o Slack recusar o token de configuração no `apps.icon.set`
  (`not_allowed_token_type`/`missing_scope`, no log `slack_icone_falhou`), ligar `FOTO_POR_MENSAGEM`
  (`src/domain/slack/manifesto.ts`), que adiciona `chat:write.customize` e manda `icon_url` em cada mensagem.
- O link da mensagem original (`chat.getPermalink`) ainda não entra no contexto do turno.
- Evento perdido se o servidor cair entre o 200 e abrir o turno (o Slack não reenvia o que recebeu 200).
