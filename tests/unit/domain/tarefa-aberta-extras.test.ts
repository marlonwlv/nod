import { describe, expect, it } from "vitest";
import type { RunDaTarefa } from "../../../src/contracts/quadro-comentarios.ts";
import { acoesRapidasDaTarefa, bloqueiosDaEtapa, depoisDoDisparo, despertadoresDosRuns, etapasDaMae, intervaloLegivel, lerOpDeEtapa, lerOpDespertador, quemAcordar, condicaoVale, tituloDaCondicao, voltaDaCondicao } from "../../../src/domain/tarefa-aberta-extras.ts";

/** ADR-202 (2026-12-04): o que a tarefa aberta tira do que o nod já sabe — a volta marcada como despertador e as ações rápidas. */
const run = (turnoId: string, o: Partial<RunDaTarefa> = {}): RunDaTarefa => ({ turnoId, agenteId: "d", agenteNome: "Dante", comentarioId: null, execucao: 1, estado: "rodando", turnoAtual: `${turnoId}-r`, criadoEm: 1, comecouEm: null, terminouEm: null, custoUsd: null, tokens: null, ultimaFrase: null, motivo: null, ...o });

describe("despertadores a partir da volta marcada (regra 1, fase 1)", () => {
  it("o run que dorme até a CI ou a hora vira despertador, do que acorda primeiro; o resto não", () => {
    const l = despertadoresDosRuns([
      run("r1", { esperando: true, espera: { tipo: "hora", texto: "conferir o deploy", em: 2_000, prUrl: null, podeAcordar: true } }),
      run("r2", { esperando: true, espera: { tipo: "ci", texto: "a CI do PR #12", em: 1_000, prUrl: "https://x/pull/12", podeAcordar: false } }),
      run("r3", { esperando: true, espera: { tipo: "pessoa", texto: "sua resposta", em: null, prUrl: null, podeAcordar: false } }),
      run("r4", { estado: "concluido" }),
    ]);
    expect(l.map((d) => [d.id, d.tipo, d.titulo])).toEqual([["r2", "condicao", "Quando a CI do PR #12 terminar"], ["r1", "horario", "Conferir o deploy"]]);
    expect(l[1]).toMatchObject({ agenteNome: "Dante", pedido: "volta à tarefa", vale: "uma_vez", proximoEm: 2_000, turnoId: "r1", podeAcordar: true });
  });
});

describe("ações rápidas (regra 5)", () => {
  it("o catálogo padrão vai a quem a tarefa aciona; \"Revisar o PR\" só com PR; sem responsável, nenhuma", () => {
    expect(acoesRapidasDaTarefa({ agenteId: "d", temPr: true }).map((a) => a.rotulo)).toEqual(["Revisar o PR", "Escrever os testes", "Resumir para o time"]);
    expect(acoesRapidasDaTarefa({ agenteId: "d", temPr: false }).map((a) => a.id)).toEqual(["escrever-testes", "resumir"]);
    expect(acoesRapidasDaTarefa({ agenteId: null, temPr: true })).toEqual([]);
  });
});


describe("subtarefas em etapas (regras 2 e 3)", () => {
  const t = (id: string, o: { maeId?: string | null; etapa?: number | null; bloqueadaPor?: string[]; terminada?: boolean } = {}) => ({ id, maeId: null, etapa: null, bloqueadaPor: [], terminada: false, ...o });
  it("as etapas: concluída, a primeira não concluída anda, as depois esperam", () => {
    const e = etapasDaMae([{ etapa: 1, estado: "feita" as const }, { etapa: 2, estado: "andamento" as const }, { etapa: 3, estado: "esperando" as const }, { etapa: null, estado: "feita" as const }]);
    expect(e.map((x) => [x.n, x.estado, x.subtarefas.length])).toEqual([[1, "concluida", 2], [2, "andamento", 1], [3, "esperando", 1]]);
  });
  it("os bloqueios da etapa são as irmãs da etapa anterior (não as de duas antes)", () => {
    const irmas = [{ id: "a", etapa: 1, estado: "feita" as const }, { id: "b", etapa: 2, estado: "andamento" as const }, { id: "c", etapa: 3, estado: "esperando" as const }];
    expect(bloqueiosDaEtapa({ id: "c", etapa: 3 }, irmas).map((x) => x.id)).toEqual(["b"]);
    expect(bloqueiosDaEtapa({ id: "a", etapa: 1 }, irmas)).toEqual([]);
  });
  it("o parse: mae, etapa (1 a 20), bloquear e desbloquear", () => {
    expect(lerOpDeEtapa({ mae: " NOD-1 ", etapa: 2, bloquear: ["NOD-3"] })).toEqual({ mae: "NOD-1", etapa: 2, bloquear: ["NOD-3"] });
    expect(lerOpDeEtapa({ etapa: 0 })).toMatchObject({ erro: expect.any(String) });
    expect(lerOpDeEtapa({ bloquear: "NOD-3" })).toMatchObject({ erro: expect.any(String) });
  });
  it("quem acordar: a mãe quando a etapa fecha (com a próxima), a irmã liberada e o bloqueio marcado que terminou", () => {
    const l = [
      t("mae"), t("a", { maeId: "mae", etapa: 1, terminada: true }), t("b", { maeId: "mae", etapa: 1, terminada: true }),
      t("c", { maeId: "mae", etapa: 2 }), t("x", { bloqueadaPor: ["b"] }), t("y", { bloqueadaPor: ["b", "c"] }),
    ];
    expect(quemAcordar(l, new Set(["b"]))).toEqual([
      { tarefaId: "mae", texto: "Etapa 1 concluída (2 de 2). A etapa 2 pode começar.", chave: "Etapa 1 concluída" },
      { tarefaId: "c", texto: "Os bloqueios terminaram: pode começar.", chave: "Os bloqueios terminaram" },
      { tarefaId: "x", texto: "Os bloqueios terminaram: pode começar.", chave: "Os bloqueios terminaram" },
    ]);
    // A etapa ainda aberta não acorda ninguém; nada terminou agora, nada acontece.
    expect(quemAcordar([t("mae"), t("a", { maeId: "mae", etapa: 1, terminada: true }), t("b", { maeId: "mae", etapa: 1 })], new Set(["a"]))).toEqual([]);
    expect(quemAcordar(l, new Set())).toEqual([]);
  });
});

