import type { ContextoPrevia } from "./previa-html.ts";
import { htmlDaPreviaMarkdown } from "./previa-markdown-html.ts";

/** XUM-40: o módulo de prévia do markdown (ADR-120): o HTML vem de previa-markdown-html.ts, puro e testável. */
export async function desenhar(corpo: HTMLElement, bytes: ArrayBuffer, ctx: ContextoPrevia): Promise<{ contagem: string }> {
  if (ctx.sinal.aborted) throw ctx.sinal.reason;
  const { html, contagem } = htmlDaPreviaMarkdown(bytes);
  corpo.innerHTML = html;
  return { contagem };
}
