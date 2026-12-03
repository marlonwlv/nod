import { describe, expect, it } from "vitest";
import { escolherFala, type Fala } from "../../../src/domain/fala-da-pessoa.ts";
import { descricaoJuntada } from "../../../src/domain/juntar-tarefas.ts";

// Regression: QA do PR #436 (NOD-516) — a fala que autoriza pelo contexto é a mais recente do turno, e a descrição
// juntada não leva marcação de markdown (a descrição da tarefa é texto puro na tela: "**" aparecia literal).
// Found by /qa on 2026-12-02
const T0 = 1_800_000_000_000;
const fala = (texto: string, criadoEm: number): Fala => ({ id: `f${criadoEm}`, conversaId: "cv", texto, criadoEm });

describe("QA do PR #436 (NOD-516)", () => {
  it("pelo contexto vale a fala mais recente do turno (a de antes da pergunta do card não responde)", () => {
    const falas = [fala("obrigado", T0), fala("cancela essa", T0 + 2000)];
    const r = escolherFala({ falas, citacoes: { codigo: "ADA-338", linearId: null }, perguntaEm: T0 + 1000, peloContexto: { ok: true } });
    expect(r).toMatchObject({ ok: true, fala: { id: falas[1]!.id } });
  });

  it("a descrição juntada é texto puro: sem negrito de markdown, que a tela mostra literal", () => {
    const d = descricaoJuntada("Original", [{ codigo: "ADA-339", titulo: "Mac e Windows", descricao: "Testar nos dois", comentarios: [] }], 4000);
    expect(d).not.toContain("**");
    expect(d).toContain("Juntada de ADA-339: Mac e Windows");
  });
});
