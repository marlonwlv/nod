import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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
 * procura o client secret no escopo alegado e só então confere a assinatura. Vale 10 min e uma vez só (ADA-338: o nonce
 * fica no banco, 0191, e o retorno o consome).
 *
 * Quem começou a instalação prende o retorno de um de dois jeitos:
 * - web: o nonce também vai num cookie do navegador; o retorno num navegador que não começou é recusado;
 * - app (ADA-338, ADR-200 "OAuth no app"): o app do Mac/Windows abre o Slack no navegador do sistema, que não tem o
 *   cookie. O state leva a porta e o estado do loopback do processo principal e o desafio (SHA-256) do segredo de troca
 *   dele; o retorno não instala nada, só entrega um código de uso único ao loopback, e só a troca com a PROVA instala.
 */
export const VALIDADE_ESTADO_MS = 10 * 60_000;
export type LoopbackDoApp = { porta: number; estado: string; desafio: string };
export type EstadoOAuth = { escopo: Escopo; slackAppId: string; nonce: string; expira: number; app?: LoopbackDoApp };

const ESTADO_LOOPBACK = /^[A-Za-z0-9_-]{16,64}$/;
const DESAFIO = /^[A-Za-z0-9_-]{43}$/;

/** A porta e o estado que a página do app manda (o loopback do processo principal) e o desafio do cabeçalho. */
export function loopbackValido(porta: unknown, estado: unknown, desafio: unknown): LoopbackDoApp | null {
  if (typeof porta !== "number" || !Number.isInteger(porta) || porta < 1024 || porta > 65535) return null;
  if (typeof estado !== "string" || !ESTADO_LOOPBACK.test(estado)) return null;
  if (typeof desafio !== "string" || !DESAFIO.test(desafio)) return null;
  return { porta, estado, desafio };
}

function assinaturaDoEstado(chave: string, corpo: string): string {
  return createHmac("sha256", chave).update(`nod-slack-oauth|${corpo}`).digest("base64url");
}

export function assinarEstadoOAuth(chave: string, e: EstadoOAuth): string {
  const l = e.app ? { l: { p: e.app.porta, e: e.app.estado, d: e.app.desafio } } : {};
  const corpo = Buffer.from(JSON.stringify({ t: e.escopo.tenantId, p: e.escopo.pessoaId, a: e.slackAppId, n: e.nonce, x: e.expira, ...l }), "utf8").toString("base64url");
  return `${corpo}.${assinaturaDoEstado(chave, corpo)}`;
}

/** O que o state DIZ ser (sem conferir nada): só para achar o client secret no escopo certo. */
export function estadoOAuthAlegado(estado: unknown): EstadoOAuth | null {
  if (typeof estado !== "string" || estado.length > 1024) return null;
  const [corpo, sig, sobra] = estado.split(".");
  if (!corpo || !sig || sobra !== undefined) return null;
  try {
    const o = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8")) as { t?: unknown; p?: unknown; a?: unknown; n?: unknown; x?: unknown; l?: unknown };
    if (typeof o.t !== "string" || typeof o.p !== "string" || typeof o.a !== "string" || typeof o.n !== "string" || typeof o.x !== "number") return null;
    if (!UUID.test(o.t) || !UUID.test(o.p) || !UUID.test(o.a) || !/^[A-Za-z0-9_-]{16,64}$/.test(o.n)) return null;
    let app: LoopbackDoApp | undefined;
    if (o.l !== undefined) {
      const l = (o.l && typeof o.l === "object" ? o.l : {}) as { p?: unknown; e?: unknown; d?: unknown };
      const v = loopbackValido(l.p, l.e, l.d);
      if (!v) return null;
      app = v;
    }
    return { escopo: { tenantId: o.t, pessoaId: o.p }, slackAppId: o.a, nonce: o.n, expira: o.x, ...(app ? { app } : {}) };
  } catch {
    return null;
  }
}

/**
 * Confere a assinatura (tempo constante) e a validade. No state da web, o nonce também tem de casar com o cookie; no do
 * app, o cookie não existe (navegador do sistema) e quem prende é a prova na troca. O uso único é do banco (0191).
 */
