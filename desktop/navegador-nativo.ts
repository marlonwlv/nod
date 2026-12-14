import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { basename, join } from "node:path";
import { BrowserWindow, WebContentsView, session as sessoes, type DownloadItem, type Session, type WebContents } from "electron";
import { WebSocketServer, type WebSocket } from "ws";
import type { CookieNavegador } from "../src/contracts/navegador-maquina.ts";
import type { EventoVistaNativa, PedidoVistaNativa, RespostaVistaNativa, RetanguloNativo } from "../src/contracts/navegador-nativo.ts";
import type { NavegadorNativoDoMotor, SessaoNavegador } from "../src/adapters/navegador/motor-agent-browser.ts";
import { log } from "../src/obs/log.ts";
import { agenteSemElectron, criarRelayCdp, destinoPermitido, proxyDosArgs, type AbaDoRelay, type RelayCdp } from "./navegador-nativo-relay.ts";

/**
 * ADR-209 (definido em 2026-12-14): o navegador do bot dentro do app. Cada aba do bot é uma `WebContentsView` (a página
 * de verdade, não uma imagem), com a sessão própria do bot (cookies e logins dele, nunca os do app nem os de outro bot).
 * O agent-browser de sempre a dirige pelo relay (navegador-nativo-relay.ts), que fala com o depurador de cada aba; a
 * janela do nod só decide ONDE a aba aparece (`colocar`, pedido pela página do bot).
 *
 * Referências lidas: o T3 Code (código aberto: `<webview>` + `webContents.debugger` + CdpRelay para o Playwright) e o app
 * do Claude 19.9903.1 (REA sobre o pacote instalado: `WebContentsView` + depurador, emulação de foco, entrada da pessoa
 * conferida em `before-input-event`/`before-mouse-event`). Nenhum dos dois abre `--remote-debugging-port`, e o nod também
 * não: a porta exporia a própria janela do app a qualquer processo.
 *
 * Guardada (a vista fechada, a janela do nod fechada, outra coisa por cima), a aba mora numa janela oculta e o bot segue
 * trabalhando nela (medido em 2026-12-14, Electron 43.7.1, macOS: abrir, ler, clicar e fotografar funcionam na oculta).
 */

/** definido em 2026-12-14: o viewport de uma aba antes de o servidor pedir um tamanho (o mesmo padrão do Chrome sem janela). */
const VIEWPORT_PADRAO = { width: 1280, height: 800 } as const;
/** definido em 2026-12-14: um toque avisado por segundo basta para a dica "Assumir para mexer". */
const TOQUE_A_CADA_MS = 1_000;
const COR_APROVACAO = { r: 36, g: 107, b: 253, a: 0.18 };
const BORDA_APROVACAO = { r: 36, g: 107, b: 253, a: 1 };
const COR_PASSO = { r: 34, g: 160, b: 90, a: 0.12 };
const BORDA_PASSO = { r: 34, g: 160, b: 90, a: 0.9 };

type Aba = {
  id: string;
  view: WebContentsView;
  wc: WebContents;
  abridor: string | null;
  /** O `Emulation.setDeviceMetricsOverride` que o bot pediu (sem a escala); null = nenhum. */
  metricas: Record<string, unknown> | null;
  escala: number;
  relay: AbaDoRelay;
};

type Casa = {
  chave: string;
  agenteId: string;
  ficha: string;
  sessao: Session;
  abas: Map<string, Aba>;
  ativa: string | null;
  socket: WebSocket | null;
  relay: RelayCdp | null;
  downloads: { pasta: string | null; nomear: boolean };
  /** O download que o bot pediu (um por vez): o próximo arquivo das abas dele vai para `caminho`. */
  esperaDownload: { caminho: string; ok: (bytes: number) => void; falhar: (e: Error) => void; item: DownloadItem | null } | null;
  /** Onde a página do nod pediu a view (null = guardada). */
  vista: { retangulo: RetanguloNativo; controle: boolean } | null;
  destaque: string;
  proxy: string;
  /** Cliques do bot em voo: o `before-mouse-event` deles passa mesmo sem a pessoa no controle. */
  mouseDoBot: number;
  /** A pessoa já recebeu o foco no site nesta vez que assumiu (não rouba o foco de volta a cada retângulo). */
  focoDado: boolean;
  ultimoToque: number;
  usoEm: number;
};

