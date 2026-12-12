import { describe, expect, it } from "vitest";
import { CADENCIA_PADRAO } from "../../../../src/contracts/autonomia.ts";
import { blocosDeCasos, cadenciaOuPadrao, diasDoPeriodo, lerCadencia, mesmaCadencia, periodoAnterior, periodoDe, sugerirCadencia } from "../../../../src/domain/autonomia/periodo.ts";

const SP = "America/Sao_Paulo";
/** São Paulo está em UTC-3 o ano todo desde 2019. */
const emSP = (iso: string): number => Date.parse(`${iso}-03:00`);

describe("ADR-205: o período do balanço de Autonomia", () => {
  it("semana que fecha na sexta vai de sábado 00:00 a sábado 00:00, no fuso da pessoa", () => {
    // 2026-12-10 é quinta.
    const p = periodoDe({ tipo: "semana", dia: 5 }, emSP("2026-12-10T15:00:00"), SP);
    expect(p).toEqual({ inicio: emSP("2026-12-05T00:00:00"), fim: emSP("2026-12-12T00:00:00") });
    expect(diasDoPeriodo(p)).toBe(7);
    // A sexta inteira ainda é da semana; o sábado já é da próxima.
    expect(periodoDe({ tipo: "semana", dia: 5 }, emSP("2026-12-11T23:59:59"), SP)).toEqual(p);
    expect(periodoDe({ tipo: "semana", dia: 5 }, emSP("2026-12-12T00:00:00"), SP).inicio).toBe(p.fim);
  });

  it("mês vai do dia 1 ao dia 1, inclusive na virada do ano", () => {
    expect(periodoDe({ tipo: "mes" }, emSP("2026-12-31T23:00:00"), SP)).toEqual({ inicio: emSP("2026-12-01T00:00:00"), fim: emSP("2027-01-01T00:00:00") });
    expect(periodoDe({ tipo: "mes" }, emSP("2026-02-10T08:00:00"), SP)).toEqual({ inicio: emSP("2026-02-01T00:00:00"), fim: emSP("2026-03-01T00:00:00") });
  });

  it("dia fecha na hora escolhida: antes dela, o período começou ontem", () => {
    const c = { tipo: "dia", hora: 18 } as const;
    expect(periodoDe(c, emSP("2026-12-10T17:59:00"), SP)).toEqual({ inicio: emSP("2026-12-09T18:00:00"), fim: emSP("2026-12-10T18:00:00") });
    expect(periodoDe(c, emSP("2026-12-10T18:00:00"), SP)).toEqual({ inicio: emSP("2026-12-10T18:00:00"), fim: emSP("2026-12-11T18:00:00") });
  });

  it("hora e minutos alinham no relógio, sem depender do fuso", () => {
    const t = Date.parse("2026-12-10T15:47:30Z");
    expect(periodoDe({ tipo: "hora" }, t, SP)).toEqual({ inicio: Date.parse("2026-12-10T15:00:00Z"), fim: Date.parse("2026-12-10T16:00:00Z") });
    expect(periodoDe({ tipo: "minutos", n: 15 }, t, SP)).toEqual({ inicio: Date.parse("2026-12-10T15:45:00Z"), fim: Date.parse("2026-12-10T16:00:00Z") });
  });

  it("o período anterior encosta no atual, em toda cadência", () => {
    const agora = emSP("2026-12-10T15:00:00");
    for (const c of [{ tipo: "minutos", n: 30 }, { tipo: "hora" }, { tipo: "dia", hora: 9 }, { tipo: "semana", dia: 0 }, { tipo: "mes" }] as const) {
      const atual = periodoDe(c, agora, SP);
      const antes = periodoAnterior(c, atual, SP);
      expect(antes.fim).toBe(atual.inicio);
      expect(antes.inicio).toBeLessThan(antes.fim);
    }
  });

  it("fuso com horário de verão: o dia de 23 horas não desloca o fechamento", () => {
    // Em Nova York o relógio adianta em 2026-03-08: o período diário das 9h tem 23 horas.
    const p = periodoDe({ tipo: "dia", hora: 9 }, Date.parse("2026-03-08T20:00:00Z"), "America/New_York");
    expect(p).toEqual({ inicio: Date.parse("2026-03-08T13:00:00Z"), fim: Date.parse("2026-03-09T13:00:00Z") });
    expect(periodoAnterior({ tipo: "dia", hora: 9 }, p, "America/New_York")).toEqual({ inicio: Date.parse("2026-03-07T14:00:00Z"), fim: Date.parse("2026-03-08T13:00:00Z") });
  });

  it("fuso desconhecido cai em UTC em vez de derrubar a leitura", () => {
    expect(periodoDe({ tipo: "mes" }, Date.parse("2026-12-10T00:00:00Z"), "Lugar/Nenhum")).toEqual({ inicio: Date.parse("2026-12-01T00:00:00Z"), fim: Date.parse("2027-01-01T00:00:00Z") });
  });

  it("lê a cadência guardada e recusa o que está fora da lista fechada", () => {
    expect(lerCadencia({ tipo: "semana", dia: 5 })).toEqual({ tipo: "semana", dia: 5 });
    expect(lerCadencia({ tipo: "dia", hora: 18, extra: 1 })).toEqual({ tipo: "dia", hora: 18 });
    expect(lerCadencia({ tipo: "minutos", n: 30 })).toEqual({ tipo: "minutos", n: 30 });
    for (const ruim of [null, "semana", [], { tipo: "ano" }, { tipo: "semana", dia: 7 }, { tipo: "dia", hora: 24 }, { tipo: "dia" }, { tipo: "minutos", n: 1 }, { tipo: "minutos", n: 2.5 }, { tipo: "minutos", n: 20000 }]) expect(lerCadencia(ruim)).toBeNull();
    expect(cadenciaOuPadrao(null)).toEqual(CADENCIA_PADRAO);
    expect(cadenciaOuPadrao({ tipo: "mes" })).toEqual({ tipo: "mes" });
  });

  it("a sugestão sai do volume de 30 dias; sem base não há sugestão", () => {
    expect(sugerirCadencia(0)).toBeNull();
    expect(sugerirCadencia(4)).toBeNull();
    expect(sugerirCadencia(40)).toEqual({ tipo: "mes" });
    expect(sugerirCadencia(300)).toEqual({ tipo: "semana", dia: 5 });
    expect(sugerirCadencia(2000)).toEqual({ tipo: "dia", hora: 18 });
    expect(sugerirCadencia(9000)).toEqual({ tipo: "hora" });
  });

  it("duas cadências são a mesma quando dizem o mesmo período", () => {
    expect(mesmaCadencia({ tipo: "semana", dia: 5 }, CADENCIA_PADRAO)).toBe(true);
    expect(mesmaCadencia({ tipo: "semana", dia: 4 }, CADENCIA_PADRAO)).toBe(false);
    expect(mesmaCadencia({ tipo: "mes" }, { tipo: "hora" })).toBe(false);
  });

  it("a cadência por contagem é lida de 5 a 1000 tarefas", () => {
    expect(lerCadencia({ tipo: "casos", n: 20, extra: 1 })).toEqual({ tipo: "casos", n: 20 });
    for (const ruim of [{ tipo: "casos" }, { tipo: "casos", n: 4 }, { tipo: "casos", n: 1001 }, { tipo: "casos", n: 7.5 }]) expect(lerCadencia(ruim)).toBeNull();
    expect(mesmaCadencia({ tipo: "casos", n: 20 }, { tipo: "casos", n: 20 })).toBe(true);
    expect(mesmaCadencia({ tipo: "casos", n: 20 }, { tipo: "casos", n: 50 })).toBe(false);
  });

  it("os blocos de casos são contados desde o primeiro caso: o em curso tem o resto, os de antes têm n", () => {
    // 13 casos, do mais novo (t=13) ao mais antigo (t=1); o 7 foi corrigido e o 2 falhou.
    const casos = Array.from({ length: 13 }, (_, i) => ({ terminadoEm: 13 - i, resultado: 13 - i === 7 ? "corrigida" as const : 13 - i === 2 ? "falhou" as const : "sozinha" as const }));
    const { atual, passados } = blocosDeCasos(casos, 13, 5, 100);
    expect(atual).toEqual({ inicio: 11, fim: 14, totais: { sozinha: 3, conferida: 0, corrigida: 0, falhou: 0 } });
    expect(passados).toEqual([
      { inicio: 6, fim: 11, totais: { sozinha: 4, conferida: 0, corrigida: 1, falhou: 0 } },
      { inicio: 1, fim: 6, totais: { sozinha: 4, conferida: 0, corrigida: 0, falhou: 1 } },
    ]);
    // Com a página curta, o bloco que não veio inteiro fica de fora.
    expect(blocosDeCasos(casos.slice(0, 9), 13, 5, 100).passados).toHaveLength(1);
  });

  it("bloco recém-fechado: o em curso está vazio, começa agora e o anterior é o que fechou", () => {
    const casos = Array.from({ length: 10 }, (_, i) => ({ terminadoEm: 10 - i, resultado: "sozinha" as const }));
    const { atual, passados } = blocosDeCasos(casos, 10, 5, 100);
    expect(atual).toEqual({ inicio: 100, fim: 101, totais: { sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 } });
    expect(passados.map((b) => [b.inicio, b.fim])).toEqual([[6, 11], [1, 6]]);
    expect(blocosDeCasos([], 0, 5, 100)).toEqual({ atual: { inicio: 100, fim: 101, totais: { sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 } }, passados: [] });
  });
});
