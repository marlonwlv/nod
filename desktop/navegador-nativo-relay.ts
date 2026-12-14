import type { DestaqueNativo, PedidoVistaNativa, RetanguloNativo } from "../src/contracts/navegador-nativo.ts";
/**
 * ADR-209 (definido em 2026-12-14): o relay CDP do navegador nativo. O agent-browser de sempre (o mesmo motor do Chrome
 * sem janela) se conecta aqui com `--cdp` e acha que fala com um Chrome inteiro; por trás, cada aba é uma view do app e
 * cada comando vai ao depurador dela (`webContents.debugger`), sem porta de depuração aberta no Electron. É o desenho do
 * T3 Code (CdpRelay, com o Playwright no lugar do agent-browser) e do app do Claude (view + depurador de dentro).
 *
 * Sem Electron aqui: a casa (as abas de um bot) entra por parâmetro, e o teste a troca por uma falsa.
 *
 * O que o relay responde sozinho é o nível do navegador (`Target.*` e `Browser.*`): só as abas deste bot existem, e nada
 * de fora delas (a janela do nod, as abas de outro bot) aparece nem se alcança. O resto vai à aba da sessão.
 *
 * medido em 2026-12-14 (agent-browser 0.43.0, Electron 43.7.1): ao conectar ele manda `Target.setDiscoverTargets`,
 * `Target.getTargets` e `Target.attachToTarget {flatten}`; na sessão, `Page.enable`, `Runtime.enable`, `Network.enable`,
 * `Target.setAutoAttach {flatten, waitForDebuggerOnStart}` e `Runtime.runIfWaitingForDebugger`; `tab new` é
 * `Target.createTarget`, `tab close` é `Target.closeTarget`, e `Browser.getVersion` vem a cada comando.
 */

/** Uma aba do bot no app. `enviar` fala com o depurador dela; `sessaoFilha` é a sessão de um iframe de outro processo. */
export type AbaDoRelay = {
  id: string;
  /** A aba que abriu esta (o `window.open` do site); null = aberta pelo bot. */
  abridor: string | null;
  titulo(): string;
  url(): string;
  enviar(metodo: string, params: Record<string, unknown>, sessaoFilha?: string): Promise<unknown>;
};

/** As abas de um bot (o lado do Electron as implementa; o teste usa uma falsa). */
export type CasaDoRelay = {
  abas(): readonly AbaDoRelay[];
  criar(url: string): Promise<AbaDoRelay>;
  fechar(id: string): void;
  /** O bot está mexendo nesta aba: é a que a janela mostra. */
  ativar(id: string): void;
  /**
   * O viewport que o bot pediu (`set viewport`; null = limpou). Devolve os parâmetros a mandar de fato: a página segue
   * com o tamanho pedido, encolhida para caber na área da janela (`scale`).
   */
  metricas(id: string, params: Record<string, unknown> | null): Record<string, unknown> | null;
  /** A escala em que a aba está na tela agora (1 = guardada ou sem viewport pedido). */
  escala(id: string): number;
  /** Onde os arquivos baixados ficam (a pasta do bot); `nomear` = gravar com o id do download, não o nome do site. */
  downloads(pasta: string | null, nomear: boolean): void;
  produto: string;
  agente: string;
};

export type DownloadDoRelay =
  | { fase: "inicio"; aba: string; guid: string; url: string; nome: string }
  | { fase: "progresso"; aba: string; guid: string; total: number; recebido: number; estado: "inProgress" | "completed" | "canceled" };

export type RelayCdp = {
  /** Uma mensagem do agent-browser (texto JSON). */
  receber(texto: string): void;
  /** Um evento do depurador de uma aba. */
  evento(aba: string, metodo: string, params: unknown, sessaoFilha?: string): void;
  abaCriada(aba: AbaDoRelay): void;
  abaFechada(id: string): void;
  /** O título ou o endereço da aba mudou. */
  abaMudou(id: string): void;
  download(d: DownloadDoRelay): void;
};

type Mensagem = { id?: unknown; method?: unknown; params?: unknown; sessionId?: unknown };

const CONTEXTO = "nod";
/** O que ativa a aba na janela: o bot navega, digita, clica ou pede a imagem dela. */
const ATIVAM = /^(Page\.(bringToFront|navigate|startScreencast)|Input\.)/u;
/** Os eventos de mouse do CDP levam x e y em px da view, não do viewport emulado (medido: sem corrigir, o clique errava). */
const COM_PONTO = new Set(["Input.dispatchMouseEvent", "Input.dispatchDragEvent", "Input.emulateTouchFromMouseEvent", "Input.synthesizeTapGesture", "Input.synthesizeScrollGesture", "Input.synthesizePinchGesture"]);

