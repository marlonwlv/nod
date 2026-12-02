import type { Tela } from "../estado/reducer.ts";

/**
 * XUM (02/12/2026, pedido do Marlon): a tela Tarefas abre "Por estado" para todo mundo, inclusive quem nunca escolheu.
 * Quem liga o switch "Por bot" fica com a escolha lembrada neste navegador (localStorage, conveniência de quem vê, como
 * as abas de tarefa); desligar volta ao padrão e apaga a marca. Sem storage (ou com o valor estranho), vale o padrão.
 */
export const CHAVE_DA_VISTA_DAS_TAREFAS = "nod.tarefas.vista";

export type VistaDasTarefas = "por-estado" | "por-bot";

type Armazem = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function lerVistaDasTarefas(armazem: Armazem | null): VistaDasTarefas {
  try {
    return armazem?.getItem(CHAVE_DA_VISTA_DAS_TAREFAS) === "por-bot" ? "por-bot" : "por-estado";
  } catch {
    return "por-estado";
  }
}

export function gravarVistaDasTarefas(armazem: Armazem | null, vista: VistaDasTarefas): void {
  try {
    if (vista === "por-bot") armazem?.setItem(CHAVE_DA_VISTA_DAS_TAREFAS, "por-bot");
    else armazem?.removeItem(CHAVE_DA_VISTA_DAS_TAREFAS);
  } catch {
    // sem storage, a escolha vale só nesta página
  }
}

/** A tela Tarefas com que a barra lateral, o menu das abas e a paleta abrem: Por estado, ou Por bot se foi a escolha. */
export function telaDasTarefas(armazem: Armazem | null): Extract<Tela, { tipo: "trabalhos" }> {
  return lerVistaDasTarefas(armazem) === "por-bot" ? { tipo: "trabalhos", porBot: true } : { tipo: "trabalhos" };
}
