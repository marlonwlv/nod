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

  // QA do PR #518 (2026-12-08): cada parte da identidade conta; nenhum teste separava tarefa de conversa ou workspace.
  it("tarefa e conversa com o mesmo id, ou outro workspace, são donos diferentes", () => {
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "x" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "y", trabalhoId: "x" });
    const outroWorkspace = donoDaBrowserSession({ tenantId: "workspace-2", agenteId: "browser-1", conversaId: "x" });
    const s = new BrowserSession();
    s.vincular(conversa, 0);

    expect(s.vincular(tarefa, 1)).toBe("outro_dono");
    expect(s.vincular(outroWorkspace, 1)).toBe("outro_dono");
    expect(s.dono).toEqual(conversa);
  });

  it("assume só com o lease vencido e abre uma geração nova", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1", trabalhoId: "tarefa-1" });
    s.vincular(conversa, 0, { leaseMs: 100 });
    s.registrarLeitura("https://a.test/", { e1: { role: "button", name: "Ok" } as never });
    const antes = s.geracao;

    expect(s.vincular(tarefa, 99, { leaseMs: 100 })).toBe("outro_dono");
    expect(s.vincular(tarefa, 100, { leaseMs: 100 })).toBe("assumida");
    expect(s).toMatchObject({ geracao: antes + 1, refs: null, dono: { recurso: "tarefa", recursoId: "tarefa-1" } });
  });

  it("o mesmo dono num turno novo conserva a geração e as refs da leitura", () => {
    const s = new BrowserSession();
    const dono = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1", trabalhoId: "tarefa-1" });
    s.vincular(dono, 0, { turnoId: "turno-1" });
    s.registrarLeitura("https://a.test/", { e1: { role: "button", name: "Ok" } as never });
    const antes = s.geracao;

    expect(s.vincular({ ...dono }, 1, { turnoId: "turno-2" })).toBe("mesma");
    expect(s).toMatchObject({ geracao: antes, refs: { e1: expect.anything() }, donoTurnoId: "turno-2" });
  });

  it("esperando a pessoa, o dono não perde a sessão nem com o lease vencido", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const outra = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-2" });
    s.vincular(conversa, 0, { leaseMs: 100 });

    expect(s.vincular(outra, 1_000, { leaseMs: 100, ocupada: true })).toBe("outro_dono");
    expect(s.dono).toMatchObject({ recursoId: "conversa-1" });
    // O dono continua, ocupado ou não; e a sessão livre (Encerrar) vincula mesmo com a pessoa no meio.
    expect(s.vincular(conversa, 1_001, { ocupada: true })).toBe("mesma");
    s.liberarDono();
    expect(s.vincular(outra, 1_002, { ocupada: true })).toBe("vinculada");
  });

  it("transfere da conversa à tarefa sem geração nova, só se o dono ainda for quem foi conferido", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const outra = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-2" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1", trabalhoId: "tarefa-1" });
    s.vincular(conversa, 0, { turnoId: "turno-1" });
    const antes = s.geracao;

    expect(s.transferir(outra, tarefa, 1)).toBe(false);
    expect(s.transferir(conversa, tarefa, 1, "turno-1")).toBe(true);
    expect(s).toMatchObject({ geracao: antes, dono: { recurso: "tarefa", recursoId: "tarefa-1" } });
  });

  it("a retomada depois da pessoa renova o lease uma vez por chave", () => {
    const s = new BrowserSession();
    const a = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" });
    const b = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" });
    s.vincular(a, 0, { leaseMs: 100 });
    s.renovarParaRetomar(500, "decisao-1");
    expect(s.vincular(b, 550, { leaseMs: 100 })).toBe("outro_dono");
    s.renovarParaRetomar(590, "decisao-1");
    expect(s.vincular(b, 600, { leaseMs: 100 })).toBe("assumida");
  });
});

describe("causa de cada geração (XUM-70)", () => {
  it("avisa a telemetria com a causa; o aviso que lança não impede a troca", () => {
    const s = new BrowserSession();
    const causas: string[] = [];
    s.aoNovaGeracao = (c) => { causas.push(c); };
    s.confirmar({ id: "t1", targetId: "chrome-a", url: "https://a.test/" }, "https://a.test/");
    s.confirmarUrl("https://a.test/2");
    s.registrarLeitura("https://a.test/3", {});
    s.observar({ id: "t2", url: "https://b.test/" });
    s.invalidar();
    s.invalidar(true);
    s.desligar();
    const dono = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" });
    s.vincular(dono, 0);
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" }), 10, { leaseMs: 5 });
    expect(causas).toEqual(["confirmada", "navegou", "navegou", "observada", "invalidada", "tamanho", "desligada", "assumida"]);
    const antes = s.geracao;
    s.aoNovaGeracao = () => { throw new Error("quebrou"); };
    expect(() => s.invalidar()).not.toThrow();
    expect(s.geracao).toBe(antes + 1);
  });
});
