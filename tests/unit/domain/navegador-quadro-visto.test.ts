import { describe, expect, it } from "vitest";
import { conferirQuadroVisto, lembrarQuadro, lerQuadroVisto, QUADROS_LEMBRADOS, TOLERANCIA_QUADRO_VISTO_MS, type QuadroRegistrado } from "../../../src/domain/navegador-quadro-visto.ts";

/** XUM-63: a tela que a pessoa viu ainda é a de agora? */
const ID = "11111111-2222-4333-8444-555555555555";
const base = (o: Partial<Parameters<typeof conferirQuadroVisto>[0]> = {}) => conferirQuadroVisto({
  visto: { streamId: ID, seq: 2 }, streamId: ID, enviadoSeq: 3, chaveAgora: "k", agora: 10_000,
  quadros: [{ seq: 1, chave: "k", em: 1_000 }, { seq: 2, chave: "k", em: 2_000 }, { seq: 3, chave: "k", em: 9_000 }],
  ...o,
});

describe("XUM-63: conferirQuadroVisto", () => {
  it("vale: o quadro foi mandado, a vista é a mesma e o seguinte chegou dentro da tolerância", () => {
    expect(base()).toBeNull();
    expect(base({ agora: 9_000 + TOLERANCIA_QUADRO_VISTO_MS })).toBeNull();
    // O último quadro (sem seguinte) vale para sempre: a página parada não manda outro.
    expect(base({ visto: { streamId: ID, seq: 3 }, agora: 9_999_999 })).toBeNull();
  });

  it("recusa com o motivo certo", () => {
    expect(base({ visto: null })).toBe("sem_quadro");
    expect(base({ visto: { streamId: "outro", seq: 2 } })).toBe("outro_stream");
    expect(base({ visto: { streamId: ID, seq: 4 } })).toBe("nao_exibido");
    expect(base({ enviadoSeq: 1 })).toBe("nao_exibido");
    expect(base({ chaveAgora: "outra-aba" })).toBe("outra_tela");
    expect(base({ agora: 9_000 + TOLERANCIA_QUADRO_VISTO_MS + 1 })).toBe("tela_mudou");
    expect(base({ toleranciaMs: 500, agora: 9_600 })).toBe("tela_mudou");
    // Saiu da lista (chegaram mais de QUADROS_LEMBRADOS depois dele).
    expect(base({ quadros: [{ seq: 3, chave: "k", em: 9_000 }] })).toBe("tela_mudou");
  });

  it("a vista de agora vale mais que a tolerância (a aba trocou há 1 ms)", () => {
    expect(base({ visto: { streamId: ID, seq: 3 }, chaveAgora: "b", agora: 9_001 })).toBe("outra_tela");
  });
});

describe("XUM-63: lerQuadroVisto e lembrarQuadro", () => {
  it("só aceita {streamId curto, seq inteiro de 1 a 2^32-1}", () => {
    expect(lerQuadroVisto({ streamId: ID, seq: 1 })).toEqual({ streamId: ID, seq: 1 });
    expect(lerQuadroVisto({ streamId: ID, seq: 0xffff_ffff })).toEqual({ streamId: ID, seq: 0xffff_ffff });
    for (const cru of [null, undefined, 1, "x", [], { streamId: ID }, { seq: 1 }, { streamId: ID, seq: 0 }, { streamId: ID, seq: 1.5 }, { streamId: ID, seq: 2 ** 32 }, { streamId: "x".repeat(65), seq: 1 }, { streamId: 5, seq: 1 }]) {
      expect(lerQuadroVisto(cru)).toBeNull();
    }
  });

  it("guarda só os mais novos", () => {
    const q: QuadroRegistrado[] = [];
    for (let i = 1; i <= QUADROS_LEMBRADOS + 5; i++) lembrarQuadro(q, { seq: i, chave: "k", em: i });
    expect(q).toHaveLength(QUADROS_LEMBRADOS);
    expect(q[0]!.seq).toBe(6);
    expect(q.at(-1)!.seq).toBe(QUADROS_LEMBRADOS + 5);
  });
});
