/* global chrome */
// O navegador do bot no Chrome da pessoa (ADR-208): cada comando `motor` que o servidor do nod manda vira chamadas do
// `chrome.debugger` (CDP) numa aba do grupo "nod". As operações e o que cada uma devolve são as do `MotorNavegador`
// (src/adapters/navegador/motor-agent-browser.ts); o servidor confere a forma do que volta (`operacoes-remotas.ts`).
//
// O bot só toca nas abas que ele mesmo abriu. Elas nascem em segundo plano, num grupo de abas, e a pessoa segue no que
// estava fazendo. Site protegido (banco, cofre, conta, governo) responde `recusado` até ela liberar no menu da extensão.

import { montarArvore, procurarNaArvore } from "./arvore.js";
import { JS_CAMPOS_LOGIN, JS_FOCADO, jsDescreverElemento } from "./js-de-pagina.js";
import { recusaDoSite } from "./sites-protegidos.js";

/** A falha de um comando, com o motivo do contrato (`MOTIVOS_FALHA_NAVEGADOR`). */
export class Falha extends Error {
  constructor(motivo, detalhe) { super(detalhe); this.motivo = motivo; this.detalhe = String(detalhe).slice(0, 500); }
}

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const TITULO_DO_GRUPO = "nod";
const COR_DO_GRUPO = "grey";
/** definido em 2026-12-14: o bot tem até 8 abas no Chrome da pessoa (o Builders Bot dá 4 por agente; aqui é um grupo só). */
const ABAS_POR_BOT = 8;
const PRAZO_CDP_MS = 20_000;
const PRAZO_PRINT_MS = 8_000;
const PRAZO_CARREGAR_MS = 30_000;
const TETO_ASSENTAR_MS = 4_000;
const JS_IDENTIDADE = "(() => ({ url: location.href, documento: String(performance.timeOrigin), viewport: { w: innerWidth, h: innerHeight } }))()";

/** agenteId → { abas: [{ id: "t1", tabId }], ativa: tabId | null, seq, refs: Map, refsDaAba, quadro, geracao } */
const bots = new Map();
/** tabId → { dialogo, contextos: Map(frameId → contextId), carregando, atividadeEm } */
const anexadas = new Map();
let aoParar = () => {};
let lerLiberados = async () => [];
let aoBloquear = () => {};

/** O serviço diz como ler os sites liberados, o que fazer com um bloqueio e com o "Cancelar" da faixa do Chrome. */
export function configurarMotor(o) {
  if (o.aoParar) aoParar = o.aoParar;
  if (o.lerLiberados) lerLiberados = o.lerLiberados;
  if (o.aoBloquear) aoBloquear = o.aoBloquear;
}

function botDe(agenteId) {
  let b = bots.get(agenteId);
  if (!b) { b = { abas: [], ativa: null, seq: 0, refs: new Map(), refsDaAba: null, quadro: null, geracao: { identidade: "", valor: 0 } }; bots.set(agenteId, b); }
  return b;
}

async function guardar() {
  const dados = [...bots].map(([agenteId, b]) => ({ agenteId, abas: b.abas, ativa: b.ativa, seq: b.seq, geracao: b.geracao }));
  await chrome.storage.session.set({ bots: dados }).catch(() => {});
}

/** O service worker acordou: as abas de cada bot voltam do que a sessão guardou (as que fecharam no meio saem). */
export async function restaurar() {
  const { bots: dados } = await chrome.storage.session.get("bots").catch(() => ({}));
  if (!Array.isArray(dados)) return;
  const vivas = new Set((await chrome.tabs.query({})).map((t) => t.id));
  for (const d of dados) {
    if (bots.has(d.agenteId)) continue;
    const b = botDe(d.agenteId);
    b.abas = (d.abas ?? []).filter((a) => vivas.has(a.tabId));
    b.ativa = b.abas.some((a) => a.tabId === d.ativa) ? d.ativa : b.abas[0]?.tabId ?? null;
    b.seq = d.seq ?? b.abas.length;
    b.geracao = d.geracao ?? b.geracao;
  }
}

/** Quantas abas os bots têm abertas agora (o menu da extensão mostra). */
export function resumo() {
  let abas = 0;
  for (const b of bots.values()) abas += b.abas.length;
  return { bots: [...bots.values()].filter((b) => b.abas.length > 0).length, abas, anexadas: anexadas.size };
}

// ── CDP ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function cdp(tabId, metodo, params = {}, prazoMs = PRAZO_CDP_MS) {
  return new Promise((resolver, rejeitar) => {
    let vigia = null;
    const fim = (fn, v) => { clearTimeout(relogio); if (vigia !== null) clearInterval(vigia); fn(v); };
    const relogio = setTimeout(() => fim(rejeitar, new Falha("tempo_esgotado", `o Chrome não respondeu a ${metodo}`)), prazoMs);
    // O clique (ou a tecla, ou o script) que abre um confirm/prompt só volta quando a janela fecha: quem a fecha é o bot,
    // com navegador_dialogo. A chamada sai assim que a janela aparece; o assentamento diz `dialogo`.
    if (metodo.startsWith("Input.") || metodo.startsWith("Runtime.")) vigia = setInterval(() => { if (anexadas.get(tabId)?.dialogo) fim(resolver, {}); }, 40);
    chrome.debugger.sendCommand({ tabId }, metodo, params).then(
      (r) => fim(resolver, r ?? {}),
      (e) => fim(rejeitar, new Falha("acao_falhou", textoDoErro(e))),
    );
  });
}