/**
 * O que o agent-browser não tem por que pedir e que alcançaria fora da aba (o app do Claude só deixa passar uma lista
 * fechada de métodos; aqui o cliente é o nosso próprio binário, então basta fechar o que sai da página).
 */
const PROIBIDOS = /^(Target\.(exposeDevToolsProtocol|createBrowserContext|disposeBrowserContext|setRemoteLocations)|Browser\.(crash|crashGpuProcess|executeBrowserCommand)|SystemInfo\.|Tethering\.|Page\.crash$)/u;

/**
 * A identificação do site do bot: a do Chrome desta versão, sem a marca do app nem a do Electron (com elas o site
 * responde como para um robô; o T3 Code tira as mesmas duas).
 */
export function agenteSemElectron(agente: string, nomeDoApp: string): string {
  const nome = nomeDoApp.replace(/[^A-Za-z0-9_-]/gu, "");
  return agente.replace(/\sElectron\/\S+/gu, "").replace(nome ? new RegExp(`\\s${nome}\\/\\S+`, "giu") : /$^/u, "").replace(/\s+/gu, " ").trim();
}

/**
 * Aonde a página do bot pode ir: a web, e mais nada. No frame de dentro valem também `about:`, `data:` e `blob:` (os
 * sites montam iframes assim); `file:`, `chrome:`, `devtools:` e `javascript:` não passam em lugar nenhum.
 */
