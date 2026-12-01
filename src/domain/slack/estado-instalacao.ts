/**
 * ADR-200: os estados do app do Slack de um bot e as passagens válidas. Puro.
 *
 * criando → aguardando_instalacao → conectado
 *                                 ↘ pendente_admin → conectado | negado
 * conectado → removido_no_slack (app_uninstalled / tokens_revoked)
 * qualquer um → erro (falha do Slack que pede ação) ; removido_no_slack | negado | erro → criando (levar de novo)
 */
export const ESTADOS_SLACK = ["criando", "aguardando_instalacao", "pendente_admin", "conectado", "removido_no_slack", "negado", "erro"] as const;
export type EstadoSlack = (typeof ESTADOS_SLACK)[number];

const PASSAGENS: Readonly<Record<EstadoSlack, readonly EstadoSlack[]>> = {
  criando: ["aguardando_instalacao", "erro"],
  aguardando_instalacao: ["conectado", "pendente_admin", "erro"],
  pendente_admin: ["conectado", "negado", "erro"],
  conectado: ["removido_no_slack", "erro"],
  removido_no_slack: ["criando"],
  negado: ["criando"],
  erro: ["criando"],
};

export function podePassar(de: EstadoSlack, para: EstadoSlack): boolean {
  return PASSAGENS[de].includes(para);
}

/** Só o app conectado recebe e responde eventos; os outros devolvem 200 ao Slack e não abrem turno. */
export function recebeEventos(estado: EstadoSlack): boolean {
  return estado === "conectado";
}

/** O que o painel do bot mostra em cada estado (A1/A3, C, D3). O texto final passa pelo Gil. */
export function textoDoEstado(estado: EstadoSlack, nomeDoBot: string, pedidoEm?: string): string {
  switch (estado) {
    case "criando": return `Criando o app de ${nomeDoBot} no Slack…`;
    case "aguardando_instalacao": return `Falta instalar ${nomeDoBot} no workspace.`;
    case "pendente_admin": return pedidoEm ? `Pedido enviado ao admin do Slack em ${pedidoEm}.` : "Pedido enviado ao admin do Slack.";
    case "conectado": return `${nomeDoBot} está no Slack. Chame com @${nomeDoBot} num canal ou por DM.`;
    case "removido_no_slack": return `${nomeDoBot} foi removido do Slack. Leve de novo quando quiser.`;
    case "negado": return "O admin do Slack não aprovou o app.";
    case "erro": return "O Slack recusou a última tentativa. Tente de novo.";
  }
}
