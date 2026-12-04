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
  "assistant:write", // ADA-338: agente de IA (painel lateral e "Todos os agentes"): prompts sugeridos, título e status
] as const;

/** ADA-338: o escopo que faz do app um agente de IA do Slack. Sem ele (app de antes), DM, menção e thread seguem iguais. */
export const ESCOPO_AGENTE = "assistant:write";

/**
 * ADA-341: o ícone do app vai pelo `apps.icon.set` (src/adapters/slack/aparencia.ts). Se o teste real mostrar que o
 * Slack recusa o token de configuração ali, ligar isto: a foto do bot vai em cada mensagem (`icon_url`) e o
 * `chat:write.customize` entra no mínimo. Uma linha e o teste.
 */
export const FOTO_POR_MENSAGEM = false;

export const EVENTOS_DO_BOT = [
  "app_mention", "message.im", "message.channels", "message.groups", "app_uninstalled", "tokens_revoked",
  // ADA-338: o painel de agente. A mensagem do painel chega como message.im com thread_ts (a DM com thread de sempre).
  "assistant_thread_started", "assistant_thread_context_changed",
] as const;

/** ADA-338: os prompts que o painel mostra ao abrir uma conversa com o bot (o Slack aceita até 4; título até 40). */
export const PROMPTS_SUGERIDOS: readonly { title: string; message: string }[] = [
  { title: "O que você faz?", message: "O que você sabe fazer e como posso te pedir?" },
  { title: "Resumir uma conversa", message: "Me ajuda a resumir uma conversa: vou colar o texto aqui." },
  { title: "Rascunhar uma resposta", message: "Me ajuda a escrever uma resposta curta e clara para esta mensagem:" },
];

/** O app instalado tem todos os escopos do manifesto atual? Os que faltam pedem reinstalação (o convite, nunca bloqueio). */
export function escoposQueFaltam(instalados: readonly string[], fotoPorMensagem = FOTO_POR_MENSAGEM): string[] {
  const tem = new Set(instalados);
  return escoposDoApp(fotoPorMensagem).filter((e) => !tem.has(e));
}

export function ehAgente(instalados: readonly string[]): boolean {
  return instalados.includes(ESCOPO_AGENTE);
}

export function escoposDoApp(fotoPorMensagem = FOTO_POR_MENSAGEM): string[] {
  return fotoPorMensagem ? [...ESCOPOS_MINIMOS, "chat:write.customize"] : [...ESCOPOS_MINIMOS];
}

export type EntradaManifesto = {
  nome: string;
  /** ADA-341: o título do bot (a descrição curta do app). */
  titulo?: string;
  /** ADA-341: a descrição do bot (a frase do agente e, se longa o bastante, a descrição longa do app). */
  descricao?: string;
  /** #rrggbb; o Slack recusa outra forma. */
  cor?: string;
  urlEventos: string;
  urlRetornoOAuth: string;
  fotoPorMensagem?: boolean;
};

const LIMITE_NOME = 35;
const LIMITE_DESCRICAO = 140;
/** ADA-341: limites do manifesto (docs.slack.dev/reference/app-manifest): a frase do agente até 300; a longa de 175 a 4000. */
const LIMITE_FRASE_AGENTE = 300;
const MINIMO_DESCRICAO_LONGA = 175;
const LIMITE_DESCRICAO_LONGA = 4000;
const COR_PADRAO = "#2f2f33";

/** O Slack limita o nome do app e o display name do bot; aqui cortamos no limite em vez de deixar a API recusar. */
function nomeSeguro(nome: string): string {
  const limpo = nome.replace(/\s+/g, " ").trim() || "Bot";
  return limpo.length > LIMITE_NOME ? limpo.slice(0, LIMITE_NOME).trimEnd() : limpo;
}

