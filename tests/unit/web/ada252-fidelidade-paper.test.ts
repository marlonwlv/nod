import { describe, expect, it } from "vitest";
import { BARRA_INTERMEDIARIA, barraNaJanela, gradeDoWorkspace, legendaNaGrade, modoDaJanela } from "../../../web/lib/barra-do-workspace.ts";
import { CORES_DE_PESSOA, corDaPessoa, htmlAvatarDaPessoa, inicialDaPessoa, nomeDaPessoa, nomeDoWorkspace } from "../../../web/lib/workspaces.ts";
import { htmlSeletor } from "../../../web/telas/seletor-workspace.ts";

/** ADA-252, auditoria visual de 02/12: os pedaços puros das correções B01, B03, M04, A01, A02 e M03. */

describe("A01: nome, inicial e cor de pessoa", () => {
  it("o nome provisório \"Você\" nunca vira título nem inicial: vale o e-mail", () => {
    expect(nomeDaPessoa("Você", "marlon@leapy.test")).toBe("Marlon");
    expect(nomeDaPessoa("  voce ", "rafa.lima@x.com")).toBe("Rafa.lima");
    expect(nomeDaPessoa("Bia Souza", "bia@x.com")).toBe("Bia Souza");
    expect(nomeDaPessoa(null, null)).toBe("Sem nome");
    expect(inicialDaPessoa("Você", "marlon@leapy.test")).toBe("M");
    expect(inicialDaPessoa("rafa", null)).toBe("R");
  });
  it("a cor é determinística por pessoa e sai da paleta do DS", () => {
    expect(corDaPessoa("marlon@leapy.test")).toBe(corDaPessoa("marlon@leapy.test"));
    expect(CORES_DE_PESSOA).toContain(corDaPessoa("qualquer@coisa"));
    const cores = new Set(["a@x", "b@x", "c@x", "d@x", "e@x", "f@x"].map(corDaPessoa));
    expect(cores.size).toBeGreaterThan(1);
  });
  it("o avatar leva a classe da cor e a inicial escapada", () => {
    expect(htmlAvatarDaPessoa({ nome: "Você", email: "marlon@leapy.test", chave: "marlon@leapy.test" })).toMatch(/^<span class="wsp-av wsp-av-c\d" aria-hidden="true">M<\/span>$/);
    expect(htmlAvatarDaPessoa({ nome: "<b>", email: null, chave: "k" })).not.toContain("<b>");
  });
});

describe("B01/A05: a barra do workspace é uma grade só", () => {
  const a = (id: string, o: { papel?: string; fixado?: boolean } = {}) => ({ id, papel: o.papel ?? "comum", fixado: o.fixado ?? false });
  it("o Nod primeiro, depois os fixados, depois os outros, sem times", () => {
    const nod = a("nod", { papel: "nod" });
    expect(gradeDoWorkspace({ nod, comuns: [a("dante"), a("ada", { fixado: true }), a("clarice")] }).map((x) => x.id)).toEqual(["nod", "ada", "dante", "clarice"]);
    expect(gradeDoWorkspace({ nod: null, comuns: [a("x")] }).map((x) => x.id)).toEqual(["x"]);
  });
  it("a legenda é \"Nome · título\"; o Nod é só \"Nod\" (Paper 00/02)", () => {
    expect(legendaNaGrade({ nome: "Ada", titulo: "PM" })).toBe("Ada · PM");
    expect(legendaNaGrade({ nome: "Nod", titulo: "Ajudante", papel: "nod" })).toBe("Nod");
    expect(legendaNaGrade({ nome: "Dante", titulo: "" })).toBe("Dante");
  });
});

describe("B03/M04: a janela do computador", () => {
  it("estreita abaixo de 600, intermediária até 1279, larga depois", () => {
    expect(modoDaJanela(390)).toBe("estreita");
    expect(modoDaJanela(599)).toBe("estreita");
    expect(modoDaJanela(600)).toBe("intermediaria");
    expect(modoDaJanela(1024)).toBe("intermediaria");
    expect(modoDaJanela(1280)).toBe("larga");
  });
  it("na intermediária a barra expandida encolhe para 280; a guardada não muda; a compacta fica", () => {
    const b = { larguraExpandida: 340, compacta: false };
    expect(barraNaJanela(b, 1024)).toEqual({ larguraExpandida: BARRA_INTERMEDIARIA, compacta: false });
    expect(b.larguraExpandida).toBe(340);
    expect(barraNaJanela(b, 1440)).toBe(b);
    expect(barraNaJanela({ larguraExpandida: 260, compacta: false }, 1024).larguraExpandida).toBe(260);
    expect(barraNaJanela({ larguraExpandida: 340, compacta: true }, 1024).compacta).toBe(true);
  });
});

describe("A02/M03: o seletor diz \"Pessoal\" e separa as contas", () => {
  it("o tenant pessoal com o nome antigo aparece como Pessoal", () => {
    expect(nomeDoWorkspace({ nome: "Espaço de Você", pessoal: true })).toBe("Pessoal");
    expect(nomeDoWorkspace({ nome: "Leapy", pessoal: false })).toBe("Leapy");
    const w = (tenantId: string, nome: string, pessoal: boolean, atual: boolean) => ({ tenantId, nome, pessoal, papel: "dono" as const, atual, pedidos: 0 });
    const h = htmlSeletor({
      podeAdicionarConta: true,
      contas: [
        { email: "marlon@leapy.test", atual: true, expirada: false, convites: [], workspaces: [w("t1", "Espaço de Você", true, false), w("t2", "Leapy", false, true)] },
        { email: "rafa@leapy.test", atual: false, expirada: false, convites: [], workspaces: [w("t3", "Pessoal", true, false)] },
      ],
    }, { agora: 0, ocupado: null, trocando: null });
    expect(h).not.toContain("Espaço de Você");
    expect(h).toContain('data-nome="Pessoal"');
    expect(h.match(/class="ws-conta"/g)).toHaveLength(2);
    expect(h.match(/<hr class="ws-sep">/g)!.length).toBeGreaterThanOrEqual(3);
  });
});

describe("A01 no servidor: o nome de quem convida nos textos do Nod", () => {
  it("o \"Você\" provisório vira o nome do e-mail; sem nada, Alguém", async () => {
    const { nomeParaOsOutros, textoDoConviteNoChat } = await import("../../../src/domain/workspace-time.ts");
    expect(nomeParaOsOutros("Você", "marlon@leapy.test")).toBe("Marlon");
    expect(nomeParaOsOutros("Marlon Wanderllich", "x@y")).toBe("Marlon Wanderllich");
    expect(nomeParaOsOutros(null, null)).toBe("Alguém");
    expect(textoDoConviteNoChat({ quem: nomeParaOsOutros("Você", "marlon@leapy.test"), workspace: "Leapy", papel: "membro", expiraEm: 0 })).toMatch(/^Marlon convidou você para o Leapy\./);
  });
});
