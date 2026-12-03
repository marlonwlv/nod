import type { ContextoPrevia } from "./previa-html.ts";
import { textoFormatado } from "./texto-formatado.ts";

/**
 * XUM-40: a prévia do relatório em markdown que o bot entregou (o README da evidência). O texto vem da rota de anexos como
 * text/plain (CSP sandbox, nosniff) e passa pelo MESMO formatador das falas do bot: títulos, listas, código, tabelas e
 * links http(s); todo o resto é escapado (HTML cru, `javascript:`, SVG embutido viram texto). Sem script, sem fetch extra.
 */
export async function desenhar(corpo: HTMLElement, bytes: ArrayBuffer, ctx: ContextoPrevia): Promise<{ contagem: string }> {
  if (ctx.sinal.aborted) throw ctx.sinal.reason;
  // fatal: bytes que não são UTF-8 caem no "Não dá para pré-visualizar" (com o Baixar), em vez de virar lixo na tela.
  const texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  corpo.innerHTML = `<article class="pv-md msg-texto">${textoFormatado(texto)}</article>`;
  const linhas = texto.split("\n").length;
  return { contagem: `${linhas.toLocaleString("pt-BR")} ${linhas === 1 ? "linha" : "linhas"}` };
}