/** Corta no limite sem partir palavra (e sem deixar pontuação solta no fim). */
function cortar(texto: string, limite: number): string {
  const t = texto.replace(/\s+/g, " ").trim();
  if (t.length <= limite) return t;
  const corte = t.slice(0, limite - 1);
  const espaco = corte.lastIndexOf(" ");
  return `${(espaco > limite * 0.6 ? corte.slice(0, espaco) : corte).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

/**
 * ADA-341: o que o Slack mostra do bot. `descricao` (curta) é o título; `frase` (Todos os agentes e o painel) é a
 * descrição do bot até a frase que couber em 300; `longa` só quando a descrição tem o mínimo de 175 que o Slack exige.
 * Sem título nem descrição, o "um bot do nod" de antes.
 */
export type AparenciaNoSlack = { nome: string; descricao: string; frase: string; longa: string | null };

export function aparenciaNoSlack(e: { nome: string; titulo?: string | null; descricao?: string | null }): AparenciaNoSlack {
  const nome = nomeSeguro(e.nome);
  const titulo = e.titulo?.replace(/\s+/g, " ").trim() ?? "";
  const texto = e.descricao?.replace(/\s+/g, " ").trim() ?? "";
  const padrao = `${nome}, um bot do nod.`;
  const descricao = cortar(titulo || texto || padrao, LIMITE_DESCRICAO);
  const frase = texto ? fraseAte(texto, LIMITE_FRASE_AGENTE) : titulo ? cortar(`${nome}, ${titulo}.`.replace(/\.\.$/, "."), LIMITE_FRASE_AGENTE) : padrao;
  const longa = texto.length >= MINIMO_DESCRICAO_LONGA ? cortar(texto, LIMITE_DESCRICAO_LONGA) : null;
  return { nome, descricao, frase, longa };
}

/** As frases inteiras que cabem no limite; se nem a primeira cabe, ela cortada. */
function fraseAte(texto: string, limite: number): string {
  if (texto.length <= limite) return texto;
  const frases = texto.match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [];
  let saida = "";
  for (const f of frases) {
    const proxima = `${saida} ${f.trim()}`.trim();
    if (proxima.length > limite) break;
    saida = proxima;
  }
  return saida || cortar(texto, limite);
}

export function montarManifesto(e: EntradaManifesto): Record<string, unknown> {
  const a = aparenciaNoSlack(e);
  const cor = e.cor && /^#[0-9a-f]{6}$/i.test(e.cor) ? e.cor.toLowerCase() : COR_PADRAO;
  return {
    display_information: { name: a.nome, description: a.descricao, ...(a.longa ? { long_description: a.longa } : {}), background_color: cor },
    features: {
      bot_user: { display_name: a.nome, always_online: true },
      app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false, home_tab_enabled: false },
      assistant_view: assistenteDo(a.frase),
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

/** ADA-338: o bloco que liga "Agents & AI Apps" no app (aparece em Todos os agentes e abre no painel lateral). */
function assistenteDo(descricao: string): Record<string, unknown> {
  return { assistant_description: descricao, suggested_prompts: PROMPTS_SUGERIDOS.map((p) => ({ ...p })) };
}

/**
 * ADA-338: o manifesto de um app que já existe (o que o `apps.manifest.export` devolveu), atualizado para agente de IA:
 * soma os escopos e os eventos que faltam e liga o `assistant_view`, sem tocar no resto (o endereço de eventos, que tem
 * o token só nosso, o nome, a cor e a URL de retorno ficam como estão). Puro.
 */
export function manifestoComAgente(atual: Record<string, unknown>, fotoPorMensagem = FOTO_POR_MENSAGEM): Record<string, unknown> {
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const juntar = (a: string[], b: readonly string[]) => [...a, ...b.filter((x) => !a.includes(x))];
  const info = obj(atual.display_information);
  const features = obj(atual.features);
  const oauth = obj(atual.oauth_config);
  const escopos = obj(oauth.scopes);
  const settings = obj(atual.settings);
  const eventos = obj(settings.event_subscriptions);
  const descricao = typeof info.description === "string" && info.description.trim() ? info.description.trim().slice(0, LIMITE_DESCRICAO) : "Um bot do nod.";
  return {
    ...atual,
    features: { ...features, assistant_view: assistenteDo(descricao) },
    oauth_config: { ...oauth, scopes: { ...escopos, bot: juntar(lista(escopos.bot), escoposDoApp(fotoPorMensagem)) } },
    settings: { ...settings, event_subscriptions: { ...eventos, bot_events: juntar(lista(eventos.bot_events), EVENTOS_DO_BOT) } },
  };
}

/**
 * ADA-341: o manifesto de um app que já existe com a aparência de agora do bot (nome, título e descrição), sem tocar no
 * resto (o endereço de eventos, os escopos, a URL de retorno, a cor e os prompts do painel ficam). Puro. O painel de
 * agente só muda se o app já o tem: ligar o agente é o `manifestoComAgente` (pede reinstalação).
 */
export function manifestoComAparencia(atual: Record<string, unknown>, a: AparenciaNoSlack): Record<string, unknown> {
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const { long_description: _antiga, ...info } = obj(atual.display_information);
  const features = obj(atual.features);
  const bot = obj(features.bot_user);
  const painel = features.assistant_view === undefined ? undefined : obj(features.assistant_view);
  return {
    ...atual,
    display_information: { ...info, name: a.nome, description: a.descricao, ...(a.longa ? { long_description: a.longa } : {}) },
    features: {
      ...features,
      ...(features.bot_user !== undefined ? { bot_user: { ...bot, display_name: a.nome } } : {}),
      ...(painel ? { assistant_view: { ...painel, assistant_description: a.frase } } : {}),
    },
  };
}
