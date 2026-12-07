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

  it("um erro síncrono dentro da operação vira rejeição, sem derrubar a fila", async () => {
    const naFila = criarFilaPorAba();
    const sincrono = naFila("a", () => { throw new Error("na hora"); });
    await expect(sincrono).rejects.toThrow("na hora");
    await expect(naFila("a", async () => "ok")).resolves.toBe("ok");
  });
});
