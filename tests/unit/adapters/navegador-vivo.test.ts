import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { criarVivoNavegador, type PortaoDoVivo } from "../../../src/adapters/navegador/vivo.ts";
import { anexarCanaisVoz } from "../../../src/adapters/voz/ws.ts";
import { FECHAMENTOS_NAVEGADOR_VIVO, type EntradaNavegador, type VistaNavegador } from "../../../src/contracts/navegador-do-bot.ts";
import type { QuadroBinarioNavegador } from "../../../src/contracts/navegador-stream.ts";
import { lerQuadroBinario } from "../../../web/lib/navegador-stream.ts";

/**
 * O canal ao vivo do navegador (ADR-190) com `ws` de verdade dos dois lados: a web abre o caminho de tenant e o servidor
 * fala com um agent-browser FALSO (um servidor WebSocket e o `POST /api/command` na mesma porta), pelos clientes padrão
 * do canal (`conectarPadrao`, `relayPadrao`). O portão é de mentira: a vista em memória e o que ele recebeu.
 */
const ESCOPO = { tenantId: "00000000-0000-4000-8000-0000000000a1", pessoaId: "00000000-0000-4000-8000-0000000000b1" };
const BOT = "00000000-0000-4000-8000-0000000000c1";
const OUTRO = "00000000-0000-4000-8000-0000000000c2";
const JPEG = "/9j/4AAQSkZJRgABAQ==";

const servidores: { close(cb: () => void): void }[] = [];
afterEach(async () => { for (const s of servidores.splice(0)) await new Promise<void>((r) => s.close(() => r())); });

function vistaBase(o: Partial<VistaNavegador> = {}): VistaNavegador {
  return { agenteId: BOT, estado: "ao_vivo", controle: "bot", lugar: { tipo: "nod" }, abas: [], aviso: null, passo: null, pedido: null, gravacao: null, descarte: null, segredoNaPagina: false, ofertaGuardar: null, atividadeEm: 0, erro: null, viewport: { w: 1280, h: 720 }, ...o };
}

/** O agent-browser falso: guarda o que chegou pelo stream e pelo relay e manda o que o teste pedir. */
async function agentBrowserFalso() {
  const recebidas: Record<string, unknown>[] = [];
  const relay: Record<string, unknown>[] = [];
  const urls: string[] = [];
  const http = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c: Buffer) => { corpo += c.toString(); });
    req.on("end", () => {
      const ok = req.url === "/api/command" && req.headers.origin === `http://127.0.0.1:${porta}`;
      if (ok) relay.push(JSON.parse(corpo) as Record<string, unknown>);
      res.writeHead(ok ? 200 : 403, { "Content-Type": "application/json" }).end(JSON.stringify({ success: ok, data: {} }));
    });
  });
  const wss = new WebSocketServer({ server: http });
  const conexoes: WebSocket[] = [];
  wss.on("connection", (ws, req) => {
    urls.push(req.url ?? "");
    conexoes.push(ws);
    ws.on("message", (d) => recebidas.push(JSON.parse(d.toString()) as Record<string, unknown>));
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const porta = (http.address() as { port: number }).port;
  servidores.push({ close: (cb) => { for (const c of wss.clients) c.terminate(); wss.close(); http.close(() => cb()); } });
  return {
    porta, recebidas, relay, urls,
    abertas: () => conexoes.filter((c) => c.readyState === c.OPEN).length,
    mandar: (msg: object) => { for (const c of conexoes) if (c.readyState === c.OPEN) c.send(JSON.stringify(msg)); },
  };
}

async function montar(o: { intervaloQuadroMs?: number; semVivo?: boolean; heartbeatMs?: number; prazoHeartbeatMs?: number; agora?: () => number; antesDaEntrada?: (e: EntradaNavegador) => Promise<void>; telemetria?: { registrar(agenteId: string, e: { tipo: string } & Record<string, unknown>): void } } = {}) {
  const ab = await agentBrowserFalso();
  let vista = vistaBase();
  const doStream: unknown[] = [];
  const antes: EntradaNavegador[] = [];
  const tamanhos: { w: number; h: number }[] = [];
  const portao: PortaoDoVivo = {
    conferirDona: async (_e, agenteId) => { if (agenteId !== BOT) throw new Error("nao_encontrado"); },
    vistaDe: () => vista,
    portaDoStream: async () => ab.porta,
    doStream: (_e, _a, m) => { doStream.push(m); },
    antesDaEntrada: async (_e, _a, e) => { antes.push(e); await o.antesDaEntrada?.(e); },
    tamanho: (_e, _a, area) => { tamanhos.push(area); },
  };
  const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: o.intervaloQuadroMs ?? 0, reabrirMs: 50, ...(o.agora ? { agora: o.agora } : {}), ...(o.heartbeatMs ? { heartbeatMs: o.heartbeatMs } : {}), ...(o.prazoHeartbeatMs ? { prazoHeartbeatMs: o.prazoHeartbeatMs } : {}), ...(o.telemetria ? { telemetria: o.telemetria as never } : {}) });
  const srv: Server = createServer();
  const canais = anexarCanaisVoz(srv, {
    // QA (XUM-62): o header `x-escopo` dá outra pessoa ou outro tenant ao mesmo bot (isolamento da chave do stream).
    resolverEscopo: async (req) => { const h = req.headers["x-escopo"]; return typeof h === "string" ? JSON.parse(h) as typeof ESCOPO : ESCOPO; }, autorizarTokenTurno: () => null, ligacaoDoTurno: () => null, anexarMidia: () => null, anexarCerebro: () => null, anexarDitado: () => {},
    ...(o.semVivo ? {} : { navegadorVivo: { web: (escopo, agenteId, canal) => vivo.web(escopo, agenteId, canal) } }),
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  servidores.push({ close: (cb) => { vivo.fechar(); void canais.fechar().then(() => { srv.closeAllConnections(); srv.close(() => cb()); }); } });
  const host = `127.0.0.1:${(srv.address() as { port: number }).port}`;
  const mudar = (p: Partial<VistaNavegador>) => { vista = { ...vista, ...p }; vivo.vistaMudou(ESCOPO, vista); };
  return { ab, vivo, host, doStream, antes, mudar, tamanhos };
}

type Web = { ws: WebSocket; msgs: Record<string, unknown>[]; fechou: Promise<{ codigo: number; motivo: string }> };
async function abrirWeb(host: string, agenteId = BOT, origem = `http://${host}`): Promise<Web> {
  const ws = new WebSocket(`ws://${host}/api/t/${ESCOPO.tenantId}/agentes/${agenteId}/navegador/vivo`, { headers: { origin: origem } });
  const msgs: Record<string, unknown>[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString()) as Record<string, unknown>));
  const fechou = new Promise<{ codigo: number; motivo: string }>((r) => ws.once("close", (codigo, motivo) => r({ codigo, motivo: motivo.toString() })));
  await new Promise<void>((r, e) => { ws.once("open", () => r()); ws.once("unexpected-response", (_q, res) => e(new Error(String(res.statusCode)))); ws.once("error", e); });
  return { ws, msgs, fechou };
}

/** Espera uma condição (o tráfego é assíncrono nos dois sockets). */
async function ate(cond: () => boolean, ms = 3_000): Promise<void> {
  const fim = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fim) throw new Error("condição não chegou");
    await new Promise((r) => setTimeout(r, 10));
  }
}
const quadros = (w: Web) => w.msgs.filter((m) => m.t === "quadro");

