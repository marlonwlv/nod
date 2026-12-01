import type { ModoResposta } from "./acesso.ts";

/**
 * ADR-200: o que fazer com um evento da Events API. Puro: recebe o `event` já com a assinatura conferida e devolve
 * ignorar ou responder, com a chave da conversa (canal + thread) e onde a resposta sai.
 *
 * Regras:
 * - mensagem de bot (qualquer `bot_id`), do próprio bot, editada, apagada ou outro subtipo de sistema → ignora (dois bots
 *   do nod no mesmo canal não conversam sozinhos);
 * - `app_mention` em canal → responde na thread (a da mensagem, ou abre uma a partir dela);
 * - DM (`channel_type = im`) → responde; sem thread, a DM inteira é uma conversa e a resposta sai direto na DM;
 * - mensagem de canal sem menção → só no `seguir_thread`, só dentro de uma thread que o bot já conhece (decidido no
 *   caso de uso, com o banco); a mensagem com menção é ignorada aqui porque o `app_mention` do mesmo texto já responde.
 */
export type EventoSlack = {
  type: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  channel?: string;
  channel_type?: string;
  files?: unknown[];
};

export type Roteamento =
  | { tipo: "ignorar"; motivo: "de_bot" | "proprio_bot" | "subtipo" | "incompleto" | "ja_vem_por_app_mention" | "nao_mencionado" | "modo_so_mencoes" | "tipo_desconhecido" }
  | {
    tipo: "responder";
    origem: "dm" | "mencao" | "thread";
    canal: string;
    dm: boolean;
    /** A chave da conversa: o ts da thread, ou "dm" para a DM sem thread. */
    chaveThread: string;
    /** O `thread_ts` da resposta; null responde direto na DM. */
    responderEm: string | null;
    quem: string;
    texto: string;
    ts: string;
    temAnexo: boolean;
    /** A mensagem só vale se a thread já for uma conversa do bot (seguir_thread). */
    exigeThreadConhecida: boolean;
  };

const SUBTIPOS_ACEITOS = new Set(["file_share", "thread_broadcast"]);

/** Tira a menção ao próprio bot do texto, para o modelo ler só o pedido. */
export function limparMencao(texto: string, botUserId: string): string {
  return texto.split(`<@${botUserId}>`).join("").replace(/\s{2,}/g, " ").trim();
}

export function rotearEvento(ev: EventoSlack, botUserId: string, modo: ModoResposta): Roteamento {
  if (ev.bot_id) return { tipo: "ignorar", motivo: "de_bot" };
  if (ev.user === botUserId) return { tipo: "ignorar", motivo: "proprio_bot" };
  if (ev.subtype && !SUBTIPOS_ACEITOS.has(ev.subtype)) return { tipo: "ignorar", motivo: "subtipo" };
  if (!ev.user || !ev.channel || !ev.ts || typeof ev.text !== "string") return { tipo: "ignorar", motivo: "incompleto" };
  const base = {
    canal: ev.channel,
    quem: ev.user,
    texto: limparMencao(ev.text, botUserId),
    ts: ev.ts,
    temAnexo: Array.isArray(ev.files) && ev.files.length > 0,
  };
  if (ev.type === "app_mention") {
    const thread = ev.thread_ts ?? ev.ts;
    return { tipo: "responder", origem: "mencao", dm: false, chaveThread: thread, responderEm: thread, exigeThreadConhecida: false, ...base };
  }
  if (ev.type !== "message") return { tipo: "ignorar", motivo: "tipo_desconhecido" };
  if (ev.channel_type === "im") {
    return {
      tipo: "responder", origem: "dm", dm: true, chaveThread: ev.thread_ts ?? "dm", responderEm: ev.thread_ts ?? null,
      exigeThreadConhecida: false, ...base,
    };
  }
  if (ev.text.includes(`<@${botUserId}>`)) return { tipo: "ignorar", motivo: "ja_vem_por_app_mention" };
  if (modo !== "seguir_thread") return { tipo: "ignorar", motivo: "modo_so_mencoes" };
  if (!ev.thread_ts) return { tipo: "ignorar", motivo: "nao_mencionado" };
  return { tipo: "responder", origem: "thread", dm: false, chaveThread: ev.thread_ts, responderEm: ev.thread_ts, exigeThreadConhecida: true, ...base };
}