function textoDoErro(e) {
  const t = e instanceof Error ? e.message : String(e);
  try { const j = JSON.parse(t); if (j && typeof j.message === "string") return j.message; } catch { /* não era JSON */ }
  return t;
}

async function anexar(tabId) {
  if (anexadas.has(tabId)) return;
  try { await chrome.debugger.attach({ tabId }, "1.3"); }
  catch (e) {
    const t = textoDoErro(e);
    if (/Another debugger is already attached/i.test(t)) throw new Falha("indisponivel", "essa aba está com as ferramentas de desenvolvedor do Chrome abertas; o bot não age nela enquanto estiverem abertas");
    throw new Falha("indisponivel", `o Chrome não deixou a extensão usar essa aba: ${t}`);
  }
  anexadas.set(tabId, { dialogo: null, contextos: new Map(), carregando: false, atividadeEm: Date.now() });
  await cdp(tabId, "Page.enable").catch(() => {});
  await cdp(tabId, "Runtime.enable").catch(() => {});
  // A aba fica em segundo plano: com o foco emulado ela segue desenhando, e o print e os cliques funcionam sem roubar a tela.
  await cdp(tabId, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
  atualizarSelo();
}

async function soltar(tabId) {
  if (!anexadas.has(tabId)) return;
  anexadas.delete(tabId);
  await chrome.debugger.detach({ tabId }).catch(() => {});
  atualizarSelo();
}

function atualizarSelo() {
  const n = anexadas.size;
  chrome.action.setBadgeText({ text: n > 0 ? String(n) : "" }).catch(() => {});
  if (n > 0) chrome.action.setBadgeBackgroundColor({ color: "#1c1c1c" }).catch(() => {});
}

/** Os eventos do depurador: janelas do site, contextos dos iframes e o sinal de que a página está carregando. */
export function ouvirDepurador() {
  chrome.debugger.onEvent.addListener((origem, metodo, params) => {
    const a = origem.tabId !== undefined ? anexadas.get(origem.tabId) : null;
    if (!a) return;
    if (metodo === "Page.javascriptDialogOpening") {
      a.dialogo = { tipo: String(params.type ?? "janela"), mensagem: String(params.message ?? ""), textoPadrao: typeof params.defaultPrompt === "string" && params.type === "prompt" ? params.defaultPrompt : null };
      // O alert só avisa: aceitar sozinho, como o navegador do bot faz, para a página não ficar travada nele.
      if (params.type === "alert") cdp(origem.tabId, "Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    } else if (metodo === "Page.javascriptDialogClosed") a.dialogo = null;
    else if (metodo === "Runtime.executionContextCreated") {
      const c = params.context;
      if (c?.auxData?.isDefault && typeof c.auxData.frameId === "string") a.contextos.set(c.auxData.frameId, c.id);
    } else if (metodo === "Runtime.executionContextsCleared") a.contextos.clear();
    else if (metodo === "Page.frameStartedLoading") { a.carregando = true; a.atividadeEm = Date.now(); }
    else if (metodo === "Page.frameStoppedLoading" || metodo === "Page.loadEventFired") { a.carregando = false; a.atividadeEm = Date.now(); }
    else if (metodo === "Page.frameNavigated" || metodo === "Page.navigatedWithinDocument") a.atividadeEm = Date.now();
  });
  chrome.debugger.onDetach.addListener((origem, motivo) => {
    if (origem.tabId === undefined || !anexadas.has(origem.tabId)) return;
    anexadas.delete(origem.tabId);
    atualizarSelo();
    // A pessoa tocou em "Cancelar" na faixa do Chrome: para todos os bots neste Chrome, como o "Parar tudo" do menu.
    if (motivo === "canceled_by_user") aoParar("faixa");
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    anexadas.delete(tabId);
    let mudou = false;
    for (const b of bots.values()) {
      const antes = b.abas.length;
      b.abas = b.abas.filter((a) => a.tabId !== tabId);
      if (b.abas.length !== antes) { mudou = true; if (b.ativa === tabId) { b.ativa = b.abas[b.abas.length - 1]?.tabId ?? null; b.quadro = null; b.refs.clear(); } }
    }
    if (mudou) { void guardar(); atualizarSelo(); }
  });
}

// ── Abas e grupo ─────────────────────────────────────────────────────────────────────────────────────────────────

async function agrupar(tabId) {
  if (!chrome.tabGroups) return;
  try {
    const aba = await chrome.tabs.get(tabId);
    const { grupo } = await chrome.storage.session.get("grupo");
    if (typeof grupo === "number") {
      const g = await chrome.tabGroups.get(grupo).catch(() => null);
      if (g && g.windowId === aba.windowId) { await chrome.tabs.group({ tabIds: [tabId], groupId: grupo }); return; }
    }
    const novo = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(novo, { title: TITULO_DO_GRUPO, color: COR_DO_GRUPO });
    await chrome.storage.session.set({ grupo: novo });
  } catch { /* navegador sem grupos de abas (ou a janela não aceita): a aba fica solta, e ainda é do bot */ }
}

async function recolherGrupo() {
  if (!chrome.tabGroups) return;
  const { grupo } = await chrome.storage.session.get("grupo").catch(() => ({}));
  if (typeof grupo === "number") await chrome.tabGroups.update(grupo, { collapsed: true }).catch(() => {});
}

async function criarAba(bot, url) {
  if (bot.abas.length >= ABAS_POR_BOT) throw new Falha("recusado", `o bot já tem ${ABAS_POR_BOT} abas abertas no Chrome da pessoa; feche uma com navegador_abas antes de abrir outra`);
  let janela = null;
  try { janela = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }); } catch { /* sem janela normal */ }
  let aba;
  if (janela && !janela.incognito) aba = await chrome.tabs.create({ url, active: false, windowId: janela.id });
  else aba = (await chrome.windows.create({ url, focused: false })).tabs[0];
  bot.abas.push({ id: `t${++bot.seq}`, tabId: aba.id });
  bot.ativa = aba.id;
  bot.quadro = null;
  bot.refs.clear();
  await agrupar(aba.id);
  await guardar();
  return aba.id;
}

/** A aba ativa do bot, anexada e num site em que ele pode estar. */
async function abaDe(bot, { semPagina = false } = {}) {
  if (bot.ativa === null) throw new Falha("acao_falhou", "nenhuma página aberta: abra uma com navegador_abrir");
  let aba;
  try { aba = await chrome.tabs.get(bot.ativa); }
  catch { bot.abas = bot.abas.filter((a) => a.tabId !== bot.ativa); bot.ativa = bot.abas[bot.abas.length - 1]?.tabId ?? null; await guardar(); throw new Falha("acao_falhou", "a aba foi fechada no Chrome da pessoa: abra a página de novo com navegador_abrir"); }
  if (!semPagina) await conferirSite(aba.pendingUrl || aba.url || "");
  await anexar(aba.id);
  const a = anexadas.get(aba.id);
  if (!semPagina && a?.dialogo) throw new Falha("acao_falhou", `uma janela do site está aberta (${a.dialogo.tipo || "janela"}${a.dialogo.mensagem ? `: "${a.dialogo.mensagem.slice(0, 200)}"` : ""}): responda com navegador_dialogo e leia de novo`);
  return aba;
}

async function conferirSite(url) {
  const recusa = recusaDoSite(url, await lerLiberados());
  if (!recusa) return;
  if (recusa.host && recusa.tipo) aoBloquear(recusa.host, recusa.tipo);
  throw new Falha("recusado", recusa.frase);
}

async function esperarCarregar(tabId, prazoMs = PRAZO_CARREGAR_MS) {
  const ate = Date.now() + prazoMs;
  await dormir(150);
  while (Date.now() < ate) {
    const aba = await chrome.tabs.get(tabId).catch(() => null);
    if (!aba) throw new Falha("acao_falhou", "a aba foi fechada enquanto carregava");
    if (aba.status === "complete") return aba;
    if (anexadas.get(tabId)?.dialogo) return aba;
    await dormir(120);
  }
  return chrome.tabs.get(tabId);
}

/** Espera a página assentar depois de uma ação (o `Assentamento` do contrato): sem carregar e parada há 250 ms. */
async function assentar(tabId) {
  const inicio = Date.now();
  await dormir(120);
  while (Date.now() - inicio < TETO_ASSENTAR_MS) {
    const a = anexadas.get(tabId);
    if (!a) return { estavel: false, ms: Date.now() - inicio, motivo: "sem_sinal" };
    if (a.dialogo) return { estavel: false, ms: Date.now() - inicio, motivo: "dialogo" };
    const aba = await chrome.tabs.get(tabId).catch(() => null);
    if (aba && aba.status === "complete" && !a.carregando && Date.now() - a.atividadeEm >= 250) return { estavel: true, ms: Date.now() - inicio };
    await dormir(80);
  }
  return { estavel: false, ms: Date.now() - inicio, motivo: "carregando" };
}

// ── Página: avaliar, achar o alvo, agir ──────────────────────────────────────────────────────────────────────────

function contextoDe(bot, tabId) {
  if (!bot.quadro) return {};
  const id = anexadas.get(tabId)?.contextos.get(bot.quadro);
  if (id === undefined) { bot.quadro = null; throw new Falha("acao_falhou", "o iframe em que o bot estava saiu da página: escolha de novo com navegador_quadro"); }
  return { contextId: id };
}

async function avaliar(bot, tabId, expressao, { porValor = true } = {}) {
  const r = await cdp(tabId, "Runtime.evaluate", { expression: expressao, returnByValue: porValor, awaitPromise: true, userGesture: false, ...contextoDe(bot, tabId) });
  if (r.exceptionDetails) throw new Falha("acao_falhou", `a página devolveu um erro: ${String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "").slice(0, 300)}`);
  return porValor ? r.result?.value : r.result;
}

const ehRef = (alvo) => /^@?e\d+$/.test(alvo.trim());

/** O objeto da página para o alvo: uma referência da última leitura (`@e3`) ou um seletor CSS. */
async function objetoDe(bot, tabId, alvo) {
  const t = alvo.trim();
  if (ehRef(t)) {
    const ref = t.replace(/^@/, "");
    const backendNodeId = bot.refsDaAba === tabId ? bot.refs.get(ref) : undefined;
    if (backendNodeId === undefined) throw new Falha("alvo_invalido", `Unknown ref: ${ref} (leia a página de novo)`);
    try { return (await cdp(tabId, "DOM.resolveNode", { backendNodeId })).object.objectId; }
    catch { throw new Falha("alvo_invalido", `Unknown ref: ${ref} (o elemento saiu da página; leia de novo)`); }
  }
  let r;
  try { r = await avaliar(bot, tabId, `document.querySelector(${JSON.stringify(t)})`, { porValor: false }); }
  catch { throw new Falha("alvo_invalido", `seletor inválido: ${t.slice(0, 200)}`); }
  if (!r?.objectId) throw new Falha("alvo_invalido", `nenhum elemento casa com ${t.slice(0, 200)}`);
  return r.objectId;
}

async function objetoDoBackend(tabId, backendNodeId) {
  return (await cdp(tabId, "DOM.resolveNode", { backendNodeId })).object.objectId;
}

async function chamar(tabId, objectId, funcao, args = [], porValor = true) {
  const r = await cdp(tabId, "Runtime.callFunctionOn", { objectId, functionDeclaration: funcao.toString(), arguments: args.map((value) => ({ value })), returnByValue: porValor, awaitPromise: true });
  if (r.exceptionDetails) throw new Falha("acao_falhou", String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "a página devolveu um erro").slice(0, 300));
  return porValor ? r.result?.value : r.result;
}