describe("navegador ao vivo pelo WebSocket", () => {
  it("a dona recebe a vista; o stream abre com teto de 10/s; quadros passam, command/result/console não; abas e tela vão ao portão", async () => {
    const { ab, host, doStream } = await montar();
    const web = await abrirWeb(host);
    await ate(() => web.msgs.length > 0 && ab.abertas() === 1);
    expect(web.msgs[0]).toMatchObject({ t: "vista", vista: { agenteId: BOT, estado: "ao_vivo" } });
    expect(ab.urls).toEqual(["/?maxFps=10"]);
    ab.mandar({ type: "command", action: "evaluate", params: { script: "document.cookie" } });
    ab.mandar({ type: "result", data: { result: "VALOR-DO-BOT" } });
    ab.mandar({ type: "console", text: "oi" });
    ab.mandar({ type: "status", viewportWidth: 1024, viewportHeight: 600, connected: true });
    ab.mandar({ type: "tabs", tabs: [{ tabId: "t1", title: "Loja", url: "https://u:s@loja.exemplo.com/a", active: true }, { tabId: "x9", title: "inválida" }] });
    ab.mandar({ type: "frame", seq: 7, data: "nao-e-jpeg", metadata: { deviceWidth: 10, deviceHeight: 10 } });
    ab.mandar({ type: "frame", seq: 8, data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await ate(() => quadros(web).length === 1 && doStream.length === 2);
    expect(quadros(web)[0]).toEqual({ t: "quadro", seq: 1, jpeg: JPEG, w: 1280, h: 720 });
    expect(JSON.stringify(web.msgs)).not.toMatch(/VALOR-DO-BOT|document\.cookie|"oi"/);
    expect(doStream).toEqual([{ viewport: { w: 1024, h: 600 } }, { abas: [{ id: "t1", titulo: "Loja", url: "https://loja.exemplo.com/a", ativa: true }] }]);
    web.ws.close();
    await ate(() => ab.abertas() === 0);
  });

  it("o clique usa o viewport aplicado, não o screen fixo dos metadados do screencast", async () => {
    const { ab, host, mudar } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1);
    mudar({ controle: "pessoa", viewport: { w: 800, h: 1000 } });
    ab.mandar({ type: "frame", data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await ate(() => quadros(web).length === 1);
    expect(quadros(web)[0]).toMatchObject({ w: 800, h: 1000 });
    web.ws.close();
  });

  it("teto de taxa por espectador e nada de quadro com segredo na página", async () => {
    const { ab, host, mudar } = await montar({ intervaloQuadroMs: 60_000 });
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1);
    for (let i = 0; i < 5; i++) ab.mandar({ type: "frame", seq: i + 1, data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await ate(() => quadros(web).length === 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(quadros(web)).toHaveLength(1);
    const web2 = await abrirWeb(host);
    await ate(() => web2.msgs.length === 1);
    mudar({ segredoNaPagina: true });
    await ate(() => web2.msgs.some((m) => m.t === "vista" && (m.vista as VistaNavegador).segredoNaPagina));
    ab.mandar({ type: "frame", seq: 9, data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await new Promise((r) => setTimeout(r, 100));
    expect(quadros(web2)).toHaveLength(0);
    web.ws.close();
    web2.ws.close();
  });

  it("saindo do segredo, o stream abre de novo para trazer o quadro da página atual (prova real: a área logada ficava em branco)", async () => {
    const { ab, host, mudar } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1 && web.msgs.length === 1);
    mudar({ segredoNaPagina: true });
    // O quadro da página nova chega antes de o portão saber da URL nova: cai.
    ab.mandar({ type: "frame", seq: 1, data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await new Promise((r) => setTimeout(r, 50));
    expect(quadros(web)).toHaveLength(0);
    mudar({ segredoNaPagina: false });
    await ate(() => ab.urls.length === 2 && ab.abertas() === 1);
    ab.mandar({ type: "frame", seq: 2, data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await ate(() => quadros(web).length === 1);
    // Outra vista sem segredo não reabre.
    mudar({ atividadeEm: 1 });
    await new Promise((r) => setTimeout(r, 50));
    expect(ab.urls).toHaveLength(2);
    web.ws.close();
  });

  it("entrada: com o bot no controle volta a vista; com a pessoa, o mouse vai pelo stream e o texto e o Backspace pelo relay", async () => {
    const { ab, host, mudar, antes } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1 && web.msgs.length === 1);
    web.ws.send(JSON.stringify({ t: "mouse", evento: "mousePressed", x: 10, y: 10 }));
    await ate(() => web.msgs.length === 2);
    expect(web.msgs[1]).toMatchObject({ t: "vista", vista: { controle: "bot" } });
    expect(ab.recebidas).toEqual([]);
    mudar({ controle: "pessoa" });
    web.ws.send(JSON.stringify({ t: "mouse", evento: "mousePressed", x: 2000, y: 10 }));
    web.ws.send("isto não é json");
    web.ws.send(JSON.stringify({ t: "mouse", evento: "mousePressed", x: 40, y: 30, botao: "left", cliques: 1 }));
    web.ws.send(JSON.stringify({ t: "tecla", evento: "char", texto: "olá" }));
    web.ws.send(JSON.stringify({ t: "tecla", evento: "keyDown", tecla: "Backspace" }));
    web.ws.send(JSON.stringify({ t: "tecla", evento: "keyUp", tecla: "Backspace" }));
    // O keyUp do Backspace só é tratado depois que a resposta do relay volta: espera as quatro entradas no portão.
    await ate(() => ab.recebidas.length === 1 && ab.relay.length === 2 && antes.length === 4);
    expect(ab.recebidas).toEqual([{ type: "input_mouse", eventType: "mousePressed", x: 40, y: 30, button: "left", clickCount: 1, deltaX: 0, deltaY: 0, modifiers: 0 }]);
    expect(ab.relay).toEqual([{ action: "keyboard", subaction: "insertText", text: "olá" }, { action: "press", key: "Backspace" }]);
    // O portão viu cada entrada repassada (para a gravação), antes do repasse.
    expect(antes.map((e) => e.t + ":" + ("evento" in e ? e.evento : ""))).toEqual(["mouse:mousePressed", "tecla:char", "tecla:keyDown", "tecla:keyUp"]);
    web.ws.close();
  });

  it("tamanho (emenda de 2026-11-20): vai ao portão assistindo, sem resposta de recusa nem repasse ao Chrome; fora da forma, ignorado", async () => {
    const { ab, host, tamanhos, antes } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1 && web.msgs.length === 1);
    web.ws.send(JSON.stringify({ t: "tamanho", w: 560.4, h: 700 }));
    web.ws.send(JSON.stringify({ t: "tamanho", w: 50, h: 700 }));
    web.ws.send(JSON.stringify({ t: "tamanho", w: 560, h: 700, x: 1 }));
    web.ws.send(JSON.stringify({ t: "tamanho", w: "560", h: 700 }));
    await ate(() => tamanhos.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(tamanhos).toEqual([{ w: 560, h: 700 }]);
    expect(web.msgs).toHaveLength(1);
    expect(ab.recebidas).toEqual([]);
    expect(antes).toEqual([]);
    web.ws.close();
  });

  it("bot de outra pessoa: fim nao_permitido e 4403; o terceiro espectador derruba o mais antigo; sem ninguém, o stream fecha", async () => {
    const { ab, host, vivo } = await montar();
    const intruso = await abrirWeb(host, OUTRO);
    expect(await intruso.fechou).toEqual({ codigo: FECHAMENTOS_NAVEGADOR_VIVO.recusado, motivo: "nao_permitido" });
    expect(intruso.msgs).toEqual([{ t: "fim", motivo: "nao_permitido" }]);
    const a = await abrirWeb(host);
    const b = await abrirWeb(host);
    await ate(() => vivo.abertos()[0]?.espectadores === 2);
    const c = await abrirWeb(host);
    expect(await a.fechou).toEqual({ codigo: FECHAMENTOS_NAVEGADOR_VIVO.trocou, motivo: "outra_janela" });
    expect(a.msgs.at(-1)).toEqual({ t: "fim", motivo: "outra_janela" });
    await ate(() => ab.abertas() === 1);
    b.ws.close();
    c.ws.close();
    await ate(() => ab.abertas() === 0 && vivo.abertos().length === 0);
  });

  it("a vista que muda vai a quem assiste; pausa fecha o stream e ao_vivo reabre", async () => {
    const { ab, host, mudar } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1);
    mudar({ estado: "pausa" });
    await ate(() => ab.abertas() === 0);
    expect(web.msgs.at(-1)).toMatchObject({ t: "vista", vista: { estado: "pausa" } });
    mudar({ estado: "ao_vivo" });
    await ate(() => ab.abertas() === 1);
    expect(ab.urls).toHaveLength(2);
    web.ws.close();
  });

  it("caminho: sem o navegador ligado é 404; id fora de uuid é 404; Origin de fora é 403", async () => {
    const sem = await montar({ semVivo: true });
    await expect(abrirWeb(sem.host)).rejects.toThrow("404");
    const { host } = await montar();
    await expect(abrirWeb(host, "nao-e-uuid")).rejects.toThrow("404");
    await expect(abrirWeb(host, BOT, "http://outro.site")).rejects.toThrow("403");
  });
});

describe("a vista de um bot que roda na máquina da pessoa (lugar mac/maquina)", () => {
  it("os quadros vêm da fonte da máquina, a entrada desce por ela e o lugar novo troca a fonte; o stream local nunca abre", async () => {
    let vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, controle: "pessoa" });
    const portao: PortaoDoVivo = {
      conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => { throw new Error("não abre o stream local"); },
      doStream: () => {}, antesDaEntrada: async () => {},
    };
    const doStream: ((t: string) => void)[] = [];
    const desceu: unknown[] = [];
    const relays: unknown[] = [];
    let fechadas = 0;
    let aberturas = 0;
    const vivo = criarVivoNavegador({
      portao, intervaloQuadroMs: 0, reabrirMs: 20,
      conectar: async () => { throw new Error("não abre o stream local"); },
      maquina: { abrir: async () => {
        aberturas++;
        return { stream: { enviar: (m) => desceu.push(m), fechar: () => { fechadas++; }, aoMensagem: (fn) => { doStream.push(fn); }, aoFechar: () => {} }, relay: async (c) => { relays.push(c); return true; } };
      } },
    });
    const web: unknown[] = [];
    const ouvintes: ((m: { texto: string }) => void)[] = [];
    vivo.web(ESCOPO, BOT, { enviarJson: (m) => web.push(m), fechar: () => {}, aoMensagem: (fn) => { ouvintes.push(fn as (m: { texto: string }) => void); }, aoFechar: () => {}, pendente: () => 0 });
    const ate = async (fn: () => boolean) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5)); };
    await ate(() => doStream.length === 1);
    doStream[0]!(JSON.stringify({ type: "frame", data: JPEG, metadata: { deviceWidth: 800, deviceHeight: 600 } }));
    expect(web.at(-1)).toMatchObject({ t: "quadro", jpeg: JPEG, w: 1280, h: 720 });
    ouvintes[0]!({ texto: JSON.stringify({ t: "mouse", evento: "mousePressed", x: 5, y: 5, botao: "left", cliques: 1 }) });
    ouvintes[0]!({ texto: JSON.stringify({ t: "tecla", evento: "char", texto: "oi" }) });
    await ate(() => relays.length === 1);
    expect(desceu[0]).toMatchObject({ type: "input_mouse", eventType: "mousePressed" });
    expect(relays).toEqual([{ action: "keyboard", subaction: "insertText", text: "oi" }]);
    // O bot passou para a vm-sp: a fonte do Mac fecha e a da máquina nova abre.
    vista = { ...vista, lugar: { tipo: "maquina", maquinaId: OUTRO, nome: "vm-sp" } };
    vivo.vistaMudou(ESCOPO, vista);
    await ate(() => aberturas === 2);
    expect(fechadas).toBe(1);
    vivo.fechar();
  });
});

describe("NOD-507: renovar (o quadro novo da aba de agora)", () => {
  it("com alguém assistindo, reabre o stream local e o quadro que o agent-browser manda ao conectar chega à web", async () => {
    const { ab, vivo, host } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1 && web.msgs.length === 1);
    vivo.renovar(ESCOPO, BOT);
    await ate(() => ab.urls.length === 2 && ab.abertas() === 1);
    ab.mandar({ type: "frame", data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
    await ate(() => quadros(web).length === 1);
    web.ws.close();
  });

  it("ninguém assistindo, de outra pessoa ou de outro bot: nada abre", async () => {
    const { ab, vivo } = await montar();
    vivo.renovar(ESCOPO, BOT);
    vivo.renovar({ ...ESCOPO, pessoaId: OUTRO }, BOT);
    vivo.renovar(ESCOPO, OUTRO);
    await new Promise((r) => setTimeout(r, 50));
    expect(ab.urls).toHaveLength(0);
  });

  it("no Mac, a fonte da máquina fecha e um `assistir` novo abre (o app manda o quadro de agora ao conectar)", async () => {
    const vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, controle: "pessoa" });
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: () => {}, antesDaEntrada: async () => {} };
    let aberturas = 0;
    let fechadas = 0;
    const vivo = criarVivoNavegador({
      portao, intervaloQuadroMs: 0, reabrirMs: 20,
      maquina: { abrir: async () => { aberturas++; return { stream: { enviar: () => {}, fechar: () => { fechadas++; }, aoMensagem: () => {}, aoFechar: () => {} }, relay: async () => true }; } },
    });
    vivo.web(ESCOPO, BOT, { enviarJson: () => {}, fechar: () => {}, aoMensagem: () => {}, aoFechar: () => {}, pendente: () => 0 });
    const esperar = async (fn: () => boolean) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5)); };
    await esperar(() => aberturas === 1);
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => aberturas === 2);
    expect({ aberturas, fechadas }).toEqual({ aberturas: 2, fechadas: 1 });
    vivo.fechar();
  });

  it("o que a fonte velha ainda manda depois de fechada (quadro da aba de antes, abas de antes) não chega à web nem ao portão", async () => {
    const vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, controle: "pessoa" });
    const doStream: unknown[] = [];
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: (_e, _a, m) => { doStream.push(m); }, antesDaEntrada: async () => {} };
    const fontes: ((texto: string) => void)[] = [];
    const vivo = criarVivoNavegador({
      portao, intervaloQuadroMs: 0, reabrirMs: 20,
      maquina: { abrir: async () => ({ stream: { enviar: () => {}, fechar: () => {}, aoMensagem: (fn) => { fontes.push(fn); }, aoFechar: () => {} }, relay: async () => true }) },
    });
    const web: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, { enviarJson: (m) => web.push(m as Record<string, unknown>), fechar: () => {}, aoMensagem: () => {}, aoFechar: () => {}, pendente: () => 0 });
    const esperar = async (fn: () => boolean) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5)); };
    await esperar(() => fontes.length === 1);
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => fontes.length === 2);
    // O WebSocket velho do Mac ainda entrega o que estava a caminho (o fechar só começa o fechamento).
    fontes[0]!(JSON.stringify({ type: "frame", data: "/9j/VkVMSE8=", metadata: { deviceWidth: 800, deviceHeight: 600 } }));
    fontes[0]!(JSON.stringify({ type: "tabs", tabs: [{ tabId: "t1", title: "LinkedIn", url: "https://www.linkedin.com/feed/", active: true }] }));
    expect(web.filter((m) => m.t === "quadro")).toEqual([]);
    expect(doStream).toEqual([]);
    fontes[1]!(JSON.stringify({ type: "frame", data: JPEG, metadata: { deviceWidth: 800, deviceHeight: 600 } }));
    expect(web.filter((m) => m.t === "quadro")).toMatchObject([{ jpeg: JPEG }]);
    vivo.fechar();
  });

  it("no Mac, o app de hoje perde o quadro que o stream manda ao conectar: a cada fonte aberta, o print da aba de agora vira o quadro, se nenhum chegou antes", async () => {
    const vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, controle: "pessoa", abas: [{ id: "t2", titulo: "WhatsApp", url: "https://web.whatsapp.com/", ativa: true, carregando: false, inseguro: false }] });
    const prints: ((q: { jpeg: string; w: number; h: number } | null) => void)[] = [];
    const portao: PortaoDoVivo = {
      conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: () => {}, antesDaEntrada: async () => {},
      quadroAgora: () => new Promise((r) => { prints.push(r); }),
    };
    const fontes: ((texto: string) => void)[] = [];
    const vivo = criarVivoNavegador({
      portao, intervaloQuadroMs: 0, reabrirMs: 20,
      maquina: { abrir: async () => ({ stream: { enviar: () => {}, fechar: () => {}, aoMensagem: (fn) => { fontes.push(fn); }, aoFechar: () => {} }, relay: async () => true }) },
    });
    const web: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, { enviarJson: (m) => web.push(m as Record<string, unknown>), fechar: () => {}, aoMensagem: () => {}, aoFechar: () => {}, pendente: () => 0 });
    const esperar = async (fn: () => boolean) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5)); };
    // O painel abre (ou reabre) numa página parada: o print da aba de agora é o primeiro quadro.
    await esperar(() => fontes.length === 1 && prints.length === 1);
    prints[0]!({ jpeg: "/9j/QUJD", w: 1280, h: 720 });
    await esperar(() => web.some((m) => m.t === "quadro"));
    // O pedido de ajuda: o stream reabre, nenhum quadro vem (a página do QR está parada) e o print chega.
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => fontes.length === 2 && prints.length === 2);
    prints[1]!({ jpeg: "/9j/UVI=", w: 1280, h: 720 });
    await esperar(() => web.filter((m) => m.t === "quadro").length === 2);
    expect(web.filter((m) => m.t === "quadro")).toMatchObject([{ jpeg: "/9j/QUJD" }, { jpeg: "/9j/UVI=", w: 1280, h: 720 }]);
    // De novo, mas o stream manda um quadro antes de o print voltar: o print (mais velho) não cobre o quadro do stream.
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => fontes.length === 3 && prints.length === 3);
    fontes[2]!(JSON.stringify({ type: "frame", data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } }));
    prints[2]!({ jpeg: "/9j/VkVMSE8=", w: 1280, h: 720 });
    await new Promise((r) => setTimeout(r, 20));
    expect(web.filter((m) => m.t === "quadro").map((m) => m.jpeg)).toEqual(["/9j/QUJD", "/9j/UVI=", JPEG]);
    vivo.fechar();
  });

  it("no lugar nod o quadro vem do stream local: o renovar não tira print", async () => {
    const { ab, vivo, host } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1 && web.msgs.length === 1);
    vivo.renovar(ESCOPO, BOT);
    await ate(() => ab.urls.length === 2);
    expect(quadros(web)).toEqual([]);
    web.ws.close();
  });
});

