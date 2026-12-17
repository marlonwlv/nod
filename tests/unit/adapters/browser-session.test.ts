import { describe, expect, it } from "vitest";
import { BrowserSession, chaveDoDono, CONTEXTOS_MAX, donoDaBrowserSession } from "../../../src/adapters/navegador/browser-session.ts";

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

  // XUM-89: outra conversa ou tarefa nunca é recusada; ela vai para a frente e a de antes fica guardada, com aba e refs.
  it("outro contexto vai para a frente sem recusa, e a de antes volta com a mesma aba, target e refs", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-9", trabalhoId: "tarefa-1" });
    expect(s.vincular(conversa, 0, { turnoId: "turno-1" })).toBe("vinculada");
    s.confirmar({ id: "t1", targetId: "chrome-a", url: "https://a.test/" }, "https://a.test/");
    s.registrarLeitura("https://a.test/", { e1: { papel: "button", nome: "Ok" } });
    const geracaoA = s.geracao;

    expect(s.vincular(tarefa, 1, { turnoId: "turno-2" })).toBe("trocou");
    expect(s).toMatchObject({ dono: { recurso: "tarefa" }, abaId: null, targetId: null, refs: null, donoTurnoId: "turno-2" });
    s.confirmar({ id: "t2", targetId: "chrome-b", url: "https://b.test/" }, "https://b.test/");
    s.registrarLeitura("https://b.test/", { e1: { papel: "link", nome: "Outro" } });
    expect(s.geracao).toBeGreaterThan(geracaoA);
    expect(s.contextos()).toBe(2);

    expect(s.vincular(conversa, 2)).toBe("trocou");
    expect(s).toMatchObject({ abaId: "t1", targetId: "chrome-a", url: "https://a.test/", geracao: geracaoA, refs: { e1: { nome: "Ok" } }, donoTurnoId: "turno-1" });
  });

  it("as gerações de contextos diferentes nunca coincidem (a ref de um não vale no outro)", () => {
    const s = new BrowserSession();
    const a = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" });
    const b = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" });
    s.vincular(a, 0);
    s.confirmar({ id: "t1", url: "https://a.test/" }, "https://a.test/");
    const vistas = new Set<number>([s.geracao]);
    for (let i = 0; i < 5; i++) {
      s.vincular(i % 2 ? a : b, i + 1);
      s.confirmarUrl(`https://x.test/${i}`);
      expect(vistas.has(s.geracao)).toBe(false);
      vistas.add(s.geracao);
    }
  });

  it("os extras do portão (a leitura, o seletor) vão e voltam com o contexto", () => {
    const s = new BrowserSession();
    let estado: unknown = "leitura-de-A";
    const extras = { guardar: () => estado, restaurar: (x: unknown) => { estado = x; } };
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" }), 0, { extras });
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" }), 1, { extras });
    expect(estado).toBeNull();
    estado = "leitura-de-B";
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" }), 2, { extras });
    expect(estado).toBe("leitura-de-A");
  });

  it("cada aba é de quem a abriu; a janela do site é de quem abriu a aba de origem", () => {
    const s = new BrowserSession();
    const a = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" });
    const b = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" });
    s.vincular(a, 0);
    s.adotarAbas([{ id: "t1" }, { id: "t2" }]);
    s.vincular(b, 1);
    s.adotarAbas([{ id: "t1" }, { id: "t2" }, { id: "t3" }]);
    expect(s.abasDaFrente([{ id: "t1" }, { id: "t2" }, { id: "t3" }]).map((x) => x.id)).toEqual(["t3"]);
    expect(s.temAbaDeOutro([{ id: "t1" }, { id: "t3" }])).toBe(true);
    // O popup que a aba t1 (de A) abriu é de A, mesmo com B na frente.
    s.adotarAbas([{ id: "t1" }, { id: "t2" }, { id: "t3" }, { id: "t4" }], (id) => (id === "t4" ? "t1" : null));
    expect(s.donoDaAba("t4")).toBe(s.donoDaAba("t1"));
    expect(s.ehDaFrente("t4")).toBe(false);
    // A aba que sumiu sai da posse.
    s.adotarAbas([{ id: "t3" }]);
    expect(s.donoDaAba("t1")).toBeNull();
    expect(s.donoGuardadoDaAba("t3")).toBeNull();
  });

  it("o teto de contextos tira o usado há mais tempo e deixa as abas dele para fechar", () => {
    const s = new BrowserSession();
    for (let i = 0; i < CONTEXTOS_MAX; i++) {
      s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: `c${i}` }), i);
      s.adotarAbas([...Array(i + 1).keys()].map((k) => ({ id: `t${k + 1}` })));
    }
    expect(s.contextos()).toBe(CONTEXTOS_MAX);
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "nova" }), 100);
    expect(s.contextos()).toBe(CONTEXTOS_MAX);
    expect(s.abasOrfas).toEqual(["t1"]);
    expect(s.abasDaFrente([{ id: "t1" }])).toEqual([]);
  });

  it("Encerrar esquece todos os contextos; o Chrome que fechou esquece as abas, não os contextos", () => {
    const s = new BrowserSession();
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" }), 0);
    s.adotarAbas([{ id: "t1" }]);
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" }), 1);
    s.desligar();
    expect(s.contextos()).toBe(2);
    expect(s.donoDaAba("t1")).toBeNull();
    s.liberarDono();
    expect(s.contextos()).toBe(0);
    expect(s.dono).toBeNull();
  });

  // Regression: ISSUE-001 — o Chrome religado depois da pausa era todo do primeiro contexto que chegava. Found by /qa on
  // 2026-12-15 (Chromium real: a conversa leu a página da tarefa e a tarefa caiu numa aba em branco).
  it("QA: a aba reaberta depois da pausa volta ao contexto que estava naquela página (duas na mesma página, uma para cada)", () => {
    const s = new BrowserSession();
    const a = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c1" });
    const b = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" });
    const c = donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c3" });
    s.vincular(a, 0);
    s.adotarAbas([{ id: "t1", url: "https://um.exemplo/" }]);
    s.vincular(b, 1);
    s.adotarAbas([{ id: "t1", url: "https://um.exemplo/" }, { id: "t2", url: "https://dois.exemplo/" }]);
    s.vincular(c, 2);
    s.adotarAbas([{ id: "t1", url: "https://um.exemplo/" }, { id: "t2", url: "https://dois.exemplo/" }, { id: "t3", url: "https://um.exemplo/" }]);
    s.desligar();
    // O portão desliga de novo depois de reabrir as guardadas (`ligarAgora`): a lista não se perde.
    s.desligar();
    s.adotarAbas([{ id: "t9", url: "https://dois.exemplo/" }, { id: "t7", url: "https://um.exemplo/" }, { id: "t8", url: "https://um.exemplo/" }, { id: "t6", url: "about:blank" }]);
    expect(s.donoDaAba("t9")).toBe(chaveDoDono(b));
    expect([s.donoDaAba("t7"), s.donoDaAba("t8")].sort()).toEqual([chaveDoDono(a), chaveDoDono(c)].sort());
    // A aba que não era de ninguém fica com o da frente, como antes.
    expect(s.donoDaAba("t6")).toBe(chaveDoDono(c));
    // Com um contexto só, o religado é todo dele.
    const so = new BrowserSession();
    so.vincular(a, 0);
    so.adotarAbas([{ id: "t1", url: "https://um.exemplo/" }]);
    so.desligar();
    so.adotarAbas([{ id: "t2", url: "https://um.exemplo/" }, { id: "t3", url: "https://dois.exemplo/" }]);
    expect([so.donoDaAba("t2"), so.donoDaAba("t3")]).toEqual([chaveDoDono(a), chaveDoDono(a)]);
  });

  // QA do PR #518 (2026-12-08): cada parte da identidade conta; nenhum teste separava tarefa de conversa ou workspace.
  it("tarefa e conversa com o mesmo id, ou outro workspace, são contextos diferentes", () => {
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "x" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "y", trabalhoId: "x" });
    const outroWorkspace = donoDaBrowserSession({ tenantId: "workspace-2", agenteId: "browser-1", conversaId: "x" });
    const s = new BrowserSession();
    s.vincular(conversa, 0);

    expect(s.vincular(tarefa, 1)).toBe("trocou");
    expect(s.vincular(outroWorkspace, 1)).toBe("trocou");
    expect(s.contextos()).toBe(3);
    expect(chaveDoDono(conversa)).not.toBe(chaveDoDono(tarefa));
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

  it("transfere da conversa à tarefa sem geração nova, na frente ou guardada, e a posse das abas vai junto", () => {
    const s = new BrowserSession();
    const conversa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1" });
    const outra = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-2" });
    const tarefa = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-1", trabalhoId: "tarefa-1" });
    s.vincular(conversa, 0, { turnoId: "turno-1" });
    s.adotarAbas([{ id: "t1" }]);
    const antes = s.geracao;

    expect(s.transferir(outra, tarefa, 1)).toBe(false);
    expect(s.transferir(conversa, tarefa, 1, "turno-1")).toBe(true);
    expect(s).toMatchObject({ geracao: antes, dono: { recurso: "tarefa", recursoId: "tarefa-1" } });
    expect(s.donoDaAba("t1")).toBe(chaveDoDono(tarefa));

    // Guardada: a conversa 2 foi para trás e virou a tarefa 2.
    const tarefa2 = donoDaBrowserSession({ tenantId: "workspace-1", agenteId: "browser-1", conversaId: "conversa-2", trabalhoId: "tarefa-2" });
    s.vincular(outra, 2);
    s.adotarAbas([{ id: "t1" }, { id: "t2" }]);
    s.vincular(tarefa, 3);
    expect(s.transferir(outra, tarefa2, 4, "turno-9")).toBe(true);
    expect(s.donosGuardados()).toEqual([{ dono: tarefa2, turnoId: "turno-9" }]);
    expect(s.donoGuardadoDaAba("t2")).toEqual(tarefa2);
    // Uma tarefa que já tem contexto não recebe outro.
    expect(s.transferir(tarefa2, tarefa, 5)).toBe(false);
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
    s.vincular(donoDaBrowserSession({ tenantId: "w", agenteId: "b", conversaId: "c2" }), 10);
    expect(causas).toEqual(["confirmada", "navegou", "navegou", "observada", "invalidada", "tamanho", "desligada", "assumida"]);
    const antes = s.geracao;
    s.aoNovaGeracao = () => { throw new Error("quebrou"); };
    expect(() => s.invalidar()).not.toThrow();
    expect(s.geracao).toBe(antes + 1);
  });
});
