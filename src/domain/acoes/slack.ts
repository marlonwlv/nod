import type { DefinicaoAcao } from "../../contracts/acoes.ts";

/**
 * ADR-200: as ações da dona sobre o bot no Slack. Pelo chat ("põe a Ada no #produto") ficam para a Onda 2 (apps e
 * acessos); o token de configuração nunca passa pela conversa (é segredo, só pelo campo seguro da tela).
 */
const SEGREDO = "leva um segredo (o token de configuração do Slack): só pelo campo seguro da tela, nunca pela conversa";
const OAUTH = "termina no consentimento do Slack, no navegador da pessoa: o chat só pode mandar para a tela";

export const ACOES_SLACK = [
  { id: "slack.guardar_configuracao", titulo: "Guardar o token de configuração do Slack", risco: "pessoa_confirma", cartaoNoChat: false, chat: { estado: "nunca", motivo: SEGREDO } },
  { id: "slack.levar", titulo: "Levar o bot ao Slack", risco: "muda", cartaoNoChat: false, chat: { estado: "nunca", motivo: OAUTH } },
  { id: "slack.atualizar_app", titulo: "Atualizar o app do bot no Slack para agente de IA", risco: "muda", cartaoNoChat: false, chat: { estado: "nunca", motivo: OAUTH } },
  { id: "slack.reenviar_pedido", titulo: "Reenviar o pedido de instalação ao admin do Slack", risco: "muda", cartaoNoChat: false, chat: { estado: "nunca", motivo: OAUTH } },
  { id: "slack.mudar_acesso", titulo: "Mudar quem fala com o bot no Slack e onde", risco: "muda", cartaoNoChat: false, chat: { estado: "falta", onda: "NOD-394" } },
  { id: "slack.mudar_modo", titulo: "Mudar quando o bot responde no Slack", risco: "muda", cartaoNoChat: false, chat: { estado: "falta", onda: "NOD-394" } },
  { id: "slack.liberar_pessoa", titulo: "Liberar alguém do Slack para falar com o bot", risco: "muda", cartaoNoChat: false, chat: { estado: "falta", onda: "NOD-394" } },
  { id: "slack.remover", titulo: "Tirar o bot do Slack", risco: "pessoa_confirma", cartaoNoChat: false, chat: { estado: "falta", onda: "NOD-394" } },
] as const satisfies readonly DefinicaoAcao[];