describe("XUM-15: o QR aparece direto (o print não espera o stream)", () => {
  type Print = (q: { jpeg: string; w: number; h: number } | null) => void;
  const WHATS = { id: "t2", titulo: "WhatsApp", url: "https://web.whatsapp.com/", ativa: true, carregando: false, inseguro: false };
  const canalWeb = (web: Record<string, unknown>[]) => ({ enviarJson: (m: object) => { web.push(m as Record<string, unknown>); }, fechar: () => {}, aoMensagem: () => {}, aoFechar: () => {}, pendente: () => 0 });
  const esperar = async (fn: () => boolean) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5)); };
  const fonteFalsa = (fontes: ((t: string) => void)[]) => ({ stream: { enviar: () => {}, fechar: () => {}, aoMensagem: (fn: (t: string) => void) => { fontes.push(fn); }, aoFechar: () => {} }, relay: async () => true });

  it("no Mac, o renovar pede o print antes do `assistir` novo: a imagem chega sem esperar o WebSocket da máquina, e a fonte que abre depois não tira outro", async () => {
    const vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, controle: "precisa_de_voce", abas: [WHATS] });
    const prints: Print[] = [];
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: () => {}, antesDaEntrada: async () => {}, quadroAgora: () => new Promise((r) => { prints.push(r); }) };
    const fontes: ((t: string) => void)[] = [];
    const aberturas: ((f: ReturnType<typeof fonteFalsa>) => void)[] = [];
    const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: 0, reabrirMs: 20, maquina: { abrir: () => new Promise((r) => { aberturas.push(r); }) } });
    const web: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, canalWeb(web));
    // O painel abre: o print sai junto com o `assistir` (os dois a caminho ao mesmo tempo).
    await esperar(() => aberturas.length === 1 && prints.length === 1);
    prints[0]!({ jpeg: "/9j/QUJD", w: 1280, h: 720 });
    await esperar(() => web.some((m) => m.t === "quadro"));
    aberturas[0]!(fonteFalsa(fontes));
    await esperar(() => fontes.length === 1);
    // O pedido de ajuda: o print vai antes; o `assistir` novo ainda não voltou e o QR já está na web.
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => prints.length === 2 && aberturas.length === 2);
    prints[1]!({ jpeg: "/9j/UVI=", w: 1280, h: 720 });
    await esperar(() => web.filter((m) => m.t === "quadro").length === 2);
    expect(web.filter((m) => m.t === "quadro").map((m) => m.jpeg)).toEqual(["/9j/QUJD", "/9j/UVI="]);
    aberturas[1]!(fonteFalsa(fontes));
    await esperar(() => fontes.length === 2);
    await new Promise((r) => setTimeout(r, 20));
    expect(prints).toHaveLength(2);
    vivo.fechar();
  });

  it("no Mac, o print que volta depois de a aba mudar não vale, e o pedido que chegou nesse meio tira um novo (um por vez)", async () => {
    let vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, abas: [{ ...WHATS, id: "t1", titulo: "LinkedIn", url: "https://www.linkedin.com/feed/" }] });
    const prints: Print[] = [];
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: () => {}, antesDaEntrada: async () => {}, quadroAgora: () => new Promise((r) => { prints.push(r); }) };
    const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: 0, reabrirMs: 20, maquina: { abrir: async () => fonteFalsa([]) } });
    const web: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, canalWeb(web));
    await esperar(() => prints.length === 1);
    // O bot abriu o WhatsApp numa aba nova enquanto o print do LinkedIn estava a caminho.
    vista = { ...vista, abas: [{ ...WHATS, id: "t1", titulo: "LinkedIn", url: "https://www.linkedin.com/feed/", ativa: false }, WHATS] };
    vivo.renovar(ESCOPO, BOT);
    await new Promise((r) => setTimeout(r, 20));
    expect(prints).toHaveLength(1);
    prints[0]!({ jpeg: "/9j/TElOSw==", w: 1280, h: 720 });
    await esperar(() => prints.length === 2);
    prints[1]!({ jpeg: "/9j/UVI=", w: 1280, h: 720 });
    await esperar(() => web.some((m) => m.t === "quadro"));
    expect(web.filter((m) => m.t === "quadro").map((m) => m.jpeg)).toEqual(["/9j/UVI="]);
    vivo.fechar();
  });

  it("no nod, quem abre o painel com o stream já aberto recebe o print da aba de agora (numa página parada o stream não manda nada)", async () => {
    const vista = vistaBase({ abas: [WHATS] });
    const prints: Print[] = [];
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => 9999, doStream: () => {}, antesDaEntrada: async () => {}, quadroAgora: () => new Promise((r) => { prints.push(r); }) };
    const fontes: ((t: string) => void)[] = [];
    let conexoes = 0;
    const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: 0, reabrirMs: 20, conectar: async () => { conexoes++; return fonteFalsa(fontes).stream; } });
    const aba: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, canalWeb(aba));
    await esperar(() => fontes.length === 1);
    // O primeiro espectador: o quadro vem do stream que conectou (sem print).
    fontes[0]!(JSON.stringify({ type: "frame", data: JPEG, metadata: { deviceWidth: 1280, deviceHeight: 720 } }));
    expect(prints).toHaveLength(0);
    // O painel abre ao lado (a aba do navegador já assistia): o stream é o mesmo e a página está parada.
    const painel: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, canalWeb(painel));
    await esperar(() => prints.length === 1);
    prints[0]!({ jpeg: "/9j/UVI=", w: 1280, h: 720 });
    await esperar(() => painel.some((m) => m.t === "quadro"));
    expect(painel.filter((m) => m.t === "quadro").map((m) => m.jpeg)).toEqual(["/9j/UVI="]);
    expect(conexoes).toBe(1);
    vivo.fechar();
  });

  it("o print adiantado (antes do pedido, junto com a troca de aba) vira o quadro no renovar do pedido, sem tirar outro", async () => {
    const vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, abas: [WHATS] });
    const prints: Print[] = [];
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: () => {}, antesDaEntrada: async () => {}, quadroAgora: () => new Promise((r) => { prints.push(r); }) };
    const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: 0, reabrirMs: 20, maquina: { abrir: async () => fonteFalsa([]) } });
    const web: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, canalWeb(web));
    await esperar(() => prints.length === 1);
    prints[0]!({ jpeg: "/9j/QUJD", w: 1280, h: 720 });
    await esperar(() => web.some((m) => m.t === "quadro"));
    // O bot pede ajuda: o print sai já, a troca de aba anda junto e o pedido entra na vista depois.
    vivo.adiantar(ESCOPO, BOT);
    expect(prints).toHaveLength(2);
    prints[1]!({ jpeg: "/9j/UVI=", w: 1280, h: 720 });
    await new Promise((r) => setTimeout(r, 10));
    expect(web.filter((m) => m.t === "quadro")).toHaveLength(1);
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => web.filter((m) => m.t === "quadro").length === 2);
    expect(web.filter((m) => m.t === "quadro").map((m) => m.jpeg)).toEqual(["/9j/QUJD", "/9j/UVI="]);
    expect(prints).toHaveLength(2);
    vivo.fechar();
  });

  it("o print adiantado de outra aba, ou vencido, não vale: o renovar tira um novo; no nod não há adiantado", async () => {
    let agora = 1_000;
    let vista = vistaBase({ lugar: { tipo: "mac", nome: "seu Mac" }, abas: [{ ...WHATS, id: "t1" }] });
    const prints: Print[] = [];
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vista, portaDoStream: async () => null, doStream: () => {}, antesDaEntrada: async () => {}, quadroAgora: () => new Promise((r) => { prints.push(r); }) };
    const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: 0, reabrirMs: 20, agora: () => agora, maquina: { abrir: async () => fonteFalsa([]) } });
    const web: Record<string, unknown>[] = [];
    vivo.web(ESCOPO, BOT, canalWeb(web));
    await esperar(() => prints.length === 1);
    prints[0]!(null);
    // Adiantado na t1; quando o pedido chega, a aba ativa é a t2.
    vivo.adiantar(ESCOPO, BOT);
    prints[1]!({ jpeg: "/9j/TElOSw==", w: 1280, h: 720 });
    vista = { ...vista, abas: [{ ...WHATS, id: "t1", ativa: false }, WHATS] };
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => prints.length === 3);
    prints[2]!({ jpeg: "/9j/UVI=", w: 1280, h: 720 });
    await esperar(() => web.some((m) => m.t === "quadro"));
    expect(web.filter((m) => m.t === "quadro").map((m) => m.jpeg)).toEqual(["/9j/UVI="]);
    // Vencido: passou de ADIANTADO_MS até o renovar.
    vivo.adiantar(ESCOPO, BOT);
    prints[3]!({ jpeg: "/9j/VkVMSE8=", w: 1280, h: 720 });
    agora += 20_001;
    vivo.renovar(ESCOPO, BOT);
    await esperar(() => prints.length === 5);
    vivo.fechar();
    // No nod, adiantar não tira print.
    const nod: Print[] = [];
    const v2 = criarVivoNavegador({ portao: { ...portao, vistaDe: () => vistaBase({ abas: [WHATS] }), quadroAgora: () => new Promise((r) => { nod.push(r); }) } });
    v2.adiantar(ESCOPO, BOT);
    expect(nod).toHaveLength(0);
    v2.fechar();
  });
});

