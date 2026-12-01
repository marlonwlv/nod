// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { FOCO_DO_CARTAO, htmlBlocoConta, type Etapa } from "../../../web/telas/conta-no-chat.ts";

/**
 * NOD-505 (revisão independente do PR #422): depois de um clique que troca o cartão, o foco vai para um alvo que existe
 * no cartão novo (o botão clicado some no redesenho; sem alvo, o foco cai no body e o leitor de tela perde o lugar), e
 * nunca para o verbo destrutivo de uma confirmação (Enter ali derrubaria a sessão).
 */
const vista = { ocupado: false, google: true, agora: 0, resolvidas: [] as string[], email: "m@x.y" };
const focoEm = (etapa: Etapa): HTMLElement | null => {
  document.body.innerHTML = htmlBlocoConta({ ...vista, etapa });
  return document.querySelector<HTMLElement>(FOCO_DO_CARTAO);
};

describe("foco depois de trocar o cartão de conta", () => {
  it("formulário: o primeiro campo", () => {
    expect(focoEm({ tipo: "entrar", erro: null })?.getAttribute("name")).toBe("email");
  });

  it("logado (nada em destaque): Trocar de conta, não o body", () => {
    expect(focoEm({ tipo: "logado" })?.dataset.act).toBe("conta-trocar");
  });

  it("confirmação de sair: Cancelar, nunca o Sair destrutivo", () => {
    const alvo = focoEm({ tipo: "logado", sair: true });
    expect(alvo?.dataset.act).toBe("conta-sair-voltar");
    expect(alvo?.className).not.toContain("cp-perigo");
  });

  it("confirmação de sair das outras sessões: Cancelar, nunca o verbo destrutivo", () => {
    const sessao = { origem: "web" as const, criadaEm: 0, ultimoUsoEm: 0, revogadaEm: null };
    const dados = { atual: "s1", sessoes: [{ ...sessao, id: "s1", aparelho: "Este" }, { ...sessao, id: "s2", aparelho: "Outro" }] };
    expect(focoEm({ tipo: "sessoes", dados, confirmar: true, erro: false })?.dataset.act).toBe("conta-sessoes-voltar");
  });

  it("cartão com verbo: o verbo", () => {
    expect(focoEm({ tipo: "inicio" })?.dataset.act).toBe("conta-google");
  });
});