describe("despertadores próprios (regra 1, fase 2)", () => {
  const base = { tipo: "repeticao" as const, aCadaMin: 60, ate: null, teto: null, disparos: 0, recentes: [] as number[] };
  it("depois do disparo: a próxima vez, o teto e o até acabam; o uma vez acaba; 8 em 20 min pausa", () => {
    expect(depoisDoDisparo(base, 1_000_000)).toEqual({ proximoEm: 1_000_000 + 3_600_000, disparos: 1, recentes: [1_000_000], pausado: null });
    expect(depoisDoDisparo({ ...base, teto: 3, disparos: 2 }, 1).proximoEm).toBeNull();
    expect(depoisDoDisparo({ ...base, ate: 1_000 + 3_000_000 }, 1_000).proximoEm).toBeNull();
    expect(depoisDoDisparo({ ...base, tipo: "horario", aCadaMin: null }, 1).proximoEm).toBeNull();
    const agora = 100 * 60_000;
    expect(depoisDoDisparo({ ...base, recentes: Array.from({ length: 7 }, (_, i) => agora - i * 60_000) }, agora).pausado).toBe("8 vezes em 20 min");
    // Os de fora da janela não contam.
    expect(depoisDoDisparo({ ...base, recentes: Array.from({ length: 7 }, () => agora - 30 * 60_000) }, agora).recentes).toEqual([agora]);
  });
  it("o intervalo legível e o parse (quando é obrigatório; faixas)", () => {
    expect([30, 60, 90, 1440, 2880].map(intervaloLegivel)).toEqual(["30 min", "1 h", "1 h 30 min", "1 dia", "2 dias"]);
    expect(lerOpDespertador({ pedido: "confere o CI", a_cada_min: 60, teto: 8 })).toEqual({ pedido: "confere o CI", a_cada_min: 60, teto: 8 });
    expect(lerOpDespertador({ pedido: "confere" })).toMatchObject({ erro: expect.stringContaining("quando") });
    expect(lerOpDespertador({ pedido: "x", a_cada_min: 1 })).toMatchObject({ erro: expect.any(String) });
    expect(lerOpDespertador({ pedido: "x", em: "amanhã" })).toMatchObject({ erro: expect.any(String) });
  });
});

describe("despertador por condição (0200)", () => {
  it("a condição: PR que passou nos testes, mergeado, com conflito, ou a coluna", () => {
    const pr = (o: Partial<{ estado: string; ci: string | null; conflito: boolean }>) => ({ estado: "aberto", ci: null, conflito: false, ...o });
    expect(condicaoVale("pr_ci_ok", { status: "fazendo", prs: [pr({ ci: "ok" })] })).toBe(true);
    expect(condicaoVale("pr_ci_ok", { status: "fazendo", prs: [pr({ ci: "ok", estado: "fechado" })] })).toBe(false);
    expect(condicaoVale("pr_mergeado", { status: "feito", prs: [pr({ estado: "mergeado" })] })).toBe(true);
    expect(condicaoVale("pr_conflito", { status: "fazendo", prs: [pr({ conflito: true })] })).toBe(true);
    expect(condicaoVale("status:revisao", { status: "revisao", prs: [] })).toBe(true);
    expect(tituloDaCondicao("status:revisao", "Em revisão")).toBe("Quando a tarefa for para Em revisão");
  });
  it("a volta: dispara na passagem a verdadeiro, não pelo que o próprio bot fez; uma vez acaba; o prazo acorda ou encerra", () => {
    const d = { vale: "uma_vez" as const, ate: null, aoVencer: "encerra" as const, ultimo: false };
    expect(voltaDaCondicao(d, true, 1)).toEqual({ dispara: true, prazo: false, fim: true, ultimo: true });
    expect(voltaDaCondicao({ ...d, vale: "sempre" }, true, 1)).toEqual({ dispara: true, prazo: false, fim: false, ultimo: true });
    expect(voltaDaCondicao({ ...d, ultimo: true }, true, 1).dispara).toBe(false);
    expect(voltaDaCondicao(d, true, 1, true)).toEqual({ dispara: false, prazo: false, fim: false, ultimo: true });
    expect(voltaDaCondicao({ ...d, ate: 0, aoVencer: "acorda" }, false, 1)).toEqual({ dispara: true, prazo: true, fim: true, ultimo: false });
    expect(voltaDaCondicao({ ...d, ate: 0 }, false, 1)).toEqual({ dispara: false, prazo: true, fim: true, ultimo: false });
    expect(lerOpDespertador({ pedido: "x", quando: "pr_ci_ok", vale: "sempre", ao_vencer: "acorda" })).toEqual({ pedido: "x", quando: "pr_ci_ok", vale: "sempre", ao_vencer: "acorda" });
    expect(lerOpDespertador({ pedido: "x", quando: "status:EM REVISAO" })).toMatchObject({ erro: expect.any(String) });
    expect(lerOpDespertador({ pedido: "x", quando: "pr_ci_ok", a_cada_min: 60 })).toMatchObject({ erro: expect.stringContaining("sozinho") });
  });
});