export type OpcoesNavegadorNativo = {
  /** A janela web do nod (null = fechada ou na tela de conexão): só nela a view aparece. */
  janela: () => BrowserWindow | null;
  avisar: (evento: EventoVistaNativa) => void;
  nomeDoApp: string;
  agora?: () => number;
};

export type NavegadorNativoDoApp = {
  motor: NavegadorNativoDoMotor;
  colocar(pedido: PedidoVistaNativa): RespostaVistaNativa;
  /** A janela do nod vai fechar (ou trocar de conta): todas as views voltam para a oculta. */
  guardarTudo(): void;
  parar(): void;
};

const chaveDe = (s: Pick<SessaoNavegador, "agenteId" | "perfil">): string => (s.perfil === "incognito" ? `${s.agenteId}:i` : s.agenteId);

export function criarNavegadorNativo(o: OpcoesNavegadorNativo): NavegadorNativoDoApp {
  const agora = o.agora ?? (() => Date.now());
  const segredo = randomBytes(32).toString("base64url");
  const casas = new Map<string, Casa>();
  const porFicha = new Map<string, Casa>();
  let servidor: Promise<{ porta: number; wss: WebSocketServer }> | null = null;
  let garagem: BrowserWindow | null = null;
  let proximaAba = 0;
  let incognitos = 0;
  const agente = agenteSemElectron(sessoes.defaultSession.getUserAgent(), o.nomeDoApp);

  function aGaragem(): BrowserWindow {
    if (garagem && !garagem.isDestroyed()) return garagem;
    garagem = new BrowserWindow({ show: false, width: 1440, height: 2400, skipTaskbar: true, focusable: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    return garagem;
  }

  function autorizado(req: IncomingMessage): Casa | null {
    // Uma página (inclusive a do site que o bot abriu) manda `Origin` em todo WebSocket; o agent-browser, nunca.
    if (req.headers.origin !== undefined) return null;
    const endereco = req.socket.remoteAddress ?? "";
    if (endereco !== "127.0.0.1" && endereco !== "::1" && endereco !== "::ffff:127.0.0.1") return null;
    const dado = Buffer.from(String(req.headers.authorization ?? ""));
    const esperado = Buffer.from(`Bearer ${segredo}`);
    if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) return null;
    return porFicha.get((req.url ?? "").replace(/^\//u, "").replace(/\/$/u, "")) ?? null;
  }

  function oServidor(): Promise<{ porta: number; wss: WebSocketServer }> {
    servidor ??= new Promise((ok, falha) => {
      const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, maxPayload: 256 * 1024 * 1024, verifyClient: ({ req }: { req: IncomingMessage }) => autorizado(req) !== null });
      wss.once("error", falha);
      wss.once("listening", () => { const a = wss.address(); if (typeof a === "object" && a) ok({ porta: a.port, wss }); else falha(new Error("sem porta")); });
      wss.on("connection", (ws, req) => { const casa = autorizado(req); if (casa) conectar(casa, ws); else ws.close(); });
    });
    servidor.catch(() => { servidor = null; });
    return servidor;
  }

  function prepararSessao(ses: Session): void {
    ses.setUserAgent(agente, "pt-BR,pt");
    ses.setSpellCheckerEnabled(false);
    // O site do bot não ganha câmera, microfone, lugar, avisos nem aparelho nenhum: o Chrome sem janela também não dava.
    ses.setPermissionRequestHandler((_wc, permissao, responder) => responder(permissao === "clipboard-sanitized-write"));
    ses.setPermissionCheckHandler((_wc, permissao) => permissao === "clipboard-sanitized-write");
    ses.setDevicePermissionHandler(() => false);
    ses.on("will-download", (evento, item, wc) => {
      const casa = [...casas.values()].find((c) => c.sessao === ses);
      const aba = casa && wc ? [...casa.abas.values()].find((a) => a.wc === wc) : undefined;
      const espera = casa?.esperaDownload;
      if (casa && espera && !espera.item) {
        espera.item = item;
        item.setSavePath(espera.caminho);
        item.once("done", (_e, estado) => {
          if (casa.esperaDownload === espera) casa.esperaDownload = null;
          if (estado === "completed") espera.ok(item.getReceivedBytes()); else espera.falhar(new Error("o download foi interrompido"));
        });
        return;
      }
      if (!casa || !aba || !casa.downloads.pasta) { evento.preventDefault(); return; }
      const guid = randomUUID();
      item.setSavePath(join(casa.downloads.pasta, casa.downloads.nomear ? guid : basename(item.getFilename()) || guid));
      casa.relay?.download({ fase: "inicio", aba: aba.id, guid, url: item.getURL(), nome: item.getFilename() });
      const progresso = (estado: "inProgress" | "completed" | "canceled") => casa.relay?.download({ fase: "progresso", aba: aba.id, guid, total: item.getTotalBytes(), recebido: item.getReceivedBytes(), estado });
      item.on("updated", () => progresso("inProgress"));
      item.once("done", (_e, estado) => progresso(estado === "completed" ? "completed" : "canceled"));
    });
  }

  function aCasa(s: Pick<SessaoNavegador, "agenteId" | "perfil">): Casa {
    const chave = chaveDe(s);
    const pronta = casas.get(chave);
    if (pronta) return pronta;
    // O incógnito não tem `persist:`: nada vai ao disco, e fechar o navegador o esquece (XUM-66).
    const sessao = s.perfil === "incognito" ? sessoes.fromPartition(`nod-navegador-i-${s.agenteId}-${++incognitos}`) : sessoes.fromPartition(`persist:nod-navegador-${s.agenteId}`);
    prepararSessao(sessao);
    const casa: Casa = { chave, agenteId: s.agenteId, ficha: randomBytes(16).toString("hex"), sessao, abas: new Map(), ativa: null, socket: null, relay: null, downloads: { pasta: null, nomear: false }, esperaDownload: null, vista: null, destaque: "", proxy: "", mouseDoBot: 0, focoDado: false, ultimoToque: 0, usoEm: agora() };
    casas.set(chave, casa);
    porFicha.set(casa.ficha, casa);
    return casa;
  }

  const viewportDa = (aba: Aba): { width: number; height: number } => {
    const m = aba.metricas;
    return m && typeof m.width === "number" && typeof m.height === "number" && m.width > 0 && m.height > 0 ? { width: m.width, height: m.height } : VIEWPORT_PADRAO;
  };

  /** A página manda CSS px; com o zoom da janela do nod (⌘+), um CSS px dela vale `zoom` px da janela. */
  const zoomDaJanela = (): number => { const j = o.janela(); return j && !j.isDestroyed() ? j.webContents.getZoomFactor() || 1 : 1; };
  const larguraNaJanela = (r: RetanguloNativo): number => r.w * zoomDaJanela();

  /** A aba na janela oculta, do tamanho do viewport dela, sem escala. */
  function guardarAba(aba: Aba): void {
    if (aba.wc.isDestroyed()) return;
    const v = viewportDa(aba);
    aGaragem().contentView.addChildView(aba.view);
    aba.view.setBounds({ x: 0, y: 0, width: Math.round(v.width), height: Math.round(v.height) });
    aba.wc.setAudioMuted(true);
    escalar(aba, 1);
  }

  function escalar(aba: Aba, escala: number): void {
    if (aba.escala === escala) return;
    aba.escala = escala;
    if (aba.metricas) void aba.wc.debugger.sendCommand("Emulation.setDeviceMetricsOverride", { ...aba.metricas, scale: escala, dontSetVisibleSize: true }).catch(() => undefined);
  }

  /** Põe a casa como a página pediu: a aba ativa na janela do nod (ou tudo guardado). */
  function arrumar(casa: Casa): boolean {
    const janela = o.janela();
    const ativa = casa.ativa ? casa.abas.get(casa.ativa) : undefined;
    const vista = janela && !janela.isDestroyed() ? casa.vista : null;
    for (const aba of casa.abas.values()) if (aba !== ativa || !vista) guardarAba(aba);
    if (!ativa || !vista || !janela || ativa.wc.isDestroyed()) return false;
    const zoom = zoomDaJanela();
    const r = { x: vista.retangulo.x * zoom, y: vista.retangulo.y * zoom, w: vista.retangulo.w * zoom, h: vista.retangulo.h * zoom };
    if (!janela.contentView.children.includes(ativa.view)) janela.contentView.addChildView(ativa.view);
    ativa.view.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) });
    ativa.wc.setAudioMuted(false);
    escalar(ativa, ativa.metricas ? r.w / viewportDa(ativa).width : 1);
    // Sem a pessoa no controle, o teclado dela fica na página do nod (o site não rouba o foco). Quando ela assume, o
    // foco vai para o site uma vez (na troca), para digitar sem precisar clicar antes.
    if (!vista.controle && ativa.wc.isFocused()) janela.webContents.focus();
    if (vista.controle && !casa.focoDado) ativa.wc.focus();
    casa.focoDado = vista.controle;
    return true;
  }

  function destacar(casa: Casa, pedido: PedidoVistaNativa): void {
    const ativa = casa.ativa ? casa.abas.get(casa.ativa) : undefined;
    const marca = pedido.destaque ? JSON.stringify(pedido.destaque) : "";
    if (!ativa || ativa.wc.isDestroyed() || marca === casa.destaque) return;
    casa.destaque = marca;
    const d = pedido.destaque;
    const enviar = (m: string, p: Record<string, unknown>) => ativa.wc.debugger.sendCommand(m, p);
    if (!d) { void enviar("Overlay.hideHighlight", {}).catch(() => undefined); return; }
    const c = d.caixa;
    // O realce é do depurador (como o do inspetor do Chrome): o site não o vê e ele não entra na leitura do bot.
    void enviar("DOM.enable", {}).then(() => enviar("Overlay.enable", {})).then(() => enviar("Overlay.highlightRect", {
      x: Math.round(c.x), y: Math.round(c.y), width: Math.round(c.w), height: Math.round(c.h),
      color: d.tipo === "aprovacao" ? COR_APROVACAO : COR_PASSO, outlineColor: d.tipo === "aprovacao" ? BORDA_APROVACAO : BORDA_PASSO,
    })).catch(() => undefined);
  }

  function tirarAba(casa: Casa, id: string): void {
    const aba = casa.abas.get(id);
    if (!aba) return;
    casa.abas.delete(id);
    casa.relay?.abaFechada(id);
    for (const w of [o.janela(), garagem]) { if (w && !w.isDestroyed()) { try { w.contentView.removeChildView(aba.view); } catch { /* não era filha desta janela */ } } }
    if (!aba.wc.isDestroyed()) { try { aba.wc.debugger.detach(); } catch { /* já solto */ } aba.wc.close({ waitForBeforeUnload: false }); }
    if (casa.ativa === id) {
      casa.ativa = [...casa.abas.keys()].at(-1) ?? null;
      arrumar(casa);
    }
    o.avisar({ agenteId: casa.agenteId, tipo: "mudou" });
  }

  function novaAba(casa: Casa, url: string, deFora?: { webContents: WebContents; abridor: string }): Aba {
    const view = new WebContentsView({
      ...(deFora ? { webContents: deFora.webContents } : {}),
      webPreferences: { session: casa.sessao, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, webviewTag: false, backgroundThrottling: false, focusOnNavigation: false, spellcheck: false },
    });
    const wc = view.webContents;
    const id = `nod-aba-${++proximaAba}`;
    view.setBackgroundColor("#ffffff");
    const aba: Aba = {
      id, view, wc, abridor: deFora?.abridor ?? null, metricas: null, escala: 1,
      relay: {
        id, abridor: deFora?.abridor ?? null,
        titulo: () => (wc.isDestroyed() ? "" : wc.getTitle()),
        url: () => (wc.isDestroyed() ? "" : wc.getURL()),
        enviar: async (metodo, params, sessaoFilha) => {
          const doBot = metodo.startsWith("Input.dispatchMouse") || metodo.startsWith("Input.synthesize") || metodo === "Input.dispatchDragEvent";
          if (doBot) casa.mouseDoBot++;
          try { return await wc.debugger.sendCommand(metodo, params, sessaoFilha); } finally { if (doBot) casa.mouseDoBot--; }
        },
      },
    };
    casa.abas.set(id, aba);
    casa.ativa ??= id;

    // ---- o que o site não pode ------------------------------------------------------------------------------------
    wc.setWindowOpenHandler(({ url: destino }) => {
      if (!destinoPermitido(destino, true)) return { action: "deny" };
      // A janela que o site abre vira aba do bot, com o `window.opener` de pé (o login por popup depende dele; XUM-65).
      return { action: "allow", createWindow: (opcoes) => {
        const filha = novaAba(casa, "", { webContents: (opcoes as { webContents: WebContents }).webContents, abridor: id });
        casa.relay?.abaCriada(filha.relay);
        casa.ativa = filha.id;
        arrumar(casa);
        o.avisar({ agenteId: casa.agenteId, tipo: "mudou" });
        return filha.wc;
      } };
    });
    const barrar = (evento: { preventDefault(): void }, destino: string, principal: boolean) => { if (!destinoPermitido(destino, principal)) evento.preventDefault(); };
    wc.on("will-frame-navigate", (e) => barrar(e, e.url, e.isMainFrame));
    wc.on("will-redirect", (e) => barrar(e, e.url, e.isMainFrame));
    wc.on("will-attach-webview", (e) => e.preventDefault());
    // O "tem certeza que quer sair?" do site não segura o bot numa página (sem isto o Electron fica nela, calado).
    wc.on("will-prevent-unload", (e) => e.preventDefault());
    wc.on("select-bluetooth-device", (e, _lista, responder) => { e.preventDefault(); responder(""); });
    wc.setIgnoreMenuShortcuts(true);

    // ---- a entrada da pessoa só passa com ela no controle (ADR-190, decisão 4) --------------------------------------
    wc.on("before-input-event", (e, tecla) => {
      if (!casa.vista?.controle) { e.preventDefault(); return; }
      if (tecla.type === "keyDown" && tecla.shift && (tecla.meta || tecla.control) && tecla.key.toLowerCase() === "a") { e.preventDefault(); o.avisar({ agenteId: casa.agenteId, tipo: "devolver" }); }
    });
    wc.on("before-mouse-event", (e, mouse) => {
      if (casa.vista?.controle || casa.mouseDoBot > 0) return;
      e.preventDefault();
      if (mouse.type !== "mouseDown" || agora() - casa.ultimoToque < TOQUE_A_CADA_MS) return;
      casa.ultimoToque = agora();
      o.avisar({ agenteId: casa.agenteId, tipo: "toque", x: mouse.x, y: mouse.y });
    });

    // ---- o depurador: o único caminho do bot até a página ----------------------------------------------------------
    try { wc.debugger.attach("1.3"); } catch (e) { log("aviso", "navegador_nativo_depurador", { erro: e instanceof Error ? e.name : "desconhecido" }); }
    wc.debugger.on("message", (_e, metodo, params, sessaoFilha) => casa.relay?.evento(id, metodo, params, sessaoFilha || undefined));
    wc.debugger.on("detach", () => { if (casa.abas.has(id) && wc.isDestroyed()) tirarAba(casa, id); });
    // medido no app do Claude (REA, 2026-12-14): com o foco emulado, a página guardada segue como se estivesse na frente.
    void wc.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);
    const mudou = () => casa.relay?.abaMudou(id);
    wc.on("page-title-updated", mudou);
    wc.on("did-navigate", mudou);
    wc.on("did-navigate-in-page", mudou);
    wc.once("destroyed", () => tirarAba(casa, id));
    wc.on("render-process-gone", () => tirarAba(casa, id));
    guardarAba(aba);
    if (!deFora) void wc.loadURL(destinoPermitido(url, true) ? url : "about:blank").catch(() => undefined);
    return aba;
  }

  function fecharCasa(casa: Casa): void {
    for (const id of [...casa.abas.keys()]) tirarAba(casa, id);
    casa.vista = null;
    casa.destaque = "";
  }

  function conectar(casa: Casa, ws: WebSocket): void {
    casa.socket?.close();
    casa.socket = ws;
    casa.usoEm = agora();
    const relay = criarRelayCdp({
      abas: () => [...casa.abas.values()].map((a) => a.relay),
      criar: async (url) => { const a = novaAba(casa, url); relay.abaCriada(a.relay); o.avisar({ agenteId: casa.agenteId, tipo: "mudou" }); return a.relay; },
      fechar: (id) => tirarAba(casa, id),
      ativar: (id) => { casa.usoEm = agora(); if (casa.ativa !== id && casa.abas.has(id)) { casa.ativa = id; casa.destaque = ""; arrumar(casa); } },
      metricas: (id, params) => {
        const aba = casa.abas.get(id);
        if (!aba) return params;
        aba.metricas = params ? Object.fromEntries(Object.entries(params).filter(([k]) => k !== "scale" && k !== "dontSetVisibleSize")) : null;
        const naJanela = casa.vista !== null && casa.ativa === id && o.janela() !== null;
        if (!naJanela) { const v = viewportDa(aba); aba.view.setBounds({ x: 0, y: 0, width: Math.round(v.width), height: Math.round(v.height) }); }
        aba.escala = naJanela && aba.metricas ? larguraNaJanela(casa.vista!.retangulo) / viewportDa(aba).width : 1;
        return aba.metricas ? { ...aba.metricas, scale: aba.escala, dontSetVisibleSize: true } : null;
      },
      escala: (id) => casa.abas.get(id)?.escala ?? 1,
      downloads: (pasta, nomear) => { casa.downloads = { pasta, nomear }; },
      produto: `Chrome/${process.versions.chrome}`,
      agente,
    }, (texto) => { if (ws.readyState === ws.OPEN) ws.send(texto); });
    casa.relay = relay;
    // O agent-browser espera achar uma aba (como no Chrome que ele mesmo sobe).
    if (casa.abas.size === 0) novaAba(casa, "about:blank");
    ws.on("message", (dados) => { casa.usoEm = agora(); relay.receber(String(dados)); });
    ws.on("close", () => {
      if (casa.socket !== ws) return;
      // O daemon do agent-browser saiu (a pausa de 10 min ou o `close`): as abas saem, os logins ficam na sessão do bot.
      casa.socket = null;
      casa.relay = null;
      fecharCasa(casa);
    });
    ws.on("error", () => ws.close());
    o.avisar({ agenteId: casa.agenteId, tipo: "mudou" });
  }

  /** A casa deste bot com abas abertas (a guardada ou a incógnita), a mexida por último. */
  const casaAberta = (agenteId: string): Casa | null => [...casas.values()].filter((c) => c.agenteId === agenteId && c.abas.size > 0).sort((a, b) => b.usoEm - a.usoEm)[0] ?? null;

  return {
    motor: {
      agente,
      async endereco(s, argsRede) {
        const { porta } = await oServidor();
        const casa = aCasa(s);
        const proxy = proxyDosArgs(argsRede);
        const marca = JSON.stringify(proxy);
        if (marca !== casa.proxy) {
          // XUM-56: o site do bot só sai pelo proxy da contenção (o mesmo do Chrome sem janela), inclusive o loopback.
          await casa.sessao.setProxy(proxy ? { mode: "fixed_servers", proxyRules: proxy.servidor, proxyBypassRules: proxy.excecoes } : { mode: "system" });
          casa.proxy = marca;
        }
        return { url: `ws://127.0.0.1:${porta}/${casa.ficha}`, cabecalhos: { Authorization: `Bearer ${segredo}` } };
      },
      async importarCookies(s, cookies: readonly CookieNavegador[]) {
        const ses = aCasa(s).sessao;
        let gravados = 0;
        for (const c of cookies) {
          const host = c.domain.replace(/^\./u, "");
          if (!host) continue;
          const mesmoSite = c.sameSite === "Strict" ? "strict" : c.sameSite === "None" ? "no_restriction" : "lax";
          await ses.cookies.set({ url: `http${c.secure ? "s" : ""}://${host}${c.path || "/"}`, name: c.name, value: c.value, ...(c.domain.startsWith(".") ? { domain: c.domain } : {}), path: c.path || "/", secure: c.secure, httpOnly: c.httpOnly, sameSite: mesmoSite, ...(c.expires > 0 ? { expirationDate: c.expires } : {}) }).then(() => { gravados++; }, () => undefined);
        }
        await ses.cookies.flushStore().catch(() => undefined);
        return gravados;
      },
      esperarDownload(s, caminho) {
        const casa = aCasa(s);
        casa.esperaDownload?.falhar(new Error("outro download começou"));
        let ok: (bytes: number) => void = () => undefined;
        let falhar: (e: Error) => void = () => undefined;
        const fim = new Promise<number>((resolver, rejeitar) => { ok = resolver; falhar = rejeitar; });
        const espera = { caminho, ok, falhar, item: null as DownloadItem | null };
        casa.esperaDownload = espera;
        return { fim, cancelar: () => { if (casa.esperaDownload === espera) casa.esperaDownload = null; espera.item?.cancel(); falhar(new Error("cancelado")); } };
      },
      async limparCache(s) { await aCasa(s).sessao.clearCache().catch(() => undefined); },
      async apagar(s) {
        const casa = aCasa(s);
        fecharCasa(casa);
        casa.socket?.close();
        await casa.sessao.clearStorageData().catch(() => undefined);
        await casa.sessao.clearCache().catch(() => undefined);
      },
    },
    colocar(pedido) {
      const casa = casaAberta(pedido.agenteId);
      const janela = o.janela();
      if (!casa || !janela) return { mostrando: false };
      // Uma casa por vez na janela: a de outro bot (ou a outra deste) volta para a oculta.
      if (pedido.retangulo) for (const outra of casas.values()) if (outra !== casa && outra.vista) { outra.vista = null; arrumar(outra); }
      casa.vista = pedido.retangulo ? { retangulo: pedido.retangulo, controle: pedido.controle } : null;
      const mostrando = arrumar(casa);
      if (mostrando) destacar(casa, pedido);
      return { mostrando };
    },
    guardarTudo() {
      for (const casa of casas.values()) { casa.vista = null; arrumar(casa); }
    },
    parar() {
      for (const casa of casas.values()) { casa.socket?.close(); fecharCasa(casa); }
      casas.clear();
      porFicha.clear();
      void servidor?.then(({ wss }) => wss.close()).catch(() => undefined);
      servidor = null;
      if (garagem && !garagem.isDestroyed()) garagem.destroy();
      garagem = null;
    },
  };
}
