import { describe, expect, it } from "vitest";
import { emailDeConvite, enderecoSugerido, gere, iniciaisDe, lerDiasDoLink, lerEndereco, lerLimiteDoLink, lerListaDeEmails, nomeDoWorkspace, problemaDoEndereco, textoDaExclusao, textoDaPosse, textoDeBoasVindas, textoDeQuemSaiu, textoDoConviteNoChat, textoDoPapelNovo } from "../../../src/domain/workspace-time.ts";

/** ADA-252 (ADR-201): as regras puras do workspace do time. */
describe("workspace do time: regras puras", () => {
  it("só dono e admin gerem (D4)", () => {
    expect([gere("dono"), gere("admin"), gere("membro"), gere(null)]).toEqual([true, true, false, false]);
  });

  it("nome: aparado, 1 a 60", () => {
    expect(nomeDoWorkspace("  Leapy   Edtech ")).toBe("Leapy Edtech");
    expect(nomeDoWorkspace("")).toBeNull();
    expect(nomeDoWorkspace("x".repeat(61))).toBeNull();
    expect(nomeDoWorkspace(3)).toBeNull();
  });

  it("endereço: sugerido pelo nome, sem acento; formato e reservados como o banco", () => {
    expect(enderecoSugerido("Leapy Edtech Ação!")).toBe("leapy-edtech-acao");
    expect(enderecoSugerido("Já")).toBe("ja0");
    expect(problemaDoEndereco("leapy")).toBeNull();
    expect(problemaDoEndereco("le")).toBe("formato");
    expect(problemaDoEndereco("-leapy")).toBe("formato");
    expect(problemaDoEndereco("Leapy")).toBe("formato");
    expect(problemaDoEndereco("admin")).toBe("reservado");
    expect(lerEndereco("nodbot.ai/w/Leapy ")).toBe("leapy");
    expect(lerEndereco("")).toBeNull();
  });

  it("lista de e-mails: separa, aceita 'Nome <email>', tira repetidos e devolve os que não são e-mail", () => {
    expect(lerListaDeEmails("Rafa <RAFA@leapy.com.br>, caio@leapy.com.br; caio@leapy.com.br\nisso-nao")).toEqual({ validos: ["rafa@leapy.com.br", "caio@leapy.com.br"], invalidos: ["isso-nao"] });
    expect(lerListaDeEmails(["a@b.com", 3, "c@d.com"])).toEqual({ validos: ["a@b.com", "c@d.com"], invalidos: [] });
    expect(lerListaDeEmails(undefined)).toEqual({ validos: [], invalidos: [] });
  });

  it("link: 1, 7 ou 30 dias; limite de 1 a 500", () => {
    expect([lerDiasDoLink(7), lerDiasDoLink(2)]).toEqual([7, null]);
    expect([lerLimiteDoLink(10), lerLimiteDoLink(0), lerLimiteDoLink(501), lerLimiteDoLink(1.5)]).toEqual([10, null, null, null]);
  });

  it("textos do convite (Paper 251 J1-1) e o e-mail escapam o nome", () => {
    const fim = Date.UTC(2026, 11, 8, 15);
    expect(textoDoConviteNoChat({ quem: "Marlon", workspace: "Leapy", papel: "membro", expiraEm: fim })).toBe("Marlon convidou você para o Leapy.\nVocê entra como membro · vale até 8 de dezembro");
    const e = emailDeConvite({ para: "a@b.com", quem: "<script>", workspace: "Leapy", link: "https://x/c/abc", expiraEm: fim });
    expect(e.html).not.toContain("<script>");
    expect(e.texto).toContain("https://x/c/abc");
    expect(iniciaisDe("Rafa Lima")).toBe("RL");
  });

  it("a primeira linha do Nod no workspace novo (Paper 249 J1-6, 251 J1-2)", () => {
    expect(textoDeBoasVindas({ workspace: "Leapy", criou: true })).toBe("Pronto, o Leapy é seu. Ele nasce vazio, só comigo.");
    expect(textoDeBoasVindas({ workspace: "Leapy", criou: false, papel: "membro", quem: "Marlon" })).toBe("Você entrou no Leapy como membro · convite de Marlon");
    // Pelo domínio da empresa não há quem convidou.
    expect(textoDeBoasVindas({ workspace: "Leapy", criou: false, papel: "membro", quem: null })).toBe("Você entrou no Leapy como membro");
  });

  it("as linhas do Nod sobre o que mudou: uma frase com · e sem ponto no fim (Paper 254 J2-3, J4-5, J3-7)", () => {
    expect(textoDoPapelNovo({ workspace: "Leapy", papel: "admin", quem: "Marlon" })).toBe("Marlon fez você admin do Leapy · agora você convida, muda papéis e remove pessoas");
    expect(textoDaPosse({ workspace: "Leapy", quem: "Marlon" })).toBe("Marlon passou o Leapy para você · agora o Leapy é seu");
    expect(textoDeQuemSaiu({ workspace: "Leapy", removida: false, bots: 3 })).toBe("Você saiu do Leapy · os seus 3 bots vieram com você");
    expect(textoDeQuemSaiu({ workspace: "Leapy", removida: true, bots: 0 })).toBe("Você não faz mais parte do Leapy");
    expect(textoDaExclusao({ workspace: "Leapy", quem: "Marlon" })).toBe("Marlon excluiu o Leapy · ninguém mais entra nele");
  });
});
