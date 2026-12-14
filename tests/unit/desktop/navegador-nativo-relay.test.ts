import { describe, expect, it } from "vitest";
import { agenteSemElectron, criarRelayCdp, destinoPermitido, pontoNaEscala, proxyDosArgs, type AbaDoRelay, type CasaDoRelay } from "../../../desktop/navegador-nativo-relay.ts";

/**
 * ADR-209: o relay que faz as abas do app parecerem um navegador para o agent-browser (`--cdp`). A casa aqui é falsa; o
 * teste de fumaça (scripts/desktop/smoke-navegador-nativo.ts) roda o mesmo relay com o Electron e o agent-browser reais.
 */
type Chamada = { aba: string; metodo: string; params: Record<string, unknown>; filha?: string };

function montar(o: { escala?: number } = {}) {
  const chamadas: Chamada[] = [];
  const saidas: Record<string, unknown>[] = [];
  const abas: AbaDoRelay[] = [];
  const ativadas: string[] = [];
  const metricas: (Record<string, unknown> | null)[] = [];
  const downloads: { pasta: string | null; nomear: boolean }[] = [];
  const nova = (id: string, abridor: string | null = null): AbaDoRelay => {
    const a: AbaDoRelay = { id, abridor, titulo: () => `t-${id}`, url: () => `https://site.test/${id}`, enviar: async (metodo, params, filha) => { chamadas.push({ aba: id, metodo, params, ...(filha ? { filha } : {}) }); return { feito: metodo }; } };
    abas.push(a);
    return a;
  };
  const casa: CasaDoRelay = {
    abas: () => abas,
    criar: async (url) => nova(`nova-${abas.length}-${url.length}`),
    fechar: (id) => { const i = abas.findIndex((a) => a.id === id); if (i >= 0) abas.splice(i, 1); },
    ativar: (id) => { ativadas.push(id); },
    metricas: (_id, params) => { metricas.push(params); return params ? { ...params, scale: 0.5, dontSetVisibleSize: true } : null; },
    escala: () => o.escala ?? 1,
    downloads: (pasta, nomear) => { downloads.push({ pasta, nomear }); },
    produto: "Chrome/142.0.0.0", agente: "Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36",
  };
  const relay = criarRelayCdp(casa, (t) => { saidas.push(JSON.parse(t) as Record<string, unknown>); });
  const pedir = async (id: number, method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> => {
    relay.receber(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    await new Promise((ok) => setTimeout(ok, 0));
    return saidas.find((s) => s.id === id) ?? {};
  };
  const anexar = async (id: number, targetId: string): Promise<string> => (((await pedir(id, "Target.attachToTarget", { targetId, flatten: true })).result as { sessionId: string }).sessionId);
  return { relay, casa, nova, pedir, anexar, chamadas, saidas, ativadas, metricas, downloads, abas };
}

describe("o relay CDP do navegador nativo (ADR-209)", () => {
  it("responde como um navegador: versão, abas e o contexto único", async () => {
    const t = montar();
    t.nova("a1");
    const versao = (await t.pedir(1, "Browser.getVersion")).result as Record<string, unknown>;
    expect(versao.product).toBe("Chrome/142.0.0.0");
    expect(String(versao.userAgent)).not.toMatch(/Electron/);
    const alvos = ((await t.pedir(2, "Target.getTargets")).result as { targetInfos: Record<string, unknown>[] }).targetInfos;
    expect(alvos).toHaveLength(1);
    expect(alvos[0]).toMatchObject({ targetId: "a1", type: "page", url: "https://site.test/a1", title: "t-a1" });
  });

  it("anexa a aba numa sessão e leva os comandos da sessão até o depurador dela", async () => {
    const t = montar();
    t.nova("a1");
    const sessao = await t.anexar(1, "a1");
    expect(sessao).toBeTruthy();
    const r = await t.pedir(2, "Runtime.evaluate", { expression: "1" }, sessao);
    expect(r).toMatchObject({ id: 2, sessionId: sessao, result: { feito: "Runtime.evaluate" } });
    expect(t.chamadas).toEqual([{ aba: "a1", metodo: "Runtime.evaluate", params: { expression: "1" } }]);
  });

  it("sessão desconhecida e método que sai da página falham sem chegar a aba nenhuma", async () => {
    const t = montar();
    t.nova("a1");
    const sessao = await t.anexar(1, "a1");
    expect((await t.pedir(2, "Runtime.evaluate", {}, "outra")).error).toMatchObject({ message: "Session with given id not found." });
    for (const [i, metodo] of ["Target.exposeDevToolsProtocol", "Browser.crash", "SystemInfo.getInfo", "Tethering.bind", "Target.createBrowserContext", "Page.crash"].entries()) {
      expect((await t.pedir(10 + i, metodo, {}, sessao)).error, metodo).toMatchObject({ code: -32601 });
    }
    expect(t.chamadas).toEqual([]);
  });

  it("o que o bot mexe vira a aba da janela; ler não troca a aba", async () => {
    const t = montar();
    t.nova("a1");
    t.nova("a2");
    const s1 = await t.anexar(1, "a1");
    const s2 = await t.anexar(2, "a2");
    await t.pedir(3, "Accessibility.getFullAXTree", {}, s2);
    expect(t.ativadas).toEqual([]);
    await t.pedir(4, "Input.dispatchMouseEvent", { type: "mousePressed", x: 1, y: 2 }, s2);
    await t.pedir(5, "Page.navigate", { url: "https://site.test" }, s1);
    expect(t.ativadas).toEqual(["a2", "a1"]);
  });

  it("com a página encolhida, o clique do bot vai na escala da tela e o viewport pedido é preservado", async () => {
    const t = montar({ escala: 0.5 });
    t.nova("a1");
    const s = await t.anexar(1, "a1");
    await t.pedir(2, "Input.dispatchMouseEvent", { type: "mousePressed", x: 200, y: 100 }, s);
    await t.pedir(3, "Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, s);
    await t.pedir(4, "Emulation.clearDeviceMetricsOverride", {}, s);
    expect(t.chamadas[0]?.params).toMatchObject({ x: 100, y: 50 });
    expect(t.chamadas[1]?.params).toMatchObject({ width: 1280, height: 800, scale: 0.5, dontSetVisibleSize: true });
    expect(t.metricas).toEqual([{ width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, null]);
  });

  it("abrir e fechar aba pelo bot, e o aviso de aba nova com quem abriu", async () => {
    const t = montar();
    t.nova("a1");
    const criada = (await t.pedir(1, "Target.createTarget", { url: "https://site.test/x" })).result as { targetId: string };
    expect(t.abas.map((a) => a.id)).toContain(criada.targetId);
    await t.pedir(2, "Target.closeTarget", { targetId: criada.targetId });
    expect(t.abas.map((a) => a.id)).toEqual(["a1"]);
    t.relay.abaCriada(t.nova("filha", "a1"));
    const aviso = t.saidas.find((s) => s.method === "Target.targetCreated" && (s.params as { targetInfo: { targetId: string } }).targetInfo.targetId === "filha");
    expect((aviso?.params as { targetInfo: Record<string, unknown> }).targetInfo).toMatchObject({ openerId: "a1", canAccessOpener: true });
  });

  it("os eventos da aba saem na sessão dela; o iframe de outro processo ganha a sessão filha", async () => {
    const t = montar();
    t.nova("a1");
    t.relay.evento("a1", "Page.loadEventFired", { timestamp: 1 });
    expect(t.saidas.filter((s) => s.method === "Page.loadEventFired")).toHaveLength(0);
    const s = await t.anexar(1, "a1");
    t.relay.evento("a1", "Page.loadEventFired", { timestamp: 2 });
    expect(t.saidas.find((x) => x.method === "Page.loadEventFired")).toMatchObject({ sessionId: s });
    t.relay.evento("a1", "Target.attachedToTarget", { sessionId: "filha-1", targetInfo: { type: "iframe" } });
    await t.pedir(2, "Runtime.enable", {}, "filha-1");
    expect(t.chamadas.at(-1)).toEqual({ aba: "a1", metodo: "Runtime.enable", params: {}, filha: "filha-1" });
    t.relay.evento("a1", "Runtime.consoleAPICalled", { type: "log" }, "filha-1");
    expect(t.saidas.at(-1)).toMatchObject({ method: "Runtime.consoleAPICalled", sessionId: "filha-1" });
  });

  it("fechar a aba solta a sessão e avisa; a sessão solta não aceita mais comando", async () => {
    const t = montar();
    t.nova("a1");
    const s = await t.anexar(1, "a1");
    t.casa.fechar("a1");
    t.relay.abaFechada("a1");
    expect(t.saidas.some((x) => x.method === "Target.detachedFromTarget")).toBe(true);
    expect(t.saidas.some((x) => x.method === "Target.targetDestroyed")).toBe(true);
    expect((await t.pedir(2, "Runtime.evaluate", {}, s)).error).toBeTruthy();
  });

  it("mensagem torta não derruba nem responde", () => {
    const t = montar();
    t.relay.receber("{nao é json");
    t.relay.receber(JSON.stringify({ method: "Browser.getVersion" }));
    t.relay.receber(JSON.stringify([1, 2]));
    expect(t.saidas).toEqual([]);
  });
});

describe("as regras puras do navegador nativo", () => {
  it("a identificação do site sai sem o Electron e sem o nome do app", () => {
    const cru = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) nod/1.0.0 Chrome/142.0.0.0 Electron/43.7.1 Safari/537.36";
    expect(agenteSemElectron(cru, "nod")).toBe("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36");
    expect(agenteSemElectron(cru, "")).not.toMatch(/Electron/);
  });

  it("a página do bot só vai à web: arquivo, chrome:, devtools: e javascript: nunca; data: e blob: só em iframe", () => {
    for (const url of ["https://exemplo.test", "http://exemplo.test/a", "about:blank"]) expect(destinoPermitido(url, true), url).toBe(true);
    for (const url of ["file:///etc/passwd", "chrome://settings", "devtools://devtools", "javascript:alert(1)", "data:text/html,oi", "blob:https://x/1", "nod://abrir"]) expect(destinoPermitido(url, true), url).toBe(false);
    expect(destinoPermitido("data:text/html,oi", false)).toBe(true);
    expect(destinoPermitido("blob:https://x/1", false)).toBe(true);
    expect(destinoPermitido("file:///etc/passwd", false)).toBe(false);
  });

  it("o proxy da contenção de rede sai dos mesmos argumentos do Chrome sem janela", () => {
    expect(proxyDosArgs(["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>"])).toEqual({ servidor: "http://127.0.0.1:9", excecoes: "<-loopback>" });
    expect(proxyDosArgs(["--no-sandbox"])).toBeNull();
  });

  it("o ponto só muda de escala em evento de ponteiro", () => {
    expect(pontoNaEscala("Input.dispatchMouseEvent", { x: 10, y: 20 }, 1)).toEqual({ x: 10, y: 20 });
    expect(pontoNaEscala("Input.dispatchMouseEvent", { x: 10, y: 20 }, 0.5)).toEqual({ x: 5, y: 10 });
    expect(pontoNaEscala("Input.dispatchTouchEvent", { touchPoints: [{ x: 10, y: 20 }] }, 0.5)).toEqual({ touchPoints: [{ x: 5, y: 10 }] });
    expect(pontoNaEscala("Input.dispatchKeyEvent", { x: 10, y: 20 }, 0.5)).toEqual({ x: 10, y: 20 });
  });
});
