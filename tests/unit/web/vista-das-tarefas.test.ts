import { describe, expect, it } from "vitest";
import { CHAVE_DA_VISTA_DAS_TAREFAS, gravarVistaDasTarefas, lerVistaDasTarefas, telaDasTarefas } from "../../../web/lib/vista-das-tarefas.ts";

/**
 * XUM (02/12/2026, pedido do Marlon): a tela Tarefas abre Por estado para quem nunca escolheu; quem liga o switch Por bot
 * fica com a escolha lembrada neste navegador, e desligar volta ao padrão.
 */
function armazem(inicial: Record<string, string> = {}) {
  const m = new Map(Object.entries(inicial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe("a vista com que a tela Tarefas abre", () => {
  it("sem preferência salva (ou sem storage), abre Por estado", () => {
    expect(lerVistaDasTarefas(armazem())).toBe("por-estado");
    expect(telaDasTarefas(armazem())).toEqual({ tipo: "trabalhos" });
    expect(telaDasTarefas(null)).toEqual({ tipo: "trabalhos" });
  });

  it("um valor estranho ou um storage que falha valem o padrão", () => {
    expect(telaDasTarefas(armazem({ [CHAVE_DA_VISTA_DAS_TAREFAS]: "lixo" }))).toEqual({ tipo: "trabalhos" });
    const quebrado = { getItem: () => { throw new Error("bloqueado"); }, setItem: () => { throw new Error("cheio"); }, removeItem: () => { throw new Error("x"); } };
    expect(lerVistaDasTarefas(quebrado)).toBe("por-estado");
    expect(() => gravarVistaDasTarefas(quebrado, "por-bot")).not.toThrow();
  });

  it("a escolha Por bot é lembrada; voltar a Por estado apaga a marca", () => {
    const a = armazem();
    gravarVistaDasTarefas(a, "por-bot");
    expect(a.m.get(CHAVE_DA_VISTA_DAS_TAREFAS)).toBe("por-bot");
    expect(telaDasTarefas(a)).toEqual({ tipo: "trabalhos", porBot: true });
    gravarVistaDasTarefas(a, "por-estado");
    expect(a.m.has(CHAVE_DA_VISTA_DAS_TAREFAS)).toBe(false);
    expect(telaDasTarefas(a)).toEqual({ tipo: "trabalhos" });
  });
});

describe("no main: toda entrada da tela Tarefas usa a vista lembrada", () => {
  it("barra lateral, paleta, menu das abas e o voltar da tarefa abrem com telaDasTarefas; o switch grava a escolha", async () => {
    const { readFileSync } = await import("node:fs");
    const main = readFileSync(new URL("../../../web/main.ts", import.meta.url), "utf8");
    expect(main).not.toMatch(/navegar\(\{ tipo: "trabalhos" \}\)/);
    expect(main).not.toContain('tela === "trabalhos" || tela === "tarefas"');
    expect(main.match(/navegar\(telaDasTarefas\(guardadoDoNavegador\(\)\)\)/g)?.length).toBe(4);
    expect(main).toContain('w?.tipo === "trabalhos" ? telaDasTarefas(guardadoDoNavegador())');
    expect(main).toContain('if (!botEscolhido) gravarVistaDasTarefas(guardadoDoNavegador(), porEstado ? "por-estado" : "por-bot");');
  });
});