export function conferirEstadoOAuth(chave: string, estado: string, nonceDoCookie: string | undefined, agoraMs: number): EstadoOAuth | null {
  const e = estadoOAuthAlegado(estado);
  if (!e || e.expira < agoraMs) return null;
  const [corpo = "", sig = ""] = estado.split(".");
  const esperado = Buffer.from(assinaturaDoEstado(chave, corpo));
  const recebido = Buffer.from(sig);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
  if (e.app) return e;
  if (!nonceDoCookie) return null;
  const a = Buffer.from(e.nonce);
  const b = Buffer.from(nonceDoCookie);
  return a.length === b.length && timingSafeEqual(a, b) ? e : null;
}

/** O nonce como o banco o guarda (SHA-256): o nonce em si só existe no state e no cookie. */
export function hashDoNonce(nonce: string): Buffer {
  return createHash("sha256").update(`nod-slack-nonce|${nonce}`, "utf8").digest();
}

/**
 * ADA-338: o código que o retorno entrega ao loopback do app (60 s, uso único). Como o token de eventos, alega o escopo
 * (a troca é pública e as tabelas têm RLS FORCE); o banco guarda só o SHA-256.
 *
 *   codigo = "sa_" base64url(JSON{t, p}) "." base64url(randomBytes(32))
 */
export const VALIDADE_CODIGO_APP_MS = 60_000;
const PREFIXO_CODIGO = "sa_";

export function cunharCodigoDoApp(escopo: Escopo): { codigo: string; hash: Buffer } {
  const alegado = Buffer.from(JSON.stringify({ t: escopo.tenantId, p: escopo.pessoaId }), "utf8").toString("base64url");
  const codigo = `${PREFIXO_CODIGO}${alegado}.${randomBytes(32).toString("base64url")}`;
  return { codigo, hash: hashDoToken(codigo) };
}

export function codigoDoAppAlegado(codigo: unknown): Escopo | null {
  if (typeof codigo !== "string" || codigo.length > 300 || !codigo.startsWith(PREFIXO_CODIGO)) return null;
  const [alegado, segredo, sobra] = codigo.slice(PREFIXO_CODIGO.length).split(".");
  if (!alegado || !segredo || sobra !== undefined || !/^[A-Za-z0-9_-]{43}$/.test(segredo)) return null;
  try {
    const o = JSON.parse(Buffer.from(alegado, "base64url").toString("utf8")) as { t?: unknown; p?: unknown };
    if (typeof o.t !== "string" || typeof o.p !== "string" || !UUID.test(o.t) || !UUID.test(o.p)) return null;
    return { tenantId: o.t, pessoaId: o.p };
  } catch {
    return null;
  }
}

/** A prova do processo principal confere com o desafio do state (SHA-256 em base64url), em tempo constante. */
export function provaConfere(desafio: string, prova: unknown): boolean {
  if (typeof prova !== "string" || !DESAFIO.test(prova)) return false;
  const a = Buffer.from(desafio, "utf8");
  const b = Buffer.from(createHash("sha256").update(prova).digest("base64url"), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * ADA-338: o `code` do Slack espera a troca do app cifrado (AES-256-GCM) com uma chave derivada do client secret do
 * app, que mora no cofre: a linha do banco sozinha não serve a ninguém. Formato: base64url(iv 12 | tag 16 | cifra).
 */
function chaveDoCode(clientSecret: string): Buffer {
  return createHmac("sha256", clientSecret).update("nod-slack-code|v1").digest();
}

export function cifrarCodeOAuth(clientSecret: string, code: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chaveDoCode(clientSecret), iv);
  const cifra = Buffer.concat([c.update(code, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), cifra]).toString("base64url");
}

export function decifrarCodeOAuth(clientSecret: string, cifrado: string): string | null {
  try {
    const b = Buffer.from(cifrado, "base64url");
    if (b.length < 29) return null;
    const d = createDecipheriv("aes-256-gcm", chaveDoCode(clientSecret), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
