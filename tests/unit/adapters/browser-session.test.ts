import { describe, expect, it } from "vitest";
import { BrowserSession, donoDaBrowserSession } from "../../../src/adapters/navegador/browser-session.ts";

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

  it("mantém a propriedade na tarefa entre turnos e execuções do provedor", () => {
    const s = new BrowserSession();
    const dono = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1", trabalhoId: "tarefa-1" });

    expect(s.vincular(dono, 0)).toBe("vinculada");
    expect(s.vincular({ ...dono }, 1)).toBe("mesma");
    expect(s.dono).toEqual({ workspaceId: "workspace-1", recurso: "tarefa", recursoId: "tarefa-1", browserSessionId: "browser-1" });
  });

  it("recusa outro contexto até o encerramento explícito, sem usar turno como owner", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const outra = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-2" });

    expect(s.vincular(conversa, 0)).toBe("vinculada");
    s.desligar();
    expect(s.vincular(outra, 1)).toBe("outro_dono");
    s.liberarDono();
    expect(s.vincular(outra, 2)).toBe("vinculada");
  });

  it("assume só com o lease vencido e abre uma geração nova", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1", trabalhoId: "tarefa-1" });
    s.vincular(conversa, 0, 100);
    s.registrarLeitura("https://a.test/", { e1: { role: "button", name: "Ok" } as never });
    const antes = s.geracao;

    expect(s.vincular(tarefa, 99, 100)).toBe("outro_dono");
    expect(s.vincular(tarefa, 100, 100)).toBe("assumida");
    expect(s).toMatchObject({ geracao: antes + 1, refs: null, dono: { recurso: "tarefa", recursoId: "tarefa-1" } });
  });
});