/** O centro do elemento na tela (depois de trazê-lo para a vista). */
async function centroDe(tabId, objectId) {
  await cdp(tabId, "DOM.scrollIntoViewIfNeeded", { objectId }).catch(() => {});
  let quads;
  try { quads = (await cdp(tabId, "DOM.getContentQuads", { objectId })).quads; } catch { quads = []; }
  const q = (quads ?? []).find((x) => x.length === 8);
  if (!q) throw new Falha("acao_falhou", "o elemento não está visível na página");
  const x = (q[0] + q[2] + q[4] + q[6]) / 4;
  const y = (q[1] + q[3] + q[5] + q[7]) / 4;
  return { x, y, caixa: { x: Math.min(q[0], q[6]), y: Math.min(q[1], q[3]), w: Math.abs(q[2] - q[0]), h: Math.abs(q[5] - q[1]) } };
}

async function cliqueEm(tabId, x, y, vezes = 1) {
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  for (let n = 1; n <= vezes; n++) {
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: n });
    await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: n });
  }
}

const TECLAS = {
  enter: ["Enter", "Enter", 13, "\r"], tab: ["Tab", "Tab", 9], escape: ["Escape", "Escape", 27], esc: ["Escape", "Escape", 27], backspace: ["Backspace", "Backspace", 8],
  delete: ["Delete", "Delete", 46], arrowup: ["ArrowUp", "ArrowUp", 38], arrowdown: ["ArrowDown", "ArrowDown", 40], arrowleft: ["ArrowLeft", "ArrowLeft", 37],
  arrowright: ["ArrowRight", "ArrowRight", 39], home: ["Home", "Home", 36], end: ["End", "End", 35], pageup: ["PageUp", "PageUp", 33], pagedown: ["PageDown", "PageDown", 34],
  space: [" ", "Space", 32, " "], " ": [" ", "Space", 32, " "],
};
const MODIFICADORES = { alt: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 };
const COMANDOS = { a: "selectAll", c: "copy", v: "paste", x: "cut", z: "undo" };

