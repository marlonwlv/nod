import { copiarPorSelecao, type DocParaCopiar } from "./copiar-por-selecao.ts";

/**
 * NOD-8 (definido em 2026-10-22, protótipo v2.2 aprovado pelo Marlon): todo "Copiar" do nod mostra "✓ Copiado" por 2 s
 * e volta sozinho; o botão é uma região `aria-live="polite"` (o leitor de tela ouve o resultado) e não muda de largura
 * (o `[data-act]` dos botões de copiar tem largura mínima no CSS). No cartão da IA, que é renderizado de novo, o
 * anúncio sai pela região viva global (`anunciar` no main.ts). Antes era "Copiado" por 1,5 s.
 * Vale no `copiar-texto`, no `copiar-codigo` (bloco de código), no `ia-copiar-codigo` (cartão da IA) e no
 * Copiar do onboarding (o `BotaoCopiar` de web/react/onboarding/cartao-ia.tsx).
 */
export const COPIADO_MS = 2_000;
export const ROTULO_COPIADO = "✓ Copiado";
export const ROTULO_NAO_COPIOU = "Não copiou";
/** O atributo que todo botão de copiar leva no HTML (antes do clique: a região viva precisa existir antes da mudança). */
export const VIVO = 'aria-live="polite"';

type ListaDeClasses = { toggle(nome: string, forcar?: boolean): boolean; remove(...nomes: string[]): void };
type EstadoDoIcone = { textContent: string | null };
export type BotaoDeCopiar = {
  textContent: string | null;
  dataset: Record<string, string | undefined>;
  classList?: ListaDeClasses;
  querySelector?: (seletor: string) => EstadoDoIcone | null;
  getAttribute?: (nome: string) => string | null;
  setAttribute?: (nome: string, valor: string) => void;
};
export type RelogioDoCopiar = {
  agendar: (fn: () => void, ms: number) => number;
  cancelar: (id: number | undefined) => void;
  /** O timer de cada botão: o segundo clique cancela o do primeiro (não volta ao repouso no meio do aviso). */
  timers: WeakMap<object, number>;
};

export type AmbienteDeCopia = {
  clipboard?: { writeText(texto: string): Promise<void> } | null;
  documento?: DocParaCopiar | null;
};

/**
 * A infraestrutura única para copiar texto. A Clipboard API é preferida, mas não é garantida: ela pode existir e
 * recusar por permissão, origem sem HTTPS ou política do WebView. Nesses casos a seleção temporária mantém os botões
 * funcionando e apaga o texto do DOM logo depois da tentativa.
 */
export async function copiarTexto(texto: string, ambiente?: AmbienteDeCopia): Promise<boolean> {
  const globais = globalThis as { navigator?: { clipboard?: AmbienteDeCopia["clipboard"] }; document?: DocParaCopiar };
  const alvo = ambiente ?? { clipboard: globais.navigator?.clipboard, documento: globais.document };
  try {
    if (!alvo.clipboard) throw new Error("clipboard_indisponivel");
    await alvo.clipboard.writeText(texto);
    return true;
  } catch {
    if (!alvo.documento) return false;
    try { return copiarPorSelecao(alvo.documento, texto); } catch { return false; }
  }
}
/**
 * O resultado no próprio botão e a volta ao rótulo de repouso em 2 s. O repouso fica guardado no `data-repouso` no 1º
 * clique: o 2º clique, com "✓ Copiado" na tela, não o toma como repouso.
 */
export function mostrarCopia(el: BotaoDeCopiar, ok: boolean, r: RelogioDoCopiar): void {
  const estadoDoIcone = el.dataset.copiaIcone === "1" ? el.querySelector?.("[data-copia-status]") : null;
  if (estadoDoIcone && el.classList) {
    el.dataset.repousoAria ??= el.getAttribute?.("aria-label") ?? "Copiar";
    estadoDoIcone.textContent = ok ? "Copiado" : ROTULO_NAO_COPIOU;
    el.classList.toggle("copiado", ok);
    el.classList.toggle("copia-falhou", !ok);
    el.setAttribute?.("aria-label", ok ? "Copiado" : ROTULO_NAO_COPIOU);
    r.cancelar(r.timers.get(el));
    r.timers.set(el, r.agendar(() => {
      estadoDoIcone.textContent = "";
      el.classList?.remove("copiado", "copia-falhou");
      el.setAttribute?.("aria-label", el.dataset.repousoAria ?? "Copiar");
    }, COPIADO_MS));
    return;
  }
  el.dataset.repouso ??= el.textContent ?? "Copiar";
  el.textContent = ok ? ROTULO_COPIADO : ROTULO_NAO_COPIOU;
  r.cancelar(r.timers.get(el));
  r.timers.set(el, r.agendar(() => { el.textContent = el.dataset.repouso ?? "Copiar"; }, COPIADO_MS));
}