/** XUM-62: a web v1 (binário + controle JSON). Não confirma sozinha: o teste decide quando manda o ACK. */
type WebV1 = Web & { bin: QuadroBinarioNavegador[]; json: (m: object) => void };
async function abrirWebV1(host: string, resume: { streamId: string | null; seq: number; entradaComQuadro?: true } = { streamId: null, seq: 0 }, escopo = ESCOPO): Promise<WebV1> {
  const ws = new WebSocket(`ws://${host}/api/t/${escopo.tenantId}/agentes/${BOT}/navegador/vivo`, { headers: { origin: `http://${host}`, "x-escopo": JSON.stringify(escopo) } });
  const msgs: Record<string, unknown>[] = [];
  const bin: QuadroBinarioNavegador[] = [];
  ws.on("message", (d, binario) => {
    if (binario) { const q = lerQuadroBinario(new Uint8Array(d as Buffer)); if (q) bin.push(q); return; }
    msgs.push(JSON.parse(d.toString()) as Record<string, unknown>);
  });
  const fechou = new Promise<{ codigo: number; motivo: string }>((r) => ws.once("close", (codigo, motivo) => r({ codigo, motivo: motivo.toString() })));
  await new Promise<void>((r, e) => { ws.once("open", () => r()); ws.once("error", e); });
  const json = (m: object) => ws.send(JSON.stringify(m));
  json({ t: "resume", v: 1, ...resume });
  return { ws, msgs, fechou, bin, json };
}
const frame = (seq: number, data = JPEG) => ({ type: "frame", seq, data, metadata: { deviceWidth: 1280, deviceHeight: 720 } });
/** Um JPEG (pelo cabeçalho) diferente por quadro, para saber qual chegou. */
const jpegCom = (marca: string) => Buffer.concat([Buffer.from(JPEG, "base64"), Buffer.from(marca)]).toString("base64");
const controle = (w: Web, t: string) => w.msgs.filter((m) => m.t === t);

