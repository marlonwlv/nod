import { describe, expect, it } from "vitest";
import { avisoDaFila, cotaNavegadorExcedida, respostaNaFila, type UsoNavegador } from "../../../src/domain/navegador-quotas.ts";

const limites = { porPessoa: 2, porTarefa: 1, porHost: 4 };
const uso = (agenteId: string, pessoaId: string, tarefaId: string | null, host = "nod"): UsoNavegador => ({ agenteId, pessoaId, tarefaId, host, daPessoa: host.startsWith("mac:") });

describe("quotas do navegador", () => {
  it("uma pessoa não ocupa o host inteiro", () => {
    const vivos = [uso("a", "p1", "t1"), uso("b", "p1", "t2"), uso("c", "p2", "t3")];
    expect(cotaNavegadorExcedida(vivos, uso("d", "p1", "t4"), limites)).toBe("pessoa");
    expect(cotaNavegadorExcedida(vivos, uso("d", "p2", "t4"), limites)).toBeNull();
  });

  it("uma tarefa tem uma sessão ativa, mesmo usando bots diferentes", () => {
    expect(cotaNavegadorExcedida([uso("a", "p1", "t1")], uso("b", "p1", "t1"), limites)).toBe("tarefa");
    expect(cotaNavegadorExcedida([uso("a", "p1", null)], uso("b", "p1", null), limites)).toBeNull();
  });

  it("cada host tem seu próprio orçamento e a mesma sessão é idempotente", () => {
    const vivos = [uso("a", "p1", "t1", "h1"), uso("b", "p2", "t2", "h1")];
    expect(cotaNavegadorExcedida(vivos, uso("c", "p3", "t3", "h1"), { ...limites, porHost: 2 })).toBe("host");
    expect(cotaNavegadorExcedida(vivos, uso("c", "p3", "t3", "h2"), { ...limites, porHost: 2 })).toBeNull();
    expect(cotaNavegadorExcedida(vivos, uso("a", "p1", "t9", "h1"), { ...limites, porHost: 2 })).toBeNull();
  });

  it("o Mac da pessoa fica fora das cotas de pessoa e host, mas não da tarefa", () => {
    const vivos = [uso("a", "p1", "t1", "mac:p1"), uso("b", "p1", "t2", "mac:p1"), uso("c", "p1", "t3")];
    expect(cotaNavegadorExcedida(vivos, uso("d", "p1", "t4"), limites)).toBeNull();
    expect(cotaNavegadorExcedida(vivos, uso("d", "p1", "t4", "mac:p1"), { ...limites, porPessoa: 1, porHost: 1 })).toBeNull();
    expect(cotaNavegadorExcedida(vivos, uso("d", "p1", "t1"), limites)).toBe("tarefa");
  });

  it("a ordem é tarefa, pessoa e host, e a resposta da fila diz qual encheu", () => {
    const vivos = [uso("a", "p1", "t1"), uso("b", "p1", "t2")];
    expect(cotaNavegadorExcedida(vivos, uso("c", "p1", "t1"), { porPessoa: 2, porTarefa: 1, porHost: 2 })).toBe("tarefa");
    expect(cotaNavegadorExcedida(vivos, uso("c", "p1", "t3"), { porPessoa: 2, porTarefa: 1, porHost: 2 })).toBe("pessoa");
    expect(cotaNavegadorExcedida(vivos, uso("c", "p2", "t3"), { porPessoa: 2, porTarefa: 1, porHost: 2 })).toBe("host");
    for (const cota of ["pessoa", "tarefa", "host"] as const) {
      expect(respostaNaFila(cota)).toMatchObject({ estado: "na_fila", cota, instrucao: expect.stringContaining("Nada foi executado") });
    }
  });

  it("o aviso da pessoa diz o limite que encheu", () => {
    expect(avisoDaFila("pessoa", limites)).toMatch(/2 navegadores abertos/u);
    expect(avisoDaFila("host", limites)).toMatch(/4 navegadores do nod/u);
    expect(avisoDaFila("tarefa", limites)).toMatch(/desta tarefa/u);
  });

  it("XUM-61 (QA): com o limite em 1 (NOD_NAVEGADORES_MAX*=1), o aviso fala no singular", () => {
    const um = { porPessoa: 1, porTarefa: 1, porHost: 1 };
    expect(avisoDaFila("pessoa", um)).toBe("Você já tem um navegador aberto no nod. Este espera ele terminar ou pausar.");
    expect(avisoDaFila("host", um)).toBe("O navegador do nod está em uso agora. Este espera a vaga.");
    expect(avisoDaFila("pessoa", um) + avisoDaFila("host", um)).not.toMatch(/\b1 navegadores/u);
  });
});