/** "Enter", "Control+A", "Shift+Tab", "a": a tecla como o Chrome a espera. */
export function lerTecla(texto) {
  const partes = texto.split("+").map((p) => p.trim()).filter((p) => p !== "");
  if (texto.endsWith("+") && texto.length > 1) partes.push("+");
  const ultima = partes.pop();
  if (ultima === undefined) throw new Falha("alvo_invalido", "tecla vazia");
  let modifiers = 0;
  for (const p of partes) {
    const m = MODIFICADORES[p.toLowerCase()];
    if (m === undefined) throw new Falha("alvo_invalido", `modificador desconhecido: ${p}`);
    modifiers |= m;
  }
  const conhecida = TECLAS[ultima.toLowerCase()];
  if (conhecida) return { key: conhecida[0], code: conhecida[1], windowsVirtualKeyCode: conhecida[2], text: modifiers & 6 ? undefined : conhecida[3], modifiers };
  const f = /^f(\d{1,2})$/i.exec(ultima);
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 12) return { key: `F${f[1]}`, code: `F${f[1]}`, windowsVirtualKeyCode: 111 + Number(f[1]), modifiers };
  if ([...ultima].length !== 1) throw new Falha("alvo_invalido", `tecla desconhecida: ${ultima}`);
  const maiuscula = ultima.toUpperCase();
  const code = /^[a-z]$/i.test(ultima) ? `Key${maiuscula}` : /^\d$/.test(ultima) ? `Digit${ultima}` : "";
  const comando = modifiers & 6 ? COMANDOS[ultima.toLowerCase()] : undefined;
  return { key: ultima, code, windowsVirtualKeyCode: maiuscula.charCodeAt(0), text: modifiers & 6 ? undefined : ultima, modifiers, ...(comando ? { commands: [comando] } : {}) };
}

