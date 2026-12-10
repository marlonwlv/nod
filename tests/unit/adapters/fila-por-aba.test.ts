import { describe, expect, it } from "vitest";
import { criarFilaPorAba } from "../../../src/adapters/navegador/fila-por-aba.ts";

const adiado = () => {
  let soltar!: () => void;
  const p = new Promise<void>((r) => { soltar = r; });
  return { p, soltar };
};

describe("fila serial por aba (XUM-54)", () => {
  it("a mesma aba roda uma por vez, na ordem; abas diferentes não se esperam", async () => {
    const naFila = criarFilaPorAba();
    const eventos: string[] = [];
    const a1 = adiado();
    const um = naFila("a", async () => { eventos.push("a1:inicio"); await a1.p; eventos.push("a1:fim"); });
    const dois = naFila("a", async () => { eventos.push("a2"); });
    const outra = naFila("b", async () => { eventos.push("b1"); });
    await outra;
    expect(eventos).toEqual(["a1:inicio", "b1"]);
    a1.soltar();
    await Promise.all([um, dois]);
    expect(eventos).toEqual(["a1:inicio", "b1", "a1:fim", "a2"]);
  });

  it("a falha de uma operação chega a quem chamou e não trava nem contamina a próxima", async () => {
    const naFila = criarFilaPorAba();
    const falha = naFila("a", async () => { throw new Error("quebrou"); });
    const depois = naFila("a", async () => 42);
    await expect(falha).rejects.toThrow("quebrou");
    await expect(depois).resolves.toBe(42);
  });

  it("a fila vazia não guarda chave nenhuma, nem depois de falha (sem vazar memória por bot)", async () => {
    const naFila = criarFilaPorAba();
    const a1 = adiado();
    const um = naFila("a", () => a1.p);
    const falha = naFila("b", async () => { throw new Error("x"); });
    expect(naFila.tamanho()).toBe(2);
    await expect(falha).rejects.toThrow("x");
    a1.soltar();
    await um;
    await new Promise((r) => setTimeout(r, 0));
    expect(naFila.tamanho()).toBe(0);
  });

  it("um erro síncrono dentro da operação vira rejeição, sem derrubar a fila", async () => {
    const naFila = criarFilaPorAba();
    const sincrono = naFila("a", () => { throw new Error("na hora"); });
    await expect(sincrono).rejects.toThrow("na hora");
    await expect(naFila("a", async () => "ok")).resolves.toBe("ok");
  });
});

describe("observador da fila (XUM-70)", () => {
  it("recebe o rótulo, quanto cada operação esperou e quantas estavam na frente quando ela entrou", async () => {
    let agora = 0;
    const vistos: [string, number, number][] = [];
    const naFila = criarFilaPorAba({ agora: () => agora, observar: (rotulo, espera, aFrente) => { vistos.push([rotulo, espera, aFrente]); } });
    const a1 = adiado();
    const um = naFila("op:x", () => a1.p, "bot-1");
    const dois = naFila("op:x", async () => "dois", "bot-1");
    const tres = naFila("op:x", async () => "tres", "bot-1");
    await Promise.resolve();
    agora = 250;
    a1.soltar();
    await Promise.all([um, dois, tres]);
    expect(vistos).toEqual([["bot-1", 0, 0], ["bot-1", 250, 1], ["bot-1", 250, 2]]);
    // Fila vazia de novo: a próxima não tem ninguém na frente.
    await naFila("op:x", async () => undefined, "bot-1");
    expect(vistos.at(-1)).toEqual(["bot-1", 0, 0]);
  });

  it("revisão XUM-70: a operação sem rótulo (o comando por dentro, `cmd:`) não é observada, mas conta na frente das outras", async () => {
    let agora = 0;
    const vistos: [string, number, number][] = [];
    const naFila = criarFilaPorAba({ agora: () => agora, observar: (rotulo, espera, aFrente) => { vistos.push([rotulo, espera, aFrente]); } });
    const a1 = adiado();
    const semRotulo = naFila("cmd:x", () => a1.p);
    const comRotulo = naFila("cmd:x", async () => "ok", "bot-1");
    await Promise.resolve();
    agora = 80;
    a1.soltar();
    await Promise.all([semRotulo, comRotulo]);
    expect(vistos).toEqual([["bot-1", 80, 1]]);
  });

  it("o observador que lança não atrasa nem derruba a operação; falha da operação também libera a contagem", async () => {
    const vistos: number[] = [];
    let quebrar = true;
    const naFila = criarFilaPorAba({ observar: (_r, _e, aFrente) => { vistos.push(aFrente); if (quebrar) throw new Error("telemetria quebrada"); } });
    await expect(naFila("a", async () => 1, "bot")).resolves.toBe(1);
    await expect(naFila("a", async () => { throw new Error("falhou"); }, "bot")).rejects.toThrow("falhou");
    quebrar = false;
    await naFila("a", async () => 2, "bot");
    expect(vistos).toEqual([0, 0, 0]);
    await new Promise((r) => setTimeout(r, 0));
    expect(naFila.tamanho()).toBe(0);
  });
});
