/**
 * XUM-65 (definido em 2026-12-08): a janela que o site abre (popup de login, OAuth, `target=_blank`) é uma aba de
 * primeira classe do navegador do bot, com a aba que a abriu (`abertaPor`) e a hora em que apareceu.
 *
 * Medido em 2026-12-08 (agent-browser 0.43.0, Chromium do bot): `window.open('about:blank')` vira uma aba nova ativa em
 * about:blank e só depois navega para o login. O portão tratava about:blank ativo como aba perdida e voltava para a
 * primeira aba http (a de origem); o popup navegava em segundo plano e nem o bot nem a pessoa o viam. Quando o popup
 * fecha, o agent-browser ativa a aba que escolher, que nem sempre é a de origem.
 *
 * Regras (puras; o portão guarda o registro em memória por bot):
 * - A primeira observação depois de ligar só aprende as abas (as reabertas da pausa não são janelas novas).
 * - Aba que não estava na observação anterior é janela nova, aberta pela aba em que o bot/a pessoa estava.
 * - about:blank de janela nova com menos de `JANELA_EM_BRANCO_MS` é transitório: continua sendo o alvo. Depois do prazo,
 *   ou em about:blank que não é janela nova, vale a regra antiga (a primeira página http).
 * - A janela que era o alvo e fechou devolve o alvo à aba que a abriu, se ela ainda existe.
 */

import { redigirUrl } from "./segredos.ts";

/** Quanto um popup pode ficar em about:blank antes de ser tratado como aba perdida (OAuth lento ainda cabe). */
export const JANELA_EM_BRANCO_MS = 15_000;

/** Quem abriu a aba: o site (popup, link com target) ou o próprio bot/pessoa pelos comandos do nod. */
export type OrigemJanela = "pagina" | "nod";

export type AbaObservada = { id: string; url: string; ativa: boolean };

export type JanelaNova = { id: string; abertaPor: string | null; desde: number; origem: OrigemJanela };

export type RegistroJanelas = {
  /** As abas da última observação; null = ainda não observou desde que ligou. */
  vistas: ReadonlySet<string> | null;
  janelas: ReadonlyMap<string, JanelaNova>;
  /** A aba de origem para onde o alvo volta, depois de a janela que era o alvo fechar. */
  voltarPara: string | null;
};

export const registroVazio = (): RegistroJanelas => ({ vistas: null, janelas: new Map(), voltarPara: null });

export type Observacao = { registro: RegistroJanelas; abertas: JanelaNova[]; fechadas: JanelaNova[] };

/**
 * Compara as abas de agora com a observação anterior. `alvoAntes` é a aba em que o bot estava (a que abriu a janela).
 * `origem` diz quem abriu as abas novas desta observação (o portão passa "nod" logo depois de `abaNova`/`nova_aba`).
 */
export function observarJanelas(r: RegistroJanelas, abas: readonly AbaObservada[], alvoAntes: string | null, agora: number, origem: OrigemJanela = "pagina"): Observacao {
  const ids = new Set(abas.map((a) => a.id).filter((id) => id !== ""));
  if (r.vistas === null) return { registro: { vistas: ids, janelas: new Map(), voltarPara: null }, abertas: [], fechadas: [] };
  const janelas = new Map(r.janelas);
  const abertas: JanelaNova[] = [];
  const fechadas: JanelaNova[] = [];
  for (const id of ids) {
    if (r.vistas.has(id) || janelas.has(id)) continue;
    const j: JanelaNova = { id, abertaPor: alvoAntes !== null && alvoAntes !== id && r.vistas.has(alvoAntes) ? alvoAntes : null, desde: agora, origem };
    janelas.set(id, j);
    abertas.push(j);
  }
  let voltarPara = r.voltarPara !== null && ids.has(r.voltarPara) ? r.voltarPara : null;
  // Revisão: a janela do site que abriu junto e está ativa (o consentimento seguinte, o 3DS) é onde o fluxo continua; a
  // volta não ganha dela.
  const ativa = abas.find((a) => a.ativa)?.id;
  const abriuOutra = abertas.some((j) => j.origem === "pagina" && j.id === ativa);
  for (const [id, j] of janelas) {
    if (ids.has(id)) continue;
    janelas.delete(id);
    fechadas.push(j);
    // Só a janela em que o bot estava devolve o alvo; fechar uma janela de fundo não mexe na aba de agora.
    if (id === alvoAntes && j.abertaPor !== null && ids.has(j.abertaPor) && !abriuOutra) voltarPara = j.abertaPor;
  }
  return { registro: { vistas: ids, janelas, voltarPara }, abertas, fechadas };
}

const ehPagina = (url: string) => /^https?:/iu.test(url);

/** about:blank de janela nova dentro do prazo: está carregando o login, não é aba perdida. */
export function janelaEmBrancoTransitoria(r: RegistroJanelas, aba: AbaObservada | undefined, agora: number): boolean {
  if (!aba || aba.url !== "about:blank") return false;
  const j = r.janelas.get(aba.id);
  return j !== undefined && agora - j.desde < JANELA_EM_BRANCO_MS;
}

/**
 * A aba em que o bot deve operar: a de origem quando a janela-alvo fechou; a ativa; a janela nova ainda em branco; ou,
 * com a ativa em about:blank velho (ou sem ativa), a primeira página http.
 */
export function escolherAlvo<A extends AbaObservada>(r: RegistroJanelas, abas: readonly A[], agora: number): A | undefined {
  const volta = r.voltarPara !== null ? abas.find((a) => a.id === r.voltarPara) : undefined;
  if (volta) return volta;
  const ativa = abas.find((a) => a.ativa);
  if (ativa && ativa.url !== "about:blank") return ativa;
  if (janelaEmBrancoTransitoria(r, ativa, agora)) return ativa;
  return abas.find((a) => ehPagina(a.url)) ?? ativa;
}

/** A volta à aba de origem foi feita: o registro esquece o pedido. */
export const voltaFeita = (r: RegistroJanelas): RegistroJanelas => (r.voltarPara === null ? r : { ...r, voltarPara: null });

/**
 * QA (XUM-65): há janela do site aberta. O site pode fechá-la (ou abrir outra) entre duas ferramentas do bot, sem stream
 * nem clique dele; enquanto houver uma, o portão confere as abas antes de cada passo.
 */
export const temJanelaDoSite = (r: RegistroJanelas): boolean => [...r.janelas.values()].some((j) => j.origem === "pagina");

/** As abas que não voltam na retomada da pausa: as janelas do site (URL de OAuth com code/state, popup de pagamento). */
export const ehJanelaDoSite = (r: RegistroJanelas, id: string): boolean => r.janelas.get(id)?.origem === "pagina";

/**
 * Revisão (XUM-65): a URL que carrega credencial na query ou no fragmento (o `state` do login do Google, a volta com
 * `?code=`, o `#access_token=`) não volta na retomada da pausa, mesmo sem popup (OAuth na mesma aba). A lista de nomes é a
 * da política sensível do XUM-55 (`redigirUrl`): o que ela esconderia do modelo também não é reaberto.
 */
export const guardavelNaPausa = (url: string): boolean => redigirUrl(url, "sensivel") === url;
