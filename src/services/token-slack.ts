import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Escopo } from "../shared/types.ts";
import { hashDoToken, type TokenCunhado } from "./token-gatilho.ts";

/**
 * ADR-200: o token do endereço de eventos de UM app do Slack (`/api/slack/eventos/<token>`), no desenho do `gt_` da
 * rotina por webhook (ADR-139) e da chave de máquina (ADR-031): o escopo viaja ALEGADO no token porque a rota é pública
 * e as tabelas têm RLS FORCE. O banco guarda só o SHA-256 do token inteiro.
 *
 *   token = "sk_" base64url(JSON{t, p, a}) "." base64url(randomBytes(32))
 *
 * Vazar o endereço não basta: cada evento ainda precisa da assinatura v0 com o signing secret do app (que mora no
 * cofre). Sem banco: só criptografia.
 */
export type TokenSlackAlegado = { escopo: Escopo; slackAppId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIXO_TOKEN = "sk_";

export function cunharTokenSlack(escopo: Escopo, slackAppId: string): TokenCunhado {
  const alegado = Buffer.from(JSON.stringify({ t: escopo.tenantId, p: escopo.pessoaId, a: slackAppId }), "utf8").toString("base64url");
  const segredo = randomBytes(32).toString("base64url");
  const token = `${PREFIXO_TOKEN}${alegado}.${segredo}`;
  return { token, hash: hashDoToken(token), prefixo: segredo.slice(0, 8) };
}

/** O que o token DIZ ser. Não autoriza nada: só diz em qual escopo procurar o hash. */
export function tokenSlackAlegado(token: unknown): TokenSlackAlegado | null {
  if (typeof token !== "string" || token.length > 512 || !token.startsWith(PREFIXO_TOKEN)) return null;
  const partes = token.slice(PREFIXO_TOKEN.length).split(".");
  if (partes.length !== 2 || !partes[0] || !partes[1]) return null;
  try {
    const obj = JSON.parse(Buffer.from(partes[0], "base64url").toString("utf8")) as { t?: unknown; p?: unknown; a?: unknown };
    if (typeof obj.t !== "string" || typeof obj.p !== "string" || typeof obj.a !== "string") return null;
    if (!UUID.test(obj.t) || !UUID.test(obj.p) || !UUID.test(obj.a)) return null;
    return { escopo: { tenantId: obj.t, pessoaId: obj.p }, slackAppId: obj.a };
  } catch {
    return null;
  }
}

/** A janela do Slack contra replay: pedido com timestamp a mais de 5 min do relógio do servidor é recusado. */
export const JANELA_ASSINATURA_S = 5 * 60;

export type ResultadoAssinatura = "ok" | "vencida" | "invalida";

/** `X-Slack-Signature` = "v0=" + HMAC-SHA256(signing secret, "v0:" + timestamp + ":" + corpo cru), em hex. */
export function assinarSlackV0(segredo: string, timestamp: string, corpoCru: Buffer): string {
  return `v0=${createHmac("sha256", segredo).update(`v0:${timestamp}:`).update(corpoCru).digest("hex")}`;
}

/** Confere a assinatura v0 do Slack em tempo constante, com a janela de 5 min contra replay. */
export function conferirAssinaturaSlack(
  segredo: string, cabecalhos: { timestamp: string | undefined; assinatura: string | undefined }, corpoCru: Buffer, agoraMs: number,
): ResultadoAssinatura {
  const { timestamp, assinatura } = cabecalhos;
  if (!timestamp || !assinatura || !/^\d{1,12}$/.test(timestamp)) return "invalida";
  if (Math.abs(Math.floor(agoraMs / 1000) - Number(timestamp)) > JANELA_ASSINATURA_S) return "vencida";
  const esperado = Buffer.from(assinarSlackV0(segredo, timestamp, corpoCru), "utf8");
  const recebido = Buffer.from(assinatura.trim(), "utf8");
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido) ? "ok" : "invalida";
}

/**
 * O `state` do OAuth de instalação: escopo + app + nonce + validade, assinado com o client secret DO PRÓPRIO APP
 * (HMAC-SHA256, no cofre da dona). Como o token de eventos, o escopo viaja alegado: o retorno do Slack é público, a rota
 * procura o client secret no escopo alegado e só então confere a assinatura. O nonce também vai num cookie do navegador
 * de quem começou: o retorno num navegador que não começou a instalação é recusado. Vale 10 min.
 */
export const VALIDADE_ESTADO_MS = 10 * 60_000;
export type EstadoOAuth = { escopo: Escopo; slackAppId: string; nonce: string; expira: number };

function assinaturaDoEstado(chave: string, corpo: string): string {
  return createHmac("sha256", chave).update(`nod-slack-oauth|${corpo}`).digest("base64url");
}

export function assinarEstadoOAuth(chave: string, e: EstadoOAuth): string {
  const corpo = Buffer.from(JSON.stringify({ t: e.escopo.tenantId, p: e.escopo.pessoaId, a: e.slackAppId, n: e.nonce, x: e.expira }), "utf8").toString("base64url");
  return `${corpo}.${assinaturaDoEstado(chave, corpo)}`;
}

/** O que o state DIZ ser (sem conferir nada): só para achar o client secret no escopo certo. */
export function estadoOAuthAlegado(estado: unknown): EstadoOAuth | null {
  if (typeof estado !== "string" || estado.length > 1024) return null;
  const [corpo, sig, sobra] = estado.split(".");
  if (!corpo || !sig || sobra !== undefined) return null;
  try {
    const o = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8")) as { t?: unknown; p?: unknown; a?: unknown; n?: unknown; x?: unknown };
    if (typeof o.t !== "string" || typeof o.p !== "string" || typeof o.a !== "string" || typeof o.n !== "string" || typeof o.x !== "number") return null;
    if (!UUID.test(o.t) || !UUID.test(o.p) || !UUID.test(o.a) || !/^[A-Za-z0-9_-]{16,64}$/.test(o.n)) return null;
    return { escopo: { tenantId: o.t, pessoaId: o.p }, slackAppId: o.a, nonce: o.n, expira: o.x };
  } catch {
    return null;
  }
}

/** Confere a assinatura (tempo constante), a validade e o nonce do cookie. */
export function conferirEstadoOAuth(chave: string, estado: string, nonceDoCookie: string | undefined, agoraMs: number): EstadoOAuth | null {
  const e = estadoOAuthAlegado(estado);
  if (!e || e.expira < agoraMs || !nonceDoCookie) return null;
  const [corpo = "", sig = ""] = estado.split(".");
  const esperado = Buffer.from(assinaturaDoEstado(chave, corpo));
  const recebido = Buffer.from(sig);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
  const a = Buffer.from(e.nonce);
  const b = Buffer.from(nonceDoCookie);
  return a.length === b.length && timingSafeEqual(a, b) ? e : null;
}