async function apertar(tabId, tecla) {
  const t = lerTecla(tecla);
  const base = { key: t.key, code: t.code, windowsVirtualKeyCode: t.windowsVirtualKeyCode, nativeVirtualKeyCode: t.windowsVirtualKeyCode, modifiers: t.modifiers };
  await cdp(tabId, "Input.dispatchKeyEvent", { type: t.text ? "keyDown" : "rawKeyDown", ...base, ...(t.text ? { text: t.text } : {}), ...(t.commands ? { commands: t.commands } : {}) });
  await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

/** Põe o foco no campo e seleciona o que há nele (o que vier depois substitui). */
function focarESelecionar() {
  this.scrollIntoView({ block: "center", inline: "center" });
  this.focus();
  if (typeof this.select === "function") { try { this.select(); } catch { /* campo que não seleciona (date, color) */ } }
  else if (this.isContentEditable) { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  return { tag: this.tagName.toLowerCase(), editavel: this.isContentEditable === true || "value" in this };
}
/** O campo que não aceitou a digitação (date, number com máscara): o valor entra direto, com os eventos que o site ouve. */
function definirValor(texto) {
  if (!("value" in this) || this.value === texto) return this.value === texto;
  const proto = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : this instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(this, texto); else this.value = texto;
  this.dispatchEvent(new Event("input", { bubbles: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return this.value === texto;
}

async function preencherObjeto(tabId, objectId, texto) {
  const campo = await chamar(tabId, objectId, focarESelecionar);
  if (!campo?.editavel) throw new Falha("acao_falhou", "esse elemento não é um campo de digitar");
  if (texto === "") await apertar(tabId, "Backspace");
  else await cdp(tabId, "Input.insertText", { text: texto });
  if (campo.tag === "input" || campo.tag === "textarea") await chamar(tabId, objectId, definirValor, [texto]).catch(() => {});
}

async function nosDaArvore(bot, tabId) {
  const r = await cdp(tabId, "Accessibility.getFullAXTree", bot.quadro ? { frameId: bot.quadro } : {}, 30_000);
  return r.nodes ?? [];
}

async function lerPagina(bot, tabId, o) {
  const nos = await nosDaArvore(bot, tabId);
  let raizBackendId;
  if (o?.dentro) {
    const objectId = await objetoDe(bot, tabId, o.dentro);
    raizBackendId = (await cdp(tabId, "DOM.describeNode", { objectId })).node?.backendNodeId;
  }
  const lida = montarArvore(nos, { soInterativos: o?.soInterativos !== false, ...(raizBackendId !== undefined ? { raizBackendId } : {}) });
  bot.refs = new Map(Object.entries(lida.backend));
  bot.refsDaAba = tabId;
  return { arvore: lida.arvore, refs: lida.refs };
}

async function imagem(tabId, paginaInteira) {
  const params = { format: "jpeg", quality: 60, optimizeForSpeed: true };
  if (paginaInteira) {
    const m = await cdp(tabId, "Page.getLayoutMetrics");
    const c = m.cssContentSize ?? m.contentSize;
    // definido em 2026-12-14: a página inteira vai até 8000 px de altura (a imagem tem teto de 8 MB na volta).
    if (c) Object.assign(params, { captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.min(c.width, 4096), height: Math.min(c.height, 8000), scale: 1 } });
  }
  const r = await cdp(tabId, "Page.captureScreenshot", params, PRAZO_PRINT_MS);
  if (typeof r.data !== "string" || !r.data.startsWith("/9j/")) throw new Falha("acao_falhou", "o Chrome não devolveu a imagem da página");
  return r.data;
}

function geracaoDe(bot, identidade) {
  const chave = `${identidade.url}\n${identidade.documento}\n${identidade.viewport.w}x${identidade.viewport.h}`;
  if (bot.geracao.identidade !== chave) bot.geracao = { identidade: chave, valor: bot.geracao.valor + 1 };
  return bot.geracao.valor;
}

async function identidade(bot, tabId) {
  const i = await avaliar(bot, tabId, JS_IDENTIDADE);
  const w = Math.round(Number(i?.viewport?.w));
  const h = Math.round(Number(i?.viewport?.h));
  if (!i || typeof i.url !== "string" || !(w >= 1) || !(h >= 1)) throw new Falha("acao_falhou", "a página não devolveu a identidade do snapshot");
  return { url: i.url, documento: String(i.documento), viewport: { w, h } };
}

// ── As operações do motor ────────────────────────────────────────────────────────────────────────────────────────

const comAlvo = (acao) => async (bot, alvo, ...resto) => {
  const aba = await abaDe(bot);
  const objectId = await objetoDe(bot, aba.id, alvo);
  await acao(aba.id, objectId, ...resto);
  return assentar(aba.id);
};

const SEM_SUPORTE = (oQue) => async () => { throw new Falha("indisponivel", `${oQue} ainda não funciona no Chrome da pessoa. Nada foi executado; se a tarefa depende disso, diga a ela numa frase.`); };

const OPERACOES = {
  async abrir(bot, url, novaAba) {
    await conferirSite(url);
    let tabId = bot.ativa;
    const existe = tabId !== null && (await chrome.tabs.get(tabId).catch(() => null)) !== null;
    if (!existe || novaAba === true) tabId = await criarAba(bot, url);
    else {
      await anexar(tabId);
      bot.quadro = null;
      bot.refs.clear();
      const r = await cdp(tabId, "Page.navigate", { url });
      if (r.errorText && !/ERR_ABORTED/.test(r.errorText)) throw new Falha("acao_falhou", `a página não abriu: ${r.errorText}`);
    }
    await anexar(tabId);
    const aba = await esperarCarregar(tabId);
    await conferirSite(aba.url || url);
    const assentamento = await assentar(tabId);
    const agora = await chrome.tabs.get(tabId);
    return { url: agora.url || url, titulo: agora.title || "", targetId: String(tabId), assentamento };
  },

  async ler(bot, o) {
    const aba = await abaDe(bot);
    const lida = await lerPagina(bot, aba.id, o);
    return { url: (await chrome.tabs.get(aba.id)).url || "", ...lida };
  },

  /** A árvore e a imagem da mesma página: se ela navegar no meio, repete (até três vezes). */
  async snapshot(bot, o) {
    const aba = await abaDe(bot);
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const antes = await identidade(bot, aba.id);
      const lida = await lerPagina(bot, aba.id, o);
      const jpeg = await imagem(aba.id, false);
      const depois = await identidade(bot, aba.id);
      if (antes.url !== depois.url || antes.documento !== depois.documento || antes.viewport.w !== depois.viewport.w || antes.viewport.h !== depois.viewport.h) { await dormir(250); continue; }
      return { url: depois.url, ...lida, snapshotId: crypto.randomUUID(), navigationGeneration: geracaoDe(bot, depois), viewport: depois.viewport, dialogos: [], jpeg };
    }
    throw new Falha("acao_falhou", "a página não parou de mudar durante a leitura: espere com navegador_esperar e leia de novo");
  },

  clicar: comAlvo(async (tabId, objectId, duplo) => { const c = await centroDe(tabId, objectId); await cliqueEm(tabId, c.x, c.y, duplo === true ? 2 : 1); }),
  preencher: comAlvo((tabId, objectId, texto) => preencherObjeto(tabId, objectId, texto)),
  digitar: comAlvo(async (tabId, objectId, texto) => {
    await chamar(tabId, objectId, function () { this.scrollIntoView({ block: "center", inline: "center" }); this.focus(); });
    if (texto !== "") await cdp(tabId, "Input.insertText", { text: texto });
  }),
  passarMouse: comAlvo(async (tabId, objectId) => { const c = await centroDe(tabId, objectId); await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y }); }),
  marcar: comAlvo(async (tabId, objectId, marcado) => {
    const agora = await chamar(tabId, objectId, function () { return this.checked === true || this.getAttribute("aria-checked") === "true"; });
    if (agora !== marcado) { const c = await centroDe(tabId, objectId); await cliqueEm(tabId, c.x, c.y); }
  }),
  selecionar: comAlvo(async (tabId, objectId, opcoes) => {
    const n = await chamar(tabId, objectId, function (quer) {
      if (this.tagName !== "SELECT") return -1;
      let achou = 0;
      for (const o of this.options) {
        const casa = quer.includes(o.value) || quer.includes(o.label) || quer.includes(o.text.trim());
        if (this.multiple) { o.selected = casa; if (casa) achou++; } else if (casa) { this.value = o.value; achou++; break; }
      }
      if (achou > 0) { this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })); }
      return achou;
    }, [opcoes]);
    if (n === -1) throw new Falha("acao_falhou", "esse elemento não é uma lista de opções (select): clique nele e escolha a opção pela leitura");
    if (n === 0) throw new Falha("acao_falhou", "nenhuma das opções pedidas existe nessa lista");
  }),

  async tecla(bot, tecla) {
    const aba = await abaDe(bot);
    await apertar(aba.id, tecla);
    return assentar(aba.id);
  },

  async rolar(bot, r) {
    const aba = await abaDe(bot);
    if (r.alvo) { const objectId = await objetoDe(bot, aba.id, r.alvo); await cdp(aba.id, "DOM.scrollIntoViewIfNeeded", { objectId }); return assentar(aba.id); }
    const px = Math.max(1, Math.min(20_000, Math.round(r.pixels ?? 600)));
    const direcao = r.direcao ?? "baixo";
    const m = await cdp(aba.id, "Page.getLayoutMetrics");
    const v = m.cssVisualViewport ?? m.visualViewport ?? { clientWidth: 800, clientHeight: 600 };
    await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseWheel", x: Math.round(v.clientWidth / 2), y: Math.round(v.clientHeight / 2),
      deltaX: direcao === "direita" ? px : direcao === "esquerda" ? -px : 0, deltaY: direcao === "baixo" ? px : direcao === "cima" ? -px : 0 });
    return assentar(aba.id);
  },

  async esperar(bot, e) {
    const aba = await abaDe(bot);
    const inicio = Date.now();
    // definido em 2026-12-14: no máximo 10 s (o servidor dá 12 s ao comando).
    const teto = Math.max(0, Math.min(10_000, Math.round(e.ms ?? (e.alvo || e.texto ? 10_000 : 1_000))));
    if (!e.alvo && !e.texto) { await dormir(teto); return assentar(aba.id); }
    while (Date.now() - inicio < teto) {
      const achou = e.alvo
        ? ehRef(e.alvo) ? bot.refs.has(e.alvo.trim().replace(/^@/, "")) : await avaliar(bot, aba.id, `!!document.querySelector(${JSON.stringify(e.alvo)})`).catch(() => false)
        : await avaliar(bot, aba.id, `(document.body?.innerText ?? "").includes(${JSON.stringify(e.texto)})`).catch(() => false);
      if (achou) return { estavel: true, ms: Date.now() - inicio };
      await dormir(200);
    }
    throw new Falha("tempo_esgotado", e.alvo ? "o elemento esperado não apareceu a tempo" : "o texto esperado não apareceu a tempo");
  },

  async print(bot, p) {
    const aba = await abaDe(bot);
    return { jpeg: await imagem(aba.id, p?.paginaInteira === true) };
  },

  async texto(bot, alvo) {
    const aba = await abaDe(bot);
    // definido em 2026-12-14: o texto de uma página vai até 200 mil caracteres.
    if (!alvo) return String((await avaliar(bot, aba.id, "(document.body?.innerText ?? '').slice(0, 200000)")) ?? "");
    const objectId = await objetoDe(bot, aba.id, alvo);
    return String((await chamar(aba.id, objectId, function () { return (this.innerText ?? this.textContent ?? "").slice(0, 200000); })) ?? "");
  },

  async obter(bot, oQue, alvo, nome) {
    const aba = await abaDe(bot);
    if (oQue === "url") return (await chrome.tabs.get(aba.id)).url ?? "";
    if (oQue === "titulo") return (await chrome.tabs.get(aba.id)).title ?? "";
    if (oQue === "quantos") {
      if (!alvo || ehRef(alvo)) throw new Falha("alvo_invalido", "quantos pede um seletor CSS");
      try { return await avaliar(bot, aba.id, `document.querySelectorAll(${JSON.stringify(alvo)}).length`); } catch { throw new Falha("alvo_invalido", "seletor inválido"); }
    }
    if (oQue === "html" && !alvo) return String(await avaliar(bot, aba.id, "document.documentElement.outerHTML.slice(0, 200000)"));
    if (!alvo) throw new Falha("alvo_invalido", `${oQue} pede um alvo`);
    const objectId = await objetoDe(bot, aba.id, alvo);
    if (oQue === "valor") return chamar(aba.id, objectId, function () { return this.type === "password" ? "" : String(this.value ?? this.textContent ?? ""); });
    if (oQue === "atributo") return chamar(aba.id, objectId, function (n) { return this.getAttribute(n); }, [nome ?? ""]);
    if (oQue === "html") return chamar(aba.id, objectId, function () { return this.outerHTML.slice(0, 200000); });
    return chamar(aba.id, objectId, function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  },

  async estilos(bot, alvo) {
    const aba = await abaDe(bot);
    const objectId = await objetoDe(bot, aba.id, alvo);
    return chamar(aba.id, objectId, function () {
      const s = getComputedStyle(this);
      const saida = {};
      for (const p of ["display", "visibility", "opacity", "color", "background-color", "font-family", "font-size", "font-weight", "line-height", "text-align", "width", "height", "margin", "padding", "border", "border-radius", "position", "z-index", "cursor", "overflow"]) saida[p] = s.getPropertyValue(p);
      return saida;
    });
  },

  async arrastar(bot, de, para) {
    const aba = await abaDe(bot);
    const a = await centroDe(aba.id, await objetoDe(bot, aba.id, de));
    const b = await centroDe(aba.id, await objetoDe(bot, aba.id, para));
    await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x, y: a.y });
    await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", buttons: 1, clickCount: 1 });
    for (let passo = 1; passo <= 8; passo++) await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + ((b.x - a.x) * passo) / 8, y: a.y + ((b.y - a.y) * passo) / 8, button: "left", buttons: 1 });
    await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 });
    return assentar(aba.id);
  },

  async mouse(bot, m) {
    const aba = await abaDe(bot);
    if (m.acao === "mover") await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseMoved", x: m.x, y: m.y });
    else if (m.acao === "clicar") await cliqueEm(aba.id, m.x, m.y);
    else await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseWheel", x: m.x, y: m.y, deltaX: 0, deltaY: m.delta ?? 600 });
    return assentar(aba.id);
  },

  async historico(bot, acao) {
    const aba = await abaDe(bot);
    bot.quadro = null;
    bot.refs.clear();
    if (acao === "recarregar") await cdp(aba.id, "Page.reload");
    else {
      const h = await cdp(aba.id, "Page.getNavigationHistory");
      const destino = h.entries?.[h.currentIndex + (acao === "voltar" ? -1 : 1)];
      if (!destino) throw new Falha("acao_falhou", acao === "voltar" ? "não há página anterior nesta aba" : "não há página seguinte nesta aba");
      await conferirSite(destino.url);
      await cdp(aba.id, "Page.navigateToHistoryEntry", { entryId: destino.id });
    }
    await esperarCarregar(aba.id);
    return assentar(aba.id);
  },

  async abas(bot) {
    const saida = [];
    for (const a of bot.abas) {
      const aba = await chrome.tabs.get(a.tabId).catch(() => null);
      if (aba) saida.push({ id: a.id, targetId: String(a.tabId), titulo: aba.title ?? "", url: aba.url ?? "", ativa: a.tabId === bot.ativa });
    }
    return saida;
  },

  async abaNova(bot, url) {
    if (url) await conferirSite(url);
    const tabId = await criarAba(bot, url || "about:blank");
    await anexar(tabId);
    if (url) await esperarCarregar(tabId);
  },

  async abaTrocar(bot, id) {
    const a = bot.abas.find((x) => x.id === id);
    if (!a) throw new Falha("alvo_invalido", `o bot não tem a aba ${id}: veja as dele com navegador_abas`);
    bot.ativa = a.tabId;
    bot.quadro = null;
    bot.refs.clear();
    await guardar();
  },

  async abaFechar(bot, id) {
    const a = id ? bot.abas.find((x) => x.id === id) : bot.abas.find((x) => x.tabId === bot.ativa);
    if (!a) throw new Falha("alvo_invalido", id ? `o bot não tem a aba ${id}` : "nenhuma aba aberta");
    await soltar(a.tabId);
    await chrome.tabs.remove(a.tabId).catch(() => {});
    bot.abas = bot.abas.filter((x) => x !== a);
    if (bot.ativa === a.tabId) { bot.ativa = bot.abas[bot.abas.length - 1]?.tabId ?? null; bot.quadro = null; bot.refs.clear(); }
    await guardar();
  },

  async quadro(bot, alvo) {
    const aba = await abaDe(bot);
    if (alvo === null) { bot.quadro = null; bot.refs.clear(); return; }
    bot.quadro = null;
    const objectId = await objetoDe(bot, aba.id, alvo);
    const no = (await cdp(aba.id, "DOM.describeNode", { objectId })).node;
    const frameId = no?.frameId && no.contentDocument ? no.contentDocument.frameId ?? no.frameId : no?.frameId;
    if (!no || !/^i?frame$/i.test(no.nodeName ?? "") || !frameId) throw new Falha("alvo_invalido", "esse elemento não é um iframe");
    if (!anexadas.get(aba.id)?.contextos.has(frameId)) throw new Falha("indisponivel", "esse iframe é de outro site e ainda não é alcançado no Chrome da pessoa; use o clique por posição (navegador_pixel) nele");
    bot.quadro = frameId;
    bot.refs.clear();
  },

  async dialogo(bot, aceitar, texto) {
    const aba = await abaDe(bot, { semPagina: true });
    const a = anexadas.get(aba.id);
    if (!a?.dialogo) throw new Falha("acao_falhou", "não há janela do site aberta agora");
    await cdp(aba.id, "Page.handleJavaScriptDialog", { accept: aceitar === true, ...(typeof texto === "string" ? { promptText: texto } : {}) });
    a.dialogo = null;
    return assentar(aba.id);
  },

  async procurar(bot, p) {
    const aba = await abaDe(bot);
    let objectId;
    if (p.por === "placeholder") {
      const r = await avaliar(bot, aba.id, `[...document.querySelectorAll("[placeholder]")].find((e) => e.getAttribute("placeholder").toLowerCase().includes(${JSON.stringify(p.valor.toLowerCase())})) ?? null`, { porValor: false });
      objectId = r?.objectId;
    } else {
      const backendNodeId = procurarNaArvore(await nosDaArvore(bot, aba.id), p);
      if (backendNodeId !== null) objectId = await objetoDoBackend(aba.id, backendNodeId);
    }
    if (!objectId) throw new Falha("alvo_invalido", "não achei esse elemento na página");
    if (p.acao === "preencher") await preencherObjeto(aba.id, objectId, p.texto ?? "");
    else {
      const c = await centroDe(aba.id, objectId);
      if (p.acao === "clicar") await cliqueEm(aba.id, c.x, c.y);
      else await cdp(aba.id, "Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y });
    }
    return assentar(aba.id);
  },

  async avaliar(bot, expressao) {
    const aba = await abaDe(bot);
    const v = await avaliar(bot, aba.id, expressao);
    return v === undefined ? null : v;
  },

  async focado(bot) {
    const aba = await abaDe(bot);
    const r = await avaliar(bot, aba.id, JS_FOCADO);
    return r && typeof r.papel === "string" ? { papel: r.papel, nome: String(r.nome ?? "") } : null;
  },

  async descreverElemento(bot, ponto) {
    const aba = await abaDe(bot);
    return (await avaliar(bot, aba.id, jsDescreverElemento(ponto))) ?? null;
  },

  async url(bot) {
    const aba = await abaDe(bot, { semPagina: true });
    return aba.url ?? "";
  },

  async camposDeLogin(bot) {
    const aba = await abaDe(bot);
    const r = (await avaliar(bot, aba.id, JS_CAMPOS_LOGIN)) ?? {};
    return { usuario: r.usuario === true, senha: r.senha === true, codigo: r.codigo === true };
  },

  /** O segredo (do cofre, do código de uso único) entra como digitação e não volta em resposta nenhuma. */
  async inserirTexto(bot, alvo, texto) {
    const aba = await abaDe(bot);
    if (alvo !== null) {
      const objectId = await objetoDe(bot, aba.id, alvo).catch(() => null);
      if (!objectId) throw new Falha("alvo_invalido", "não consegui focar o campo");
      await chamar(aba.id, objectId, function () { this.focus(); });
    }
    await cdp(aba.id, "Input.insertText", { text: texto });
  },

  /** A janela é da pessoa: o bot não muda o tamanho dela. */
  async tamanho() {},

  /** O turno acabou (ou o lugar mudou): a faixa do depurador some e o grupo se recolhe. As abas ficam para a pessoa ver. */
  async fechar(bot) {
    for (const a of bot.abas) await soltar(a.tabId);
    bot.quadro = null;
    bot.refs.clear();
    await recolherGrupo();
  },

  baixar: SEM_SUPORTE("Baixar arquivo"),
  pdf: SEM_SUPORTE("Salvar a página em PDF"),
  enviarArquivo: SEM_SUPORTE("Enviar arquivo a um site"),
  lerRecurso: SEM_SUPORTE("Ler um arquivo baixado"),
  definirCookies: SEM_SUPORTE("Trazer um login de fora (o Chrome da pessoa já tem os logins dela)"),
};