describe("XUM-62: stream binário versionado com ACK, heartbeat e retomada", () => {
  it("resume v1: vem o `stream` com id e seq e o quadro chega binário (o JPEG sem base64), não em JSON", async () => {
    const { ab, host } = await montar();
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    expect(controle(web, "stream")[0]).toMatchObject({ v: 1, seq: 0, resumed: false });
    ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    expect(web.bin[0]).toMatchObject({ versao: 1, seq: 1, w: 1280, h: 720, streamId: controle(web, "stream")[0]!.streamId });
    expect(Buffer.from(web.bin[0]!.jpeg).toString("base64")).toBe(JPEG);
    expect(quadros(web)).toHaveLength(0);
    web.ws.close();
  });

  it("latest-frame-wins: sem ACK nada mais sai; com o ACK vai só o mais novo (os do meio caem)", async () => {
    const { ab, host } = await montar();
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    for (let i = 2; i <= 5; i++) ab.mandar(frame(i, jpegCom(`quadro-${i}`)));
    await new Promise((r) => setTimeout(r, 100));
    expect(web.bin).toHaveLength(1);
    web.json({ t: "ack", v: 1, streamId, seq: 1 });
    await ate(() => web.bin.length === 2);
    expect(web.bin[1]!.seq).toBe(5);
    expect(Buffer.from(web.bin[1]!.jpeg).toString("base64")).toBe(jpegCom("quadro-5"));
    // ACK de outro stream ou de seq que não saiu: ignorado.
    ab.mandar(frame(6));
    web.json({ t: "ack", v: 1, streamId: "00000000-0000-4000-8000-000000000000", seq: 5 });
    web.json({ t: "ack", v: 1, streamId, seq: 99 });
    await new Promise((r) => setTimeout(r, 100));
    expect(web.bin).toHaveLength(2);
    web.ws.close();
  });

  it("o cliente de hoje (sem resume) segue no JSON com base64", async () => {
    const { ab, host } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1);
    ab.mandar(frame(1));
    ab.mandar(frame(2));
    await ate(() => quadros(web).length === 2);
    expect(quadros(web)[1]).toMatchObject({ t: "quadro", seq: 2, jpeg: JPEG });
    web.ws.close();
  });

  it("heartbeat: o servidor pinga no ritmo dele e a web devolve, sem pingue-pongue; calada além do prazo, fecha 1011", async () => {
    const { ab, host, vivo } = await montar({ heartbeatMs: 40, prazoHeartbeatMs: 150 });
    const viva = await abrirWebV1(host);
    viva.ws.on("message", (d, binario) => {
      if (binario) return;
      const m = JSON.parse(d.toString()) as { t: string; em: number };
      if (m.t === "heartbeat") viva.json({ t: "heartbeat", v: 1, em: m.em });
    });
    await ate(() => controle(viva, "heartbeat").length >= 3);
    // A resposta da web só prova vida: o servidor não devolve (prova real no app: 147 heartbeats em 20 s, ida e volta sem fim).
    const antes = controle(viva, "heartbeat").length;
    viva.json({ t: "heartbeat", v: 1, em: 12345 });
    await new Promise((r) => setTimeout(r, 200));
    expect(controle(viva, "heartbeat").some((m) => m.em === 12345)).toBe(false);
    expect(controle(viva, "heartbeat").length - antes).toBeLessThanOrEqual(Math.ceil(200 / 40) + 1);
    const calada = await abrirWebV1(host);
    expect(await calada.fechou).toMatchObject({ codigo: 1011, motivo: "heartbeat" });
    // A que responde continua assistindo.
    expect(viva.ws.readyState).toBe(WebSocket.OPEN);
    await ate(() => vivo.abertos()[0]?.espectadores === 1);
    expect(ab.abertas()).toBe(1);
    viva.ws.close();
  });

  it("vivo mas sem ACK por um ciclo de heartbeat: o mais novo sai assim mesmo (a vista não trava)", async () => {
    const { ab, host } = await montar({ heartbeatMs: 60, prazoHeartbeatMs: 5_000 });
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    ab.mandar(frame(2));
    await ate(() => web.bin.length === 2, 2_000);
    expect(web.bin[1]!.seq).toBe(2);
    web.ws.close();
  });

  it("retomada: reconectando com o id e o seq que tem, o stream é o mesmo (resumed) e não repete o quadro; id velho ou de outro stream começa do zero", async () => {
    const { ab, host } = await montar();
    const a = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(a, "stream").length === 1);
    const streamId = controle(a, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    ab.mandar(frame(2));
    await ate(() => a.bin.length === 1);
    a.json({ t: "ack", v: 1, streamId, seq: a.bin[0]!.seq });
    await ate(() => a.bin.at(-1)!.seq === 2);
    a.ws.terminate();
    await ate(() => ab.abertas() === 0);
    // Volta dentro da janela de retenção: mesmo stream, seq contínuo, nada repetido.
    const b = await abrirWebV1(host, { streamId, seq: 2 });
    await ate(() => controle(b, "stream").length === 1 && ab.abertas() === 1);
    expect(controle(b, "stream")[0]).toMatchObject({ streamId, seq: 2, resumed: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(b.bin).toHaveLength(0);
    ab.mandar(frame(3));
    await ate(() => b.bin.length === 1);
    expect(b.bin[0]).toMatchObject({ streamId, seq: 3 });
    b.ws.close();
    await ate(() => ab.abertas() === 0);
    // Id que o servidor não conhece (ou seq adiante do dele): não é retomada.
    const c = await abrirWebV1(host, { streamId: "00000000-0000-4000-8000-000000000000", seq: 3 });
    await ate(() => controle(c, "stream").length === 1);
    expect(controle(c, "stream")[0]).toMatchObject({ streamId, resumed: false });
    c.ws.close();
  });

  it("o quadro guardado não atravessa a saída de todos, a troca de aba nem o segredo (NOD-507: nunca o de outra aba)", async () => {
    const { ab, host, vivo, mudar } = await montar();
    const a = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(a, "stream").length === 1);
    ab.mandar(frame(1));
    await ate(() => a.bin.length === 1);
    a.ws.close();
    await ate(() => ab.abertas() === 0);
    // Quem volta do zero não ganha o quadro velho guardado: espera o da página de agora.
    const b = await abrirWebV1(host);
    await ate(() => controle(b, "stream").length === 1 && ab.abertas() === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(b.bin).toHaveLength(0);
    ab.mandar(frame(2));
    await ate(() => b.bin.length === 1);
    vivo.renovar(ESCOPO, BOT);
    mudar({ segredoNaPagina: true });
    const c = await abrirWebV1(host);
    await ate(() => controle(c, "stream").length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(c.bin).toHaveLength(0);
    b.ws.close();
    c.ws.close();
  });

  it("NOD-507: o quadro guardado à espera do ACK não sai depois que a aba ativa muda pelo stream (sem renovar)", async () => {
    const { ab, host, mudar } = await montar();
    const aba = (id: string, ativa: boolean) => ({ id, titulo: id, url: `https://${id}.exemplo.com/`, ativa, carregando: false, inseguro: false });
    mudar({ abas: [aba("t1", true)] });
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    // O quadro 2 (da aba t1) fica guardado à espera do ACK; a aba ativa vira a t2 (o `tabs` do stream, sem renovar).
    ab.mandar(frame(2, jpegCom("aba-t1")));
    await new Promise((r) => setTimeout(r, 50));
    mudar({ abas: [aba("t1", false), aba("t2", true)] });
    web.json({ t: "ack", v: 1, streamId, seq: 1 });
    await new Promise((r) => setTimeout(r, 100));
    expect(web.bin).toHaveLength(1);
    // O da aba de agora passa.
    ab.mandar(frame(3, jpegCom("aba-t2")));
    await ate(() => web.bin.length === 2);
    expect(Buffer.from(web.bin[1]!.jpeg).toString("base64")).toBe(jpegCom("aba-t2"));
    web.ws.close();
  });

  it("latest-frame-wins com teto de taxa: o mais novo que chega antes do intervalo sai adiado, não se perde numa página parada", async () => {
    const { ab, host } = await montar({ intervaloQuadroMs: 500 });
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    web.json({ t: "ack", v: 1, streamId, seq: 1 });
    // Chega logo depois do 1 (dentro do intervalo) e a página para: nenhum outro quadro vem.
    ab.mandar(frame(2, jpegCom("ultimo")));
    // QA: o teto vale também no v1 (o ACK não fura o intervalo de 10 quadros por segundo).
    await new Promise((r) => setTimeout(r, 150));
    expect(web.bin).toHaveLength(1);
    await ate(() => web.bin.length === 2, 2_000);
    expect(web.bin[1]!.seq).toBe(2);
    expect(Buffer.from(web.bin[1]!.jpeg).toString("base64")).toBe(jpegCom("ultimo"));
    web.ws.close();
  });

  it("controle fora da forma (versão, tipos, seq negativo) não vira nada nem entrada", async () => {
    const { ab, host, antes } = await montar();
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1);
    for (const m of [{ t: "resume", v: 2, streamId: null, seq: 0 }, { t: "resume", v: 1, streamId: 7, seq: 0 }, { t: "resume", v: 1, streamId: null, seq: -1 }, { t: "heartbeat", v: 1, em: "x" }, { t: "ack", v: 1, seq: 1 }]) web.ws.send(JSON.stringify(m));
    await new Promise((r) => setTimeout(r, 100));
    expect(web.msgs.filter((m) => m.t === "stream" || m.t === "heartbeat")).toHaveLength(0);
    expect(antes).toHaveLength(0);
    web.ws.close();
  });
});

/** QA (XUM-62, mutantes): o que os testes acima deixavam passar no resume, no quadro guardado, na prova de vida e no isolamento. */
describe("XUM-62 (QA): retomada, guardado, prova de vida, fila e isolamento", () => {
  const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("resume com o mesmo id e o seq adiante do servidor não é retomada (senão a tela congela até o seq alcançar)", async () => {
    const { ab, host } = await montar();
    const a = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(a, "stream").length === 1);
    const streamId = controle(a, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    await ate(() => a.bin.length === 1);
    a.ws.close();
    await ate(() => ab.abertas() === 0);
    const b = await abrirWebV1(host, { streamId, seq: 99 });
    await ate(() => controle(b, "stream").length === 1 && ab.abertas() === 1);
    expect(controle(b, "stream")[0]).toMatchObject({ streamId, seq: 1, resumed: false });
    ab.mandar(frame(2));
    await ate(() => b.bin.length === 1);
    expect(b.bin[0]!.seq).toBe(2);
    b.ws.close();
  });

  it("retomada com outra aba assistindo (o guardado ainda vale): não repete o quadro que a web já tem; o próximo vem", async () => {
    const { ab, host, vivo } = await montar();
    const a = await abrirWebV1(host);
    const b = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(b, "stream").length === 1);
    const streamId = controle(b, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    await ate(() => a.bin.length === 1 && b.bin.length === 1);
    b.ws.terminate();
    await ate(() => vivo.abertos()[0]?.espectadores === 1);
    const b2 = await abrirWebV1(host, { streamId, seq: 1 });
    await ate(() => controle(b2, "stream").length === 1);
    expect(controle(b2, "stream")[0]).toMatchObject({ streamId, seq: 1, resumed: true });
    await espera(100);
    expect(b2.bin).toHaveLength(0);
    ab.mandar(frame(2));
    await ate(() => b2.bin.length === 1);
    expect(b2.bin[0]!.seq).toBe(2);
    a.ws.close();
    b2.ws.close();
  });

  it("o quadro guardado à espera do ACK não sai depois do renovar nem de um segredo que já saiu (NOD-507: nada de antes)", async () => {
    const { ab, host, vivo, mudar } = await montar();
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    const ack = (seq: number) => web.json({ t: "ack", v: 1, streamId, seq });
    ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    // Renovar (a web soltou o quadro: pedido aberto, painel reaberto): o 2 guardado é de antes.
    ab.mandar(frame(2, jpegCom("antes-do-renovar")));
    await espera(50);
    const conexoes = ab.urls.length;
    vivo.renovar(ESCOPO, BOT);
    await ate(() => ab.urls.length === conexoes + 1 && ab.abertas() === 1);
    ack(1);
    await espera(100);
    expect(web.bin).toHaveLength(1);
    ab.mandar(frame(3, jpegCom("depois-do-renovar")));
    await ate(() => web.bin.length === 2);
    expect(web.bin[1]!.seq).toBe(3);
    // Segredo que entra e sai com o 4 guardado: o 4 é da página de antes do segredo e não sai no ACK.
    ab.mandar(frame(4, jpegCom("antes-do-segredo")));
    await espera(50);
    mudar({ segredoNaPagina: true });
    mudar({ segredoNaPagina: false });
    await ate(() => ab.urls.length === conexoes + 2 && ab.abertas() === 1);
    ack(3);
    await espera(100);
    expect(web.bin).toHaveLength(2);
    ab.mandar(frame(5, jpegCom("depois-do-segredo")));
    await ate(() => web.bin.length === 3);
    expect(Buffer.from(web.bin[2]!.jpeg).toString("base64")).toBe(jpegCom("depois-do-segredo"));
    web.ws.close();
  });

  it("o ACK também prova vida: quem confirma os quadros e não devolve o heartbeat segue aberto além do prazo", async () => {
    const { ab, host } = await montar({ heartbeatMs: 40, prazoHeartbeatMs: 150 });
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    web.ws.on("message", (_d, binario) => { if (binario) web.json({ t: "ack", v: 1, streamId, seq: web.bin.at(-1)!.seq }); });
    for (let i = 1; i <= 15; i++) { ab.mandar(frame(i)); await espera(30); }
    expect(web.ws.readyState).toBe(WebSocket.OPEN);
    expect(web.bin.length).toBeGreaterThan(5);
    web.ws.close();
  });

  it("isolamento: outra pessoa ou outro tenant com o mesmo bot têm outro stream; o id alheio não retoma nem traz o quadro guardado", async () => {
    const { ab, host } = await montar();
    const a = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(a, "stream").length === 1);
    const streamId = controle(a, "stream")[0]!.streamId as string;
    ab.mandar(frame(1));
    await ate(() => a.bin.length === 1);
    // O 2 fica guardado à espera do ACK da dona.
    ab.mandar(frame(2, jpegCom("da-dona")));
    await espera(50);
    for (const escopo of [{ ...ESCOPO, pessoaId: "00000000-0000-4000-8000-0000000000b2" }, { ...ESCOPO, tenantId: "00000000-0000-4000-8000-0000000000a2" }]) {
      const outra = await abrirWebV1(host, { streamId, seq: 0 }, escopo);
      await ate(() => controle(outra, "stream").length === 1);
      expect(controle(outra, "stream")[0]).toMatchObject({ resumed: false, seq: 0 });
      expect(controle(outra, "stream")[0]!.streamId).not.toBe(streamId);
      await espera(100);
      expect(outra.bin).toHaveLength(0);
      outra.ws.close();
    }
    a.ws.close();
  });

  it("v1 com a fila do socket cheia: nada empilha; quando esvazia, sai só o mais novo (latest-frame-wins)", async () => {
    const portao: PortaoDoVivo = { conferirDona: async () => {}, vistaDe: () => vistaBase(), portaDoStream: async () => 1, doStream: () => {}, antesDaEntrada: async () => {} };
    const doStream: ((t: string) => void)[] = [];
    const vivo = criarVivoNavegador({ portao, intervaloQuadroMs: 0, conectar: async () => ({ enviar: () => {}, fechar: () => {}, aoMensagem: (fn) => { doStream.push(fn); }, aoFechar: () => {} }) });
    let fila = 2 * 1024 * 1024;
    const bin: QuadroBinarioNavegador[] = [];
    const json: Record<string, unknown>[] = [];
    const ouvintes: ((m: { texto: string } | { binario: Uint8Array }) => void)[] = [];
    vivo.web(ESCOPO, BOT, {
      enviarJson: (m) => json.push(m as Record<string, unknown>),
      enviarBinario: (d) => { const q = lerQuadroBinario(d); if (q) bin.push(q); },
      fechar: () => {}, aoMensagem: (fn) => { ouvintes.push(fn); }, aoFechar: () => {}, pendente: () => fila,
    });
    ouvintes[0]!({ texto: JSON.stringify({ t: "resume", v: 1, streamId: null, seq: 0 }) });
    await ate(() => doStream.length === 1 && json.some((m) => m.t === "stream"));
    doStream[0]!(JSON.stringify(frame(1)));
    doStream[0]!(JSON.stringify(frame(2, jpegCom("mais-novo"))));
    await espera(250);
    expect(bin).toHaveLength(0);
    fila = 0;
    await ate(() => bin.length === 1);
    expect(bin[0]!.seq).toBe(2);
    await espera(150);
    expect(bin).toHaveLength(1);
    vivo.fechar();
  });
});

