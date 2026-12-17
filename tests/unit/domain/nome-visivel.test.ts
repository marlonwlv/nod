import { describe, expect, it } from "vitest";
import { nomeVisivel } from "../../../src/domain/texto-bem-formado.ts";
import { apelidoValido } from "../../../src/domain/contas-da-ia.ts";

// QA-247: nome de máquina e apelido de conta de IA só com invisível ficavam gravados (linha sem título na lista), e a
// marca de direção (U+202E) invertia o nome na tela.
describe("nomeVisivel (QA-247)", () => {
  it("só invisível não é nome", () => {
    expect(nomeVisivel("​")).toBe("");
    expect(nomeVisivel(" ​⁠﻿ ")).toBe("");
    expect(nomeVisivel("‮")).toBe("");
    expect(apelidoValido("​​")).toBeNull();
  });
  it("tira controle e marca de direção, colapsa espaços e mantém o resto", () => {
    expect(nomeVisivel("  Mac   da  sala ")).toBe("Mac da sala");
    expect(nomeVisivel("vm‮gnp.exe")).toBe("vm gnp.exe");
    expect(nomeVisivel("a\u0007b")).toBe("a b");
    expect(nomeVisivel("Família 👨‍👩‍👧")).toBe("Família 👨‍👩‍👧");
    expect(nomeVisivel("Mac Pro")).toBe("Mac Pro");
    expect(apelidoValido("  Pessoal ")).toBe("Pessoal");
  });
});
