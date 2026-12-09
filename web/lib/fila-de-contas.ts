import type { ContaIa } from "../../src/contracts/contas-ia.ts";

/**
 * XUM-78 (07/12/2026, emenda da ADR-108): a troca de conta no limite segue SEMPRE a fila, seja de qual IA for. A fila que
 * alterna IAs (ChatGPT A, Claude B, ChatGPT C) troca de IA no meio da tarefa a cada conta que acaba; a tela de Provedores
 * avisa e oferece agrupar. Puro: a tela e os testes usam as mesmas regras.
 */

/** A chave em `preferencias.avisosFechados` de quem escolheu "Manter assim": o aviso vira uma linha e não insiste mais. */
export const CHAVE_FILA_ALTERNA = "fila-alterna";

type NaFila = Pick<ContaIa, "ia" | "posicao" | "entraNaTrocaAutomatica">;

/**
 * A fila alterna IAs? Só as contas NA FILA contam (a fora da fila só entra por escolha da pessoa, nunca na troca
 * sozinha), na ordem da posição: alterna quando uma IA volta depois de outra ter aparecido.
 */
export function filaAlternaIas(contas: readonly NaFila[]): boolean {
  const fila = contas.filter((c) => c.entraNaTrocaAutomatica).sort((a, b) => a.posicao - b.posicao);
  const fechadas = new Set<string>();
  let atual: string | null = null;
  for (const c of fila) {
    if (c.ia === atual) continue;
    if (fechadas.has(c.ia)) return true;
    if (atual !== null) fechadas.add(atual);
    atual = c.ia;
  }
  return false;
}

/**
 * "Agrupar por provedor" (Paper D3): a ordem nova dos ids. Só as contas LIGADAS (na fila) se agrupam: as IAs na ordem em que
 * aparecem primeiro entre elas (o provedor da 1ª conta ligada vem primeiro) e, dentro de cada IA, a ordem relativa de antes.
 * As desligadas vão para o fim, na ordem relativa delas (a tela também as mostra lá, sem número).
 */
export function agruparPorProvedor<T extends Pick<ContaIa, "id" | "ia" | "posicao" | "entraNaTrocaAutomatica">>(contas: readonly T[]): string[] {
  const emOrdem = [...contas].sort((a, b) => a.posicao - b.posicao);
  const ligadas = emOrdem.filter((c) => c.entraNaTrocaAutomatica);
  const ias: string[] = [];
  for (const c of ligadas) if (!ias.includes(c.ia)) ias.push(c.ia);
  return [...ias.flatMap((ia) => ligadas.filter((c) => c.ia === ia).map((c) => c.id)), ...emOrdem.filter((c) => !c.entraNaTrocaAutomatica).map((c) => c.id)];
}