/**
 * XUM-63: a entrada vale para o quadro que a pessoa viu. A web v1 manda `quadro: {streamId, seq}` em cada clique, rolagem e
 * tecla; o servidor só executa se aquela tela ainda é a de agora e, se não, responde `entrada_recusada`.
 */
describe("XUM-63: entrada vinculada ao quadro exibido", () => {
  const ABA_A = { id: "a", titulo: "A", url: "https://a.example/", ativa: true, carregando: false, inseguro: false };
  const ABA_B = { id: "b", titulo: "B", url: "https://b.example/", ativa: true, carregando: false, inseguro: false };
  const clique = (quadro: unknown, evento = "mousePressed") => ({ t: "mouse", evento, x: 10, y: 20, botao: "left", cliques: 1, quadro });
  const mouses = (ab: { recebidas: Record<string, unknown>[] }) => ab.recebidas.filter((m) => m.type === "input_mouse");

  /** A web do XUM-63: o `resume` diz que a entrada leva o quadro (a do XUM-62 não diz e não manda). */
  const RESUME_COM_QUADRO = { streamId: null, seq: 0, entradaComQuadro: true } as const;

  async function preparar() {
    let t = 1_000_000;
    const m = await montar({ agora: () => t });
    m.mudar({ controle: "pessoa", abas: [ABA_A] });
    const web = await abrirWebV1(m.host, RESUME_COM_QUADRO);
    await ate(() => m.ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    const passar = (ms: number) => { t += ms; };
    /** Manda o quadro `seq` da fonte e espera ele chegar à web (e o ACK dela). */
    const quadroNaWeb = async (seq: number) => {
      m.ab.mandar(frame(seq, jpegCom(`q${seq}`)));
      await ate(() => web.bin.some((q) => q.seq === seq));
      web.json({ t: "ack", v: 1, streamId, seq });
    };
    return { ...m, web, streamId, passar, quadroNaWeb };
  }

  it("clique no quadro que está na tela vai ao site", async () => {
    const { ab, web, streamId, quadroNaWeb } = await preparar();
    await quadroNaWeb(1);
    web.json(clique({ streamId, seq: 1 }));
    web.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    await ate(() => mouses(ab).length === 2);
    expect(controle(web, "entrada_recusada")).toHaveLength(0);
    web.ws.close();
  });

  it("reprodução: a aba mudou depois do quadro que a pessoa viu; o clique não vai ao site e a web é avisada", async () => {
    const { ab, web, streamId, quadroNaWeb, mudar, antes } = await preparar();
    await quadroNaWeb(1);
    mudar({ abas: [ABA_B] });
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(controle(web, "entrada_recusada")[0]).toMatchObject({ v: 1, motivo: "outra_tela" });
    await new Promise((r) => setTimeout(r, 50));
    expect(mouses(ab)).toHaveLength(0);
    // QA (XUM-63): nem a gravação o vê (senão o roteiro ganhava um "Clicou em …" que nunca aconteceu no site).
    expect(antes).toHaveLength(0);
    web.ws.close();
  });

  it("QA: outro lugar ou o Chrome desligado depois do quadro visto também recusam (a chave da vista inteira, não só a aba)", async () => {
    const { web, streamId, quadroNaWeb, mudar, passar } = await preparar();
    await quadroNaWeb(1);
    mudar({ lugar: { tipo: "maquina", maquinaId: "00000000-0000-4000-8000-0000000000aa", nome: "vm-sp" } });
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(controle(web, "entrada_recusada")[0]).toMatchObject({ motivo: "outra_tela" });
    mudar({ lugar: { tipo: "nod" }, estado: "pausa" });
    passar(1_000);
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 2);
    expect(controle(web, "entrada_recusada")[1]).toMatchObject({ motivo: "outra_tela" });
    web.ws.close();
  });

  it("QA: o quadro que chegou ao servidor mas ainda não foi mandado (ACK pendente) conta como nunca exibido", async () => {
    const { ab, web, streamId, quadroNaWeb } = await preparar();
    await quadroNaWeb(1);
    ab.mandar(frame(2, jpegCom("q2")));
    await ate(() => web.bin.some((q) => q.seq === 2));
    // Sem o ACK do 2, o 3 fica guardado no servidor: a web não pode ter visto o 3.
    ab.mandar(frame(3, jpegCom("q3")));
    await new Promise((r) => setTimeout(r, 50));
    web.json(clique({ streamId, seq: 3 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(controle(web, "entrada_recusada")[0]).toMatchObject({ motivo: "nao_exibido" });
    expect(mouses(ab)).toHaveLength(0);
    web.ws.close();
  });

  it("QA: mover ou soltar sem nada apertado numa tela velha cai calado, sem aviso (só o aperto avisa)", async () => {
    const { ab, web, streamId, quadroNaWeb, mudar, passar } = await preparar();
    await quadroNaWeb(1);
    mudar({ abas: [ABA_B] });
    web.json({ t: "mouse", evento: "mouseMoved", x: 30, y: 40, quadro: { streamId, seq: 1 } });
    await new Promise((r) => setTimeout(r, 50));
    passar(5_000);
    web.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    await new Promise((r) => setTimeout(r, 50));
    expect(controle(web, "entrada_recusada")).toHaveLength(0);
    expect(mouses(ab)).toHaveLength(0);
    passar(5_000);
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(mouses(ab)).toHaveLength(0);
    web.ws.close();
  });

  it("QA: soltar o botão direito apertado também passa numa tela velha (o lembrado é o botão de verdade)", async () => {
    const { ab, web, streamId, quadroNaWeb, mudar } = await preparar();
    await quadroNaWeb(1);
    web.json({ ...clique({ streamId, seq: 1 }), botao: "right" });
    await ate(() => mouses(ab).length === 1);
    mudar({ abas: [ABA_B] });
    web.json({ ...clique({ streamId, seq: 1 }, "mouseReleased"), botao: "right" });
    await ate(() => mouses(ab).length === 2);
    expect(mouses(ab)[1]).toMatchObject({ eventType: "mouseReleased", button: "right" });
    // O esquerdo nunca foi apertado: o soltar dele na tela velha não passa.
    web.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    await new Promise((r) => setTimeout(r, 50));
    expect(mouses(ab)).toHaveLength(2);
    web.ws.close();
  });

  it("QA: a web que caiu e retomou o mesmo stream numa página parada clica no quadro que ficou na tela", async () => {
    const { ab, web, streamId, quadroNaWeb, host } = await preparar();
    await quadroNaWeb(1);
    web.ws.close();
    await ate(() => ab.abertas() === 0);
    const web2 = await abrirWebV1(host, { streamId, seq: 1, entradaComQuadro: true });
    await ate(() => ab.abertas() === 1 && controle(web2, "stream").length === 1);
    expect(controle(web2, "stream")[0]).toMatchObject({ streamId, resumed: true });
    web2.json(clique({ streamId, seq: 1 }));
    web2.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    await ate(() => mouses(ab).length === 2);
    expect(controle(web2, "entrada_recusada")).toHaveLength(0);
    web2.ws.close();
  });

  it("um quadro mais novo chegou há mais de 1,5 s e a pessoa clicou no de antes: recusado; dentro da tolerância, passa", async () => {
    const { ab, web, streamId, quadroNaWeb, passar } = await preparar();
    await quadroNaWeb(1);
    await quadroNaWeb(2);
    // A página anima: a pessoa ainda via o 1 quando clicou, 1,4 s depois do 2 chegar. Passa.
    passar(1_400);
    web.json(clique({ streamId, seq: 1 }));
    web.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    await ate(() => mouses(ab).length === 2);
    // 1,6 s depois do 2: a tela que ela viu já tinha mudado.
    passar(200);
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(controle(web, "entrada_recusada")[0]).toMatchObject({ motivo: "tela_mudou" });
    expect(mouses(ab)).toHaveLength(2);
    // No quadro novo, passa.
    web.json(clique({ streamId, seq: 2 }));
    await ate(() => mouses(ab).length === 3);
    web.ws.close();
  });

  it("sem quadro, de outro stream ou de um quadro que o servidor nunca mandou: recusado", async () => {
    const { ab, web, streamId, quadroNaWeb, passar } = await preparar();
    await quadroNaWeb(1);
    for (const [quadro, motivo] of [[null, "sem_quadro"], [{ streamId: "00000000-0000-4000-8000-000000000000", seq: 1 }, "outro_stream"], [{ streamId, seq: 7 }, "nao_exibido"]] as const) {
      const antes = controle(web, "entrada_recusada").length;
      web.json(clique(quadro));
      await ate(() => controle(web, "entrada_recusada").length === antes + 1);
      expect(controle(web, "entrada_recusada").at(-1)).toMatchObject({ motivo });
      passar(1_000);
    }
    // Tecla e rolagem também.
    web.json({ t: "tecla", evento: "char", texto: "oi", quadro: null });
    web.json({ t: "mouse", evento: "mouseWheel", x: 1, y: 1, dx: 0, dy: 100, quadro: { streamId, seq: 9 } });
    await new Promise((r) => setTimeout(r, 80));
    expect(mouses(ab)).toHaveLength(0);
    expect(ab.relay).toHaveLength(0);
    web.ws.close();
  });

  it("confere na hora de executar: o que esperava na fila quando a aba mudou não vai", async () => {
    let soltar: () => void = () => {};
    const segura = new Promise<void>((r) => { soltar = r; });
    const m = await montar({ antesDaEntrada: (e) => (e.t === "mouse" ? segura : Promise.resolve()) });
    m.mudar({ controle: "pessoa", abas: [ABA_A] });
    const web = await abrirWebV1(m.host, RESUME_COM_QUADRO);
    await ate(() => m.ab.abertas() === 1 && controle(web, "stream").length === 1);
    const streamId = controle(web, "stream")[0]!.streamId as string;
    m.ab.mandar(frame(1));
    await ate(() => web.bin.length === 1);
    // O clique passa na conferência e fica preso na gravação (no Mac, o `descreverElemento` é uma ida à fila do app); a
    // tecla atrás dele espera na fila e a aba muda nesse meio. Revisão: nem o clique vai (conferido de novo depois da
    // gravação, já na hora de ir ao site), nem a tecla.
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => m.antes.length === 1);
    web.json({ t: "tecla", evento: "char", texto: "a", quadro: { streamId, seq: 1 } });
    await new Promise((r) => setTimeout(r, 30));
    m.mudar({ abas: [ABA_B] });
    soltar();
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(controle(web, "entrada_recusada")[0]).toMatchObject({ motivo: "outra_tela" });
    // O aperto não foi: o soltar dele na tela velha cai calado (nada de soltar sem aperto no site).
    web.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    await new Promise((r) => setTimeout(r, 50));
    expect(mouses(m.ab)).toHaveLength(0);
    expect(m.ab.relay).toHaveLength(0);
    web.ws.close();
  });

  it("a web do XUM-62 (resume sem `entradaComQuadro`, entrada sem quadro) segue sem a conferência: o clique vai", async () => {
    const { ab, host, mudar } = await montar();
    mudar({ controle: "pessoa", abas: [ABA_A] });
    const web = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(web, "stream").length === 1);
    web.json({ t: "mouse", evento: "mousePressed", x: 1, y: 1, botao: "left", cliques: 1 });
    web.json({ t: "tecla", evento: "char", texto: "a" });
    await ate(() => mouses(ab).length === 1 && ab.relay.length === 1);
    expect(controle(web, "entrada_recusada")).toHaveLength(0);
    web.ws.close();
  });

  it("soltar o botão apertado e arrastar com ele passam mesmo com a tela velha (nada fica preso); soltar tecla também", async () => {
    const { ab, web, streamId, quadroNaWeb, mudar } = await preparar();
    await quadroNaWeb(1);
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => mouses(ab).length === 1);
    mudar({ abas: [ABA_B] });
    web.json({ t: "mouse", evento: "mouseMoved", x: 30, y: 40, quadro: { streamId, seq: 1 } });
    web.json(clique({ streamId, seq: 1 }, "mouseReleased"));
    web.json({ t: "tecla", evento: "keyUp", tecla: "a", codigo: "KeyA", quadro: { streamId, seq: 1 } });
    await ate(() => mouses(ab).length === 3 && ab.recebidas.some((m) => m.type === "input_keyboard"));
    expect(mouses(ab).map((m) => m.eventType)).toEqual(["mousePressed", "mouseMoved", "mouseReleased"]);
    // Depois de solto, o movimento na tela velha cai calado (sem aviso) e um novo aperto é recusado com aviso.
    web.json({ t: "mouse", evento: "mouseMoved", x: 31, y: 41, quadro: { streamId, seq: 1 } });
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    expect(mouses(ab)).toHaveLength(3);
    web.ws.close();
  });

  it("o aviso sai no máximo uma vez por segundo; o quadro mais novo segue o ACK (um em voo, XUM-62)", async () => {
    const { ab, web, streamId, quadroNaWeb, passar } = await preparar();
    await quadroNaWeb(1);
    ab.mandar(frame(2, jpegCom("q2")));
    await ate(() => web.bin.some((q) => q.seq === 2));
    // A web recebeu o 2 mas ainda mostra o 1 (sem ACK do 2); o 3 chega e fica guardado esperando o ACK.
    ab.mandar(frame(3, jpegCom("q3")));
    passar(2_000);
    for (let i = 0; i < 5; i++) web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 1);
    web.json({ t: "ack", v: 1, streamId, seq: 2 });
    await ate(() => web.bin.some((q) => q.seq === 3));
    await new Promise((r) => setTimeout(r, 50));
    expect(controle(web, "entrada_recusada")).toHaveLength(1);
    passar(1_000);
    web.json(clique({ streamId, seq: 1 }));
    await ate(() => controle(web, "entrada_recusada").length === 2);
    expect(mouses(ab)).toHaveLength(0);
    web.ws.close();
  });

  it("o cliente de hoje (sem resume, sem quadro) segue como antes: o clique vai", async () => {
    const { ab, host, mudar } = await montar();
    mudar({ controle: "pessoa" });
    const web = await abrirWeb(host);
    await ate(() => ab.abertas() === 1);
    web.ws.send(JSON.stringify({ t: "mouse", evento: "mousePressed", x: 1, y: 1, botao: "left", cliques: 1 }));
    await ate(() => mouses(ab).length === 1);
    expect(controle(web, "entrada_recusada")).toHaveLength(0);
    web.ws.close();
  });
});

