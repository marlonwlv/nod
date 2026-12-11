import { describe, expect, it } from "vitest";
import { classificarCaso, passosDaVolta, reabriu, terminouAgora, totalDe, type PassoDoCaso } from "../../../../src/domain/autonomia/caso.ts";
import { COLUNAS_PADRAO } from "../../../../src/domain/colunas.ts";

const C = COLUNAS_PADRAO;
const bot = (de: string | null, para: string): PassoDoCaso => ({ de, para, autor: "agente" });
const pessoa = (de: string | null, para: string): PassoDoCaso => ({ de, para, autor: "pessoa" });
const regra = (de: string | null, para: string): PassoDoCaso => ({ de, para, autor: "regra" });
const caso = (passos: PassoDoCaso[], sinais: { respondeu?: boolean; decidiu?: boolean } = {}) => classificarCaso({ passos, colunas: C, respondeu: sinais.respondeu ?? false, decidiu: sinais.decidiu ?? false });

describe("ADR-205: a classificação de um caso da Autonomia", () => {
  it("sozinha: o bot levou do começo ao fim (a pessoa pôr a tarefa para andar não conta)", () => {
    expect(caso([pessoa("backlog", "afazer"), bot("afazer", "fazendo"), bot("fazendo", "revisao"), bot("revisao", "feito")])).toBe("sozinha");
    expect(caso([pessoa("backlog", "fazendo"), bot("fazendo", "feito")])).toBe("sozinha");
    expect(caso([bot("afazer", "fazendo"), regra("fazendo", "feito")])).toBe("sozinha");
  });

  it("conferida: a pessoa tirou a tarefa de uma etapa em andamento, respondeu ou decidiu", () => {
    expect(caso([bot("afazer", "fazendo"), bot("fazendo", "revisao"), pessoa("revisao", "feito")])).toBe("conferida");
    expect(caso([bot("afazer", "fazendo"), bot("fazendo", "feito")], { respondeu: true })).toBe("conferida");
    expect(caso([bot("afazer", "fazendo"), bot("fazendo", "feito")], { decidiu: true })).toBe("conferida");
    // A espera pela pessoa (a marca "voce") fica no histórico mesmo quando a resposta já foi limpa.
    expect(caso([bot("afazer", "fazendo"), bot("fazendo", "voce"), bot("voce", "fazendo"), bot("fazendo", "feito")])).toBe("conferida");
  });

  it("corrigida: a pessoa devolveu a uma etapa anterior, ou cancelou", () => {
    expect(caso([bot("afazer", "fazendo"), bot("fazendo", "revisao"), pessoa("revisao", "fazendo"), bot("fazendo", "revisao"), pessoa("revisao", "feito")])).toBe("corrigida");
    expect(caso([bot("afazer", "fazendo"), pessoa("fazendo", "cancelado")])).toBe("corrigida");
    // Adiantar a tarefa (de Fazendo para Revisão) não é devolver.
    expect(caso([bot("afazer", "fazendo"), pessoa("fazendo", "revisao"), bot("revisao", "feito")])).toBe("conferida");
  });

  it("falhou: foi cancelada sem a pessoa (o bot, um freio ou um laço)", () => {
    expect(caso([bot("afazer", "fazendo"), bot("fazendo", "cancelado")])).toBe("falhou");
    expect(caso([bot("afazer", "fazendo"), regra("fazendo", "cancelado")])).toBe("falhou");
  });

  it("não é caso: a tarefa terminou sem nunca ter andado, ou ainda não terminou", () => {
    expect(caso([pessoa("backlog", "feito")])).toBeNull();
    expect(caso([pessoa("afazer", "cancelado")])).toBeNull();
    expect(caso([bot("afazer", "fazendo")])).toBeNull();
    expect(caso([])).toBeNull();
  });

  it("a volta atual começa depois da última reabertura: o que veio antes não conta no caso novo", () => {
    const tudo = [bot("afazer", "fazendo"), pessoa("fazendo", "afazer"), bot("afazer", "fazendo"), bot("fazendo", "feito"), pessoa("feito", "fazendo"), bot("fazendo", "feito")];
    const volta = passosDaVolta(tudo, C);
    expect(volta).toEqual([bot("fazendo", "feito")]);
    // Na segunda volta o bot terminou sem a pessoa: o caso novo é `sozinha` (o anterior é que virou `corrigida`).
    expect(caso(volta)).toBe("sozinha");
    expect(passosDaVolta([bot("afazer", "fazendo"), bot("fazendo", "feito")], C)).toHaveLength(2);
  });

  it("coluna criada pela pessoa vale pelo grupo dela; coluna desconhecida não conta", () => {
    const colunas = [...C.slice(0, 3), { id: "c-juridico", nome: "Jurídico", grupo: "iniciado" as const }, ...C.slice(3)];
    expect(classificarCaso({ passos: [bot("afazer", "fazendo"), bot("fazendo", "c-juridico"), pessoa("c-juridico", "feito")], colunas, respondeu: false, decidiu: false })).toBe("conferida");
    expect(classificarCaso({ passos: [bot("c-sumiu", "feito")], colunas, respondeu: false, decidiu: false })).toBeNull();
  });

  it("terminou agora e reabriu olham só a passagem entre aberta e terminal", () => {
    expect(terminouAgora(bot("fazendo", "feito"), C)).toBe(true);
    expect(terminouAgora(bot("feito", "cancelado"), C)).toBe(false);
    expect(terminouAgora(bot("afazer", "fazendo"), C)).toBe(false);
    expect(reabriu(pessoa("feito", "fazendo"), C)).toBe(true);
    expect(reabriu(pessoa("cancelado", "backlog"), C)).toBe(true);
    expect(reabriu(pessoa("feito", "cancelado"), C)).toBe(false);
  });

  it("o total é a soma dos quatro resultados", () => {
    expect(totalDe({ sozinha: 21, conferida: 15, corrigida: 2, falhou: 1 })).toBe(39);
  });
});
