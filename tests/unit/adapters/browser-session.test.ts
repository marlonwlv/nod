import { describe, expect, it } from "vitest";
import { BrowserSession } from "../../../src/adapters/navegador/browser-session.ts";

describe("BrowserSession", () => {
  it("mantém aba, target e refs presos à mesma geração", () => {
    const s = new BrowserSession();
    expect(s.confirmar({ id: "t1", targetId: "chrome-a", url: "https://a.test/" }, "https://a.test/")).toBe(true);
    const geracao = s.geracao;
    s.registrarLeitura("https://a.test/", { e1: { papel: "button", nome: "Continuar" } });
    expect(s).toMatchObject({ abaId: "t1", targetId: "chrome-a", url: "https://a.test/", geracao, refs: { e1: { nome: "Continuar" } } });

    expect(s.confirmar({ id: "t2", targetId: "chrome-b", url: "https://b.test/" }, "https://b.test/")).toBe(true);
    expect(s).toMatchObject({ abaId: "t2", targetId: "chrome-b", url: "https://b.test/", geracao: geracao + 1, refs: null });
  });

  it("observação do stream não finge que o target já foi confirmado", () => {
    const s = new BrowserSession();
    s.confirmar({ id: "t1", targetId: "chrome-a", url: "https://a.test/" }, "https://a.test/");
    s.registrarLeitura("https://a.test/", { e1: { papel: "link", nome: "A" } });

    s.observar({ id: "t2", url: "https://b.test/" });
    expect(s).toMatchObject({ abaId: "t2", targetId: null, url: "https://b.test/", refs: null });
    s.confirmar({ id: "t2", targetId: "chrome-b", url: "https://b.test/" }, "https://b.test/");
    expect(s.targetId).toBe("chrome-b");
  });

  it("navegação e resize invalidam refs com gerações monotônicas", () => {
    const s = new BrowserSession();
    s.confirmar({ id: "t1", url: "https://a.test/" }, "https://a.test/");
    s.registrarLeitura("https://a.test/", { e1: { papel: "button", nome: "A" } });
    const antes = s.geracao;
    expect(s.confirmarUrl("https://a.test/outra")).toBe(true);
    expect(s).toMatchObject({ geracao: antes + 1, refs: null, refsPorTamanho: false });
    s.registrarLeitura("https://a.test/outra", { e2: { papel: "button", nome: "B" } });
    s.invalidar(true);
    expect(s).toMatchObject({ geracao: antes + 2, refs: null, refsPorTamanho: true });
  });
});