export function destinoPermitido(url: string, principal: boolean): boolean {
  if (/^https?:\/\//iu.test(url)) return true;
  if (/^about:(blank|srcdoc)$/iu.test(url)) return true;
  return !principal && /^(data|blob):/iu.test(url);
}

/** O proxy da contenção de rede (XUM-56), tirado dos argumentos que o Chrome sem janela recebe; null = sem contenção. */
export function proxyDosArgs(args: readonly string[]): { servidor: string; excecoes: string } | null {
  const servidor = args.find((a) => a.startsWith("--proxy-server="))?.slice("--proxy-server=".length);
  if (!servidor) return null;
  return { servidor, excecoes: args.find((a) => a.startsWith("--proxy-bypass-list="))?.slice("--proxy-bypass-list=".length) ?? "" };
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** x e y do evento na escala da tela (a página está encolhida; o CDP mede na view). */
export function pontoNaEscala(metodo: string, params: Record<string, unknown>, escala: number): Record<string, unknown> {
  if (escala === 1) return params;
  if (COM_PONTO.has(metodo) && typeof params.x === "number" && typeof params.y === "number") return { ...params, x: params.x * escala, y: params.y * escala };
  if (metodo === "Input.dispatchTouchEvent" && Array.isArray(params.touchPoints)) {
    return { ...params, touchPoints: params.touchPoints.map((p) => { const t = obj(p); return typeof t.x === "number" && typeof t.y === "number" ? { ...t, x: t.x * escala, y: t.y * escala } : t; }) };
  }
  return params;
}

export function criarRelayCdp(casa: CasaDoRelay, mandar: (texto: string) => void): RelayCdp {
  /** A sessão de cada aba (uma por aba: a que o agent-browser abriu por último) e as sessões dos iframes de cada uma. */
  const sessaoDaAba = new Map<string, string>();
  const abaDaSessao = new Map<string, string>();
  const filhas = new Map<string, string>();
  let proxima = 0;

  const sair = (m: Record<string, unknown>): void => { try { mandar(JSON.stringify(m)); } catch { /* a conexão caiu; o lado do Electron limpa */ } };
  const aba = (id: string): AbaDoRelay | undefined => casa.abas().find((a) => a.id === id);
  const info = (a: AbaDoRelay): Record<string, unknown> => ({
    targetId: a.id, type: "page", title: a.titulo(), url: a.url() || "about:blank", attached: sessaoDaAba.has(a.id), canAccessOpener: a.abridor !== null,
    ...(a.abridor ? { openerId: a.abridor } : {}), browserContextId: CONTEXTO,
  });

  function soltar(idAba: string): void {
    const sessao = sessaoDaAba.get(idAba);
    if (sessao) { sessaoDaAba.delete(idAba); abaDaSessao.delete(sessao); sair({ method: "Target.detachedFromTarget", params: { sessionId: sessao, targetId: idAba } }); }
    for (const [filha, dona] of filhas) if (dona === idAba) filhas.delete(filha);
  }

  /** O nível do navegador. `daSessao` = a aba da sessão por onde o pedido veio (alguns clientes mandam `Target.*` nela). */
  async function doNavegador(metodo: string, params: Record<string, unknown>, daSessao: AbaDoRelay | null): Promise<unknown> {
    switch (metodo) {
      case "Browser.getVersion": return { protocolVersion: "1.3", product: casa.produto, revision: "", userAgent: casa.agente, jsVersion: "" };
      case "Browser.close": for (const a of [...casa.abas()]) casa.fechar(a.id); return {};
      case "Browser.setDownloadBehavior": case "Page.setDownloadBehavior": {
        const comportamento = params.behavior;
        casa.downloads(comportamento === "deny" || typeof params.downloadPath !== "string" ? null : params.downloadPath, comportamento === "allowAndName");
        return {};
      }
      case "Browser.getWindowForTarget": return { windowId: 1, bounds: { left: 0, top: 0, width: 0, height: 0, windowState: "normal" } };
      case "Browser.setWindowBounds": case "Browser.grantPermissions": case "Browser.resetPermissions": return {};
      case "Target.setDiscoverTargets": {
        // Depois da resposta (quem chama manda antes): o agent-browser lê a lista por aqui.
        queueMicrotask(() => { for (const a of casa.abas()) sair({ method: "Target.targetCreated", params: { targetInfo: info(a) } }); });
        return {};
      }
      case "Target.getTargets": return { targetInfos: casa.abas().map(info) };
      case "Target.getBrowserContexts": return { browserContextIds: [CONTEXTO] };
      case "Target.getTargetInfo": {
        const a = typeof params.targetId === "string" ? aba(params.targetId) : daSessao ?? casa.abas()[0];
        if (!a) throw new Error("No target with given id found");
        return { targetInfo: info(a) };
      }
      case "Target.attachToTarget": {
        const a = typeof params.targetId === "string" ? aba(params.targetId) : undefined;
        if (!a) throw new Error("No target with given id found");
        soltar(a.id);
        const sessao = `nod-sessao-${++proxima}`;
        sessaoDaAba.set(a.id, sessao);
        abaDaSessao.set(sessao, a.id);
        sair({ method: "Target.attachedToTarget", params: { sessionId: sessao, targetInfo: info(a), waitingForDebugger: false } });
        return { sessionId: sessao };
      }
      case "Target.detachFromTarget": {
        const sessao = typeof params.sessionId === "string" ? params.sessionId : null;
        const dona = sessao ? abaDaSessao.get(sessao) : daSessao?.id;
        if (dona) soltar(dona);
        return {};
      }
      case "Target.createTarget": {
        const url = typeof params.url === "string" && params.url ? params.url : "about:blank";
        return { targetId: (await casa.criar(url)).id };
      }
      case "Target.closeTarget": {
        if (typeof params.targetId === "string" && aba(params.targetId)) casa.fechar(params.targetId);
        return { success: true };
      }
      case "Target.activateTarget": {
        if (typeof params.targetId === "string" && aba(params.targetId)) casa.ativar(params.targetId);
        return {};
      }
      default: {
        const e = new Error(`'${metodo}' wasn't found`) as Error & { codigo?: number };
        e.codigo = -32601;
        throw e;
      }
    }
  }

  const DO_NAVEGADOR = /^(Browser\.|Target\.(setDiscoverTargets|getTargets|getBrowserContexts|getTargetInfo|attachToTarget|detachFromTarget|createTarget|closeTarget|activateTarget)$|Page\.setDownloadBehavior$)/u;

  async function tratar(m: Mensagem): Promise<unknown> {
    const metodo = typeof m.method === "string" ? m.method : "";
    const params = obj(m.params);
    const sessao = typeof m.sessionId === "string" ? m.sessionId : null;
    if (!metodo) throw new Error("Message must have string 'method' property");
    if (PROIBIDOS.test(metodo)) { const e = new Error(`'${metodo}' wasn't found`) as Error & { codigo?: number }; e.codigo = -32601; throw e; }
    if (!sessao) {
      // `Target.setAutoAttach` sem sessão: as abas já chegam por `targetCreated`; não há mais nada a anexar aqui.
      if (metodo === "Target.setAutoAttach") return {};
      return doNavegador(metodo, params, null);
    }
    const idAba = abaDaSessao.get(sessao);
    const dona = idAba ? aba(idAba) : undefined;
    const idDaFilha = dona ? undefined : filhas.get(sessao);
    const alvo = dona ?? (idDaFilha ? aba(idDaFilha) : undefined);
    if (!alvo) throw new Error("Session with given id not found.");
    if (!dona) return alvo.enviar(metodo, params, sessao);
    if (DO_NAVEGADOR.test(metodo)) return doNavegador(metodo, params, dona);
    if (metodo === "Page.close") { casa.fechar(dona.id); return {}; }
    if (ATIVAM.test(metodo)) casa.ativar(dona.id);
    if (metodo === "Emulation.setDeviceMetricsOverride") return dona.enviar(metodo, casa.metricas(dona.id, params) ?? params);
    if (metodo === "Emulation.clearDeviceMetricsOverride") { casa.metricas(dona.id, null); return dona.enviar(metodo, params); }
    return dona.enviar(metodo, pontoNaEscala(metodo, params, casa.escala(dona.id)));
  }

  return {
    receber(texto) {
      let m: Mensagem;
      try { m = obj(JSON.parse(texto)) as Mensagem; } catch { return; }
      if (typeof m.id !== "number") return;
      const base = { id: m.id, ...(typeof m.sessionId === "string" ? { sessionId: m.sessionId } : {}) };
      void tratar(m).then(
        (result) => sair({ ...base, result: result ?? {} }),
        (e: unknown) => sair({ ...base, error: { code: (e as { codigo?: number }).codigo ?? -32000, message: e instanceof Error ? e.message : "falhou" } }),
      );
    },
    evento(idAba, metodo, params, sessaoFilha) {
      if (sessaoFilha) {
        if (!filhas.has(sessaoFilha)) return;
        if (metodo === "Target.detachedFromTarget") filhas.delete(obj(params).sessionId as string);
        sair({ method: metodo, params, sessionId: sessaoFilha });
        return;
      }
      const sessao = sessaoDaAba.get(idAba);
      if (!sessao) return;
      // O iframe de outro processo ganha uma sessão própria no depurador da MESMA aba: os comandos dela voltam por aqui.
      const filha = obj(params).sessionId;
      if (metodo === "Target.attachedToTarget" && typeof filha === "string") filhas.set(filha, idAba);
      if (metodo === "Target.detachedFromTarget" && typeof filha === "string") filhas.delete(filha);
      sair({ method: metodo, params, sessionId: sessao });
    },
    abaCriada(a) { sair({ method: "Target.targetCreated", params: { targetInfo: info(a) } }); },
    abaFechada(id) {
      soltar(id);
      sair({ method: "Target.targetDestroyed", params: { targetId: id } });
    },
    abaMudou(id) {
      const a = aba(id);
      if (a) sair({ method: "Target.targetInfoChanged", params: { targetInfo: info(a) } });
    },
    download(d) {
      const sessao = sessaoDaAba.get(d.aba);
      const params = d.fase === "inicio"
        ? { frameId: "", guid: d.guid, url: d.url, suggestedFilename: d.nome }
        : { guid: d.guid, totalBytes: d.total, receivedBytes: d.recebido, state: d.estado };
      const nome = d.fase === "inicio" ? "downloadWillBegin" : "downloadProgress";
      sair({ method: `Browser.${nome}`, params });
      if (sessao) sair({ method: `Page.${nome}`, params, sessionId: sessao });
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** definido em 2026-12-14: nenhuma tela passa de 16384 px num lado; acima disso é erro de conta, não um tamanho. */
const LADO_MAX = 16_384;

function lerRetangulo(v: unknown, ladoMinimo: number): RetanguloNativo | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const n = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= LADO_MAX;
  if (!n(r.x) || !n(r.y) || !n(r.w) || !n(r.h) || r.w < ladoMinimo || r.h < ladoMinimo) return null;
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

/**
 * Mora aqui e não em src/contracts (que é fechado a lógica, EMENDA 26): só o processo principal confere o pedido.
 * O pedido que veio da página, conferido; null = forma estranha (o processo principal não mexe em nada). */
export function lerPedidoVistaNativa(v: unknown): PedidoVistaNativa | null {
  if (typeof v !== "object" || v === null) return null;
  const p = v as Record<string, unknown>;
  if (typeof p.agenteId !== "string" || !UUID.test(p.agenteId) || typeof p.controle !== "boolean") return null;
  // definido em 2026-12-14: abaixo de 80 px num lado a view não mostra nada útil; a página guarda em vez de mandar.
  const retangulo = p.retangulo === null ? null : lerRetangulo(p.retangulo, 80);
  if (p.retangulo !== null && !retangulo) return null;
  let destaque: DestaqueNativo | null = null;
  if (p.destaque !== undefined && p.destaque !== null) {
    const d = p.destaque as Record<string, unknown>;
    const caixa = lerRetangulo(d.caixa, 1);
    if ((d.tipo !== "aprovacao" && d.tipo !== "passo") || !caixa) return null;
    destaque = { tipo: d.tipo, caixa };
  }
  return { agenteId: p.agenteId, retangulo, controle: p.controle, destaque };
}
