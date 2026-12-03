/**
 * ADA-252 (B01, Paper 00/02 "Barra lateral · Leapy"): com o workspace do time ligado, a barra é UMA grade de avatares
 * grandes — o Nod primeiro, depois os fixados e os outros, na ordem da conta — com o nome embaixo. As linhas horizontais
 * (avatar de 34 + título + prévia), os times e o "+ Novo time" (A05) são da barra antiga e não existem nesse desenho.
 * Puro, para o teste provar a ordem.
 */
export type BotDaGrade = { id: string; papel?: string | null; fixado?: boolean | null };

export function gradeDoWorkspace<A extends BotDaGrade>(g: { nod: A | null; comuns: readonly A[] }): A[] {
  const fixados = g.comuns.filter((a) => a.fixado);
  const outros = g.comuns.filter((a) => !a.fixado);
  return [...(g.nod ? [g.nod] : []), ...fixados, ...outros];
}

/** A legenda do bloco da grade: "Nome · título" (truncada pelo CSS); o Nod é só "Nod", como no Paper. */
export const legendaNaGrade = (a: { nome: string; titulo?: string | null; papel?: string | null }): string => (a.papel === "nod" || !a.titulo ? a.nome : `${a.nome} · ${a.titulo}`);

/**
 * B03/M04 (Paper 00/23, ADR-179): o tamanho da janela no computador, com o workspace do time ligado. `estreita` (< 600 px,
 * a janela com jeito de celular sem ser o celular de toque): a barra some e fica o topo de 52 px com o nome do workspace;
 * `intermediaria` (600–1279 px, o 1024 da auditoria): a barra expandida encolhe para 280 px e a conversa ganha o resto;
 * `larga`: a barra guardada de sempre (240–400).
 */
export const JANELA_ESTREITA = 600;
export const JANELA_INTERMEDIARIA = 1280;
export const BARRA_INTERMEDIARIA = 280;
export type ModoDaJanela = "estreita" | "intermediaria" | "larga";

export const modoDaJanela = (janela: number): ModoDaJanela => (janela < JANELA_ESTREITA ? "estreita" : janela < JANELA_INTERMEDIARIA ? "intermediaria" : "larga");

/** A barra como a janela intermediária mostra: a expandida no máximo com 280 px; a guardada não muda. */
export function barraNaJanela<B extends { larguraExpandida: number; compacta: boolean }>(b: B, janela: number): B {
  return modoDaJanela(janela) === "intermediaria" && !b.compacta && b.larguraExpandida > BARRA_INTERMEDIARIA ? { ...b, larguraExpandida: BARRA_INTERMEDIARIA } : b;
}