/** XUM-70: a retomada, o recomeço e a queda por falta de heartbeat vão à telemetria da sessão (sem seq nem id do stream). */
describe("telemetria do canal ao vivo (XUM-70)", () => {
  it("resume com o mesmo stream conta como retomou; sem id, recomecou", async () => {
    const eventos: { agenteId: string; e: Record<string, unknown> }[] = [];
    const { ab, host } = await montar({ heartbeatMs: 60, prazoHeartbeatMs: 5_000, telemetria: { registrar: (agenteId, e) => { eventos.push({ agenteId, e }); } } });
    const a = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(a, "stream").length === 1);
    const streamId = controle(a, "stream")[0]!.streamId as string;
    a.ws.terminate();
    await ate(() => ab.abertas() === 0);
    const b = await abrirWebV1(host, { streamId, seq: 0 });
    await ate(() => controle(b, "stream").length === 1);
    expect(eventos.map((x) => x.e)).toEqual([{ tipo: "stream", evento: "recomecou" }, { tipo: "stream", evento: "retomou" }]);
    expect(eventos.every((x) => x.agenteId === BOT)).toBe(true);
    b.ws.close();
  });

  it("revisão XUM-70: telemetria que lança não tira o heartbeat nem o quadro do canal que acabou de abrir", async () => {
    const { ab, host } = await montar({ heartbeatMs: 40, prazoHeartbeatMs: 5_000, telemetria: { registrar: () => { throw new Error("telemetria quebrada"); } } });
    const a = await abrirWebV1(host);
    await ate(() => ab.abertas() === 1 && controle(a, "stream").length === 1);
    await ate(() => controle(a, "heartbeat").length >= 2);
    a.ws.close();
  });

  it("a web calada além do prazo fecha 1011 e registra caiu_sem_heartbeat", async () => {
    const eventos: Record<string, unknown>[] = [];
    const { host } = await montar({ heartbeatMs: 40, prazoHeartbeatMs: 120, telemetria: { registrar: (_a, e) => { eventos.push(e); } } });
    const calada = await abrirWebV1(host);
    expect(await calada.fechou).toMatchObject({ codigo: 1011, motivo: "heartbeat" });
    expect(eventos).toContainEqual({ tipo: "stream", evento: "caiu_sem_heartbeat" });
  });
});
