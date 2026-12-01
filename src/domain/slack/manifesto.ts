/**
 * ADR-200: o manifesto do app do Slack de UM bot. Puro: recebe o nome, a descrição, a cor e os endereços, devolve o
 * objeto que vai para `apps.manifest.create`/`update`.
 *
 * SUPOSIÇÃO (a conferir no primeiro teste real): os escopos saem da documentação pública do Slack; os do Grok Bot não
 * foram confirmados. O mínimo cobre DM, menção e thread; cada um tem o motivo ao lado.
 */
export const ESCOPOS_MINIMOS = [
  "app_mentions:read", // recebe o app_mention quando citam o bot num canal em que ele está
  "chat:write", // responde na thread (chat.postMessage com thread_ts)
  "im:history", // recebe o message.im e lê o contexto da DM
  "channels:history", // lê a thread em canal público (conversations.replies) e recebe message.channels no seguir_thread
  "groups:history", // o mesmo em canal privado onde o bot foi convidado
  "users:read", // nome de quem escreveu, para o contexto e a lista de pessoas (D1)
  "channels:read", // nome, propósito e tópico do canal público, para o contexto e o seletor (D1)
  "groups:read", // o mesmo para os privados
] as const;

/**
 * Se o primeiro teste mostrar que nem o manifesto nem a API definem o ícone do app, ligar isto: a foto do bot vai em
 * cada mensagem (`icon_url`) e o `chat:write.customize` entra no mínimo. Uma linha e o teste.
 */
export const FOTO_POR_MENSAGEM = false;

export const EVENTOS_DO_BOT = ["app_mention", "message.im", "message.channels", "message.groups", "app_uninstalled", "tokens_revoked"] as const;

export function escoposDoApp(fotoPorMensagem = FOTO_POR_MENSAGEM): string[] {
  return fotoPorMensagem ? [...ESCOPOS_MINIMOS, "chat:write.customize"] : [...ESCOPOS_MINIMOS];
}

export type EntradaManifesto = {
  nome: string;
  descricao?: string;
  /** #rrggbb; o Slack recusa outra forma. */
  cor?: string;
  urlEventos: string;
  urlRetornoOAuth: string;
  fotoPorMensagem?: boolean;
};

const LIMITE_NOME = 35;
const LIMITE_DESCRICAO = 140;
const COR_PADRAO = "#2f2f33";

/** O Slack limita o nome do app e o display name do bot; aqui cortamos no limite em vez de deixar a API recusar. */
function nomeSeguro(nome: string): string {
  const limpo = nome.replace(/\s+/g, " ").trim() || "Bot";
  return limpo.length > LIMITE_NOME ? limpo.slice(0, LIMITE_NOME).trimEnd() : limpo;
}

export function montarManifesto(e: EntradaManifesto): Record<string, unknown> {
  const nome = nomeSeguro(e.nome);
  const descricao = (e.descricao?.trim() || `${nome}, um bot do nod.`).slice(0, LIMITE_DESCRICAO);
  const cor = e.cor && /^#[0-9a-f]{6}$/i.test(e.cor) ? e.cor.toLowerCase() : COR_PADRAO;
  return {
    display_information: { name: nome, description: descricao, background_color: cor },
    features: {
      bot_user: { display_name: nome, always_online: true },
      app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false, home_tab_enabled: false },
    },
    oauth_config: {
      redirect_urls: [e.urlRetornoOAuth],
      scopes: { bot: escoposDoApp(e.fotoPorMensagem) },
    },
    settings: {
      event_subscriptions: { request_url: e.urlEventos, bot_events: [...EVENTOS_DO_BOT] },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}
