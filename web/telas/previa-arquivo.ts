import { formatoDaPrevia, type FormatoPrevia } from "../lib/icones-arquivo.ts";
import { htmlPreviaArquivo, htmlSemPrevia, PREVIA_MAX_BYTES, PREVIA_TETO_MS, type ContextoPrevia } from "../lib/previa-html.ts";
import { abrirSobreposicao } from "../lib/sobreposicao.ts";
import { ehFalhaDeImport, type AnexoDaPrevia } from "../lib/versao-nova.ts";

/**
 * NOD-327 (protótipo NOD-323 v3.1, j4-5 a j4-7 e j4-10): a prévia de um arquivo da conversa num modal claro, o mesmo
 * para todo formato. Topo com nome, contagem, Baixar e ×; clique fora, Esc ou × fecham e o foco volta ao card
 * (`web/lib/sobreposicao.ts`). Os bytes vêm da rota de anexos que já existe (`fetch` → `arrayBuffer`): o GET não muda
 * (CSP sandbox, nosniff, text/plain para não-imagem). Cada formato mora num módulo carregado por `import()` só aqui.
 *
 *   card [data-act=previa-arquivo] → <dialog> (topo + carregando) → fetch → limites → import(previa-<formato>)
 *     → desenhar(corpo, bytes, {nome, sinal}) ; erro, 404 ou 15 s → "Não dá para pré-visualizar este arquivo" + Baixar
 */

/** O contrato de todo módulo de prévia (ADR-120): desenha no corpo e lança se não conseguir. */
export type ModuloPrevia = { desenhar(corpo: HTMLElement, bytes: ArrayBuffer, ctx: ContextoPrevia): Promise<{ contagem?: string }> };

const carregar = (f: FormatoPrevia): Promise<ModuloPrevia> => (f === "csv" ? import("../lib/previa-csv.ts") : f === "markdown" ? import("../lib/previa-markdown.ts") : import("../lib/previa-pdf.ts"));

class Sem404 extends Error {}

/**
 * XUM-86 (10/12/2026, visto na MIL-37), prévia de PDF que não abre: a tela carregada antes de um deploy pede `previa-pdf-<hash>.js` (e o
 * CSV e o markdown) pelo nome do build dela, e o deploy seguinte troca o nome (o pedaço importa o `index-<hash>.js`, que
 * muda a cada build) e o servidor não guarda o de antes. O `import()` dava 404 e caía no "Não dá para pré-visualizar",
 * com um PDF perfeito. Aqui a falha de import vai à recarga por versão nova (XUM-9, web/lib/versao-nova.ts, ligada pelo
 * main.ts): a página recarrega uma vez e a prévia abre sozinha na versão nova. Sem versão nova (a rede caiu, ou o
 * arquivo do mesmo build sumiu), devolve false e a mensagem com Baixar aparece como sempre.
 */
type AoFalharImport = (e: unknown, anexo: AnexoDaPrevia, cancelado?: () => boolean) => Promise<boolean>;
let aoFalharImport: AoFalharImport | null = null;
export function aoFalharImportDaPrevia(fn: AoFalharImport | null): void {
  aoFalharImport = fn;
}
/**
 * true = a página vai recarregar com a versão nova (fica o "Carregando…"); false = mostre o "Não dá…".
 * `cancelado` (QA-481): a prévia foi fechada enquanto o servidor conferia a versão; aí não recarrega.
 */
export async function recarregouPorVersaoNova(e: unknown, anexo: AnexoDaPrevia, cancelado?: () => boolean): Promise<boolean> {
  if (!aoFalharImport || !ehFalhaDeImport(e)) return false;
  try {
    return await aoFalharImport(e, anexo, cancelado);
  } catch {
    return false;
  }
}

/** O card do mesmo anexo na mesma casa (o chat ou a Biblioteca, NOD-326), depois de a conversa redesenhar. */
export function reencontrarCardDaPrevia(doc: Document, origem: HTMLElement, id: string): HTMLElement | null {
  const sel = `[data-act="previa-arquivo"][data-id="${CSS.escape(id)}"]`;
  const casa = origem.closest<HTMLElement>("[data-biblioteca]")?.dataset["biblioteca"];
  return doc.querySelector<HTMLElement>(casa !== undefined ? `[data-biblioteca="${CSS.escape(casa)}"] ${sel}` : `${sel}:not([data-biblioteca] *)`);
}

/**
 * Depois da recarga por versão nova: o card do anexo, se a tela recarregada já o mostra (o foco volta a ele ao fechar);
 * senão um card solto com os mesmos `data-*`, que abre a prévia do mesmo jeito.
 */