/** As operações que a extensão executa (o teste confere com `OPERACOES_MOTOR_NAVEGADOR` do contrato). */
export const OPERACOES_DA_EXTENSAO = Object.keys(OPERACOES);

/** Um comando `motor` do servidor. Devolve o valor da operação, ou lança `Falha`. */
export async function executar(comando) {
  const op = OPERACOES[comando.operacao];
  if (!op) throw new Falha("indisponivel", `operação desconhecida: ${String(comando.operacao).slice(0, 40)}`);
  if (comando.perfil === "incognito") throw new Falha("indisponivel", "a aba anônima não existe no Chrome da pessoa; abra no perfil comum");
  if (comando.prazoEm <= Date.now()) throw new Falha("tempo_esgotado", "o prazo venceu antes de o Chrome começar; nada foi executado");
  const bot = botDe(comando.agenteId);
  const args = Array.isArray(comando.args) ? comando.args : [];
  return op(bot, ...args);
}

/** "Parar tudo": o depurador sai de todas as abas (a faixa some) e os bots ficam sem agir até a pessoa retomar. */
export async function soltarTudo() {
  for (const tabId of [...anexadas.keys()]) await soltar(tabId);
  for (const b of bots.values()) { b.quadro = null; b.refs.clear(); }
  await recolherGrupo();
}
