import { esc } from "./render.ts";

/**
 * XUM-26 (pedido do Marlon, 2026-12-02): a migalha "‹ Provedores de IA / ChatGPT · Assinaturas GFK" só voltava pela
 * seta; o gesto natural é clicar no nome da página de cima. Agora a seta e o nome são UM botão (a mãozinha, o hover em
 * --ink-2 e o foco valem para os dois), com o aria-label "Voltar para <pai>". A parte atual fica fora do botão e não
 * é clicável. Enter e Espaço vêm de graça do <button>.
 */
export function migalhaDeVolta(o: { acao: string; pai: string; icone: string; classe?: string; extra?: string }): string {
  const classe = o.classe ? `migalha-voltar ${o.classe}` : "migalha-voltar";
  return `<button type="button" class="${esc(classe)}" data-act="${esc(o.acao)}" aria-label="Voltar para ${esc(o.pai)}"${o.extra ? ` ${o.extra}` : ""}><span class="migalha-seta">${o.icone}</span><span class="migalha-pai">${esc(o.pai)}</span></button>`;
}