export function cardDaPreviaDepoisDaRecarga(doc: Document, a: AnexoDaPrevia): HTMLElement {
  const naTela = doc.querySelector<HTMLElement>(`[data-act="previa-arquivo"][data-id="${CSS.escape(a.id)}"]`);
  if (naTela?.dataset["url"] === a.url) return naTela;
  const card = doc.createElement("button");
  card.type = "button";
  card.dataset["act"] = "previa-arquivo";
  Object.assign(card.dataset, { id: a.id, url: a.url, nome: a.nome, mime: a.mime });
  return card;
}

export function abrirPreviaArquivo(origem: HTMLElement): HTMLDialogElement | null {
  const { id, url, nome = "arquivo", mime = "" } = origem.dataset;
  if (!id || !url) return null;
  const formato = formatoDaPrevia(mime, nome);
  if (!formato) return null;
  const ctrl = new AbortController();
  const dialog = abrirSobreposicao({
    classe: "previa-arquivo",
    rotulo: `Prévia de ${nome}`,
    html: htmlPreviaArquivo({ nome, url }),
    origem,
    // A conversa pode re-renderizar com o modal aberto: o foco volta ao card novo do mesmo anexo.
    // NOD-326: o mesmo anexo está no chat e na Biblioteca; o foco volta à casa de onde a prévia abriu.
    reencontrar: () => reencontrarCardDaPrevia(document, origem, id),
    seletorFechar: '[data-previa="fechar"]',
    aoFechar: () => ctrl.abort(new DOMException("fechou", "AbortError")),
  });
  dialog.classList.add(`previa-${formato}`);
  void preencher(dialog, { id, nome, url, mime, formato }, ctrl);
  return dialog;
}

async function preencher(dialog: HTMLDialogElement, a: AnexoDaPrevia & { formato: FormatoPrevia }, ctrl: AbortController): Promise<void> {
  const corpo = dialog.querySelector<HTMLElement>(".previa-corpo");
  const contagem = dialog.querySelector<HTMLElement>(".previa-contagem");
  if (!corpo) return;
  const relogio = setTimeout(() => ctrl.abort(new DOMException("tempo", "TimeoutError")), PREVIA_TETO_MS);
  const sinal = ctrl.signal;
  try {
    const desistiu = new Promise<never>((_, rejeitar) => {
      if (sinal.aborted) rejeitar(sinal.reason);
      sinal.addEventListener("abort", () => rejeitar(sinal.reason), { once: true });
    });
    desistiu.catch(() => undefined);
    const trabalho = (async () => {
      const r = await fetch(a.url, { signal: sinal, credentials: "same-origin" });
      if (r.status === 404) throw new Sem404();
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const declarado = Number(r.headers.get("content-length") ?? "0");
      if (declarado > PREVIA_MAX_BYTES) throw new Error("grande demais");
      const [bytes, modulo] = await Promise.all([r.arrayBuffer(), carregar(a.formato)]);
      // O teto de 15 s pode estourar enquanto o módulo ainda carrega: não apaga o "Não dá…" já mostrado.
      if (sinal.aborted) throw sinal.reason;
      if (bytes.byteLength > PREVIA_MAX_BYTES) throw new Error("grande demais");
      const alvo = document.createElement("div");
      alvo.className = `previa-${a.formato}-corpo`;
      corpo.replaceChildren(alvo);
      return modulo.desenhar(alvo, bytes, { nome: a.nome, sinal });
    })();
    trabalho.catch(() => undefined);
    const r = await Promise.race([trabalho, desistiu]);
    if (contagem && r.contagem) contagem.textContent = r.contagem;
    corpo.removeAttribute("aria-busy");
  } catch (e) {
    // Fechou no meio: o dialog já saiu, nada a mostrar.
    if (!dialog.isConnected || (sinal.aborted && (sinal.reason as DOMException | undefined)?.name === "AbortError")) return;
    // O pedaço do formato é de um deploy anterior: a página recarrega e a prévia reabre na versão nova.
    if (await recarregouPorVersaoNova(e, { id: a.id, url: a.url, nome: a.nome, mime: a.mime }, () => !dialog.isConnected)) return;
    if (!dialog.isConnected) return;
    ctrl.abort(new DOMException("falhou", "AbortError"));
    corpo.removeAttribute("aria-busy");
    corpo.innerHTML = htmlSemPrevia(a, !(e instanceof Sem404));
    if (e instanceof Sem404) dialog.querySelector(".previa-baixar")?.remove();
  } finally {
    clearTimeout(relogio);
  }
}
