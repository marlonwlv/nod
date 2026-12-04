import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import type { ContaIa, ContasIaDto } from "../../src/contracts/contas-ia.ts";
import type { MaquinaDto } from "../../src/contracts/maquina.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { renderContaPagina } from "../../web/telas/config-conta.ts";
import { renderListaDeContas, UI_CONTAS_INICIAL, type UiContas } from "../../web/telas/contas-lista.ts";

/**
 * XUM-26 (pedido do Marlon, 2026-12-02): em Ajustes → IA → "ChatGPT · Assinaturas GFK", a migalha "‹ Provedores de IA /
 * ChatGPT · Assinaturas GFK" só voltava pela seta; clicar no texto "Provedores de IA" não fazia nada. Aqui, no Chromium
 * com os estilos reais, o clique de mouse de verdade (CDP) cai no meio do texto e tem de levar de volta à lista, com a
 * mãozinha, o hover em --ink-2, o foco visível e Enter/Espaço — no computador e no celular. A delegação de cliques é a
 * do main.ts (`closest("[data-act]")`), reproduzida no harness.
 */
const chrome = (() => { try { return acharChrome(); } catch { return null; } })();
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("o CI precisa do Chromium para conferir a migalha dos Ajustes");
const descrever = chrome ? describe : describe.skip;

const AGORA = Date.UTC(2026, 11, 2, 16, 0);
const VM = "11111111-1111-4111-8111-111111111111";
const GFK = "aaaaaaaa-0000-4000-8000-000000000001";
const maquinas: MaquinaDto[] = [{ id: VM, nome: "nod-motor-teste", prefixo: VM.slice(0, 8), criadaEm: 1, ultimoUsoEm: null, conectada: true, plataforma: "linux", ias: {}, gh: false }];
const conta: ContaIa = {
  id: GFK, ia: "codex-cli", impressao: "a".repeat(64), apelido: "Assinaturas GFK", email: null, organizacao: null, plano: "Pro", corporativa: false, posicao: 1,
  entraNaTrocaAutomatica: true, noLimiteAte: null, maquinas: [{ maquinaId: VM, nome: "nod-motor-teste", estado: "pronta" }],
  cota: { cincoHoras: { utilizacao: 0.2, renovaEm: AGORA + 3_600_000 }, semana: { utilizacao: 0.4, renovaEm: AGORA + 86_400_000 }, situacao: "livre", voltaEm: null, medidoEm: AGORA - 60_000 },
};
const contas: ContasIaDto = { disponivel: true, modo: "automatico", contas: [conta] };
const tela = (ui: Partial<UiContas>) => renderListaDeContas({ contas, maquinas, detalhes: null, agora: AGORA, noApp: false, botsNaMaquina: () => [], cartaoDoMac: () => "", ui: { ...UI_CONTAS_INICIAL, ...ui } });
const LISTA = tela({});

/** As ações de volta e o que cada uma desenha (o main.ts faz o mesmo via estado). */
const VOLTAS = { "cl-fechar-conta": LISTA, "cl-nova-fechar": LISTA, "cfg-conta-voltar": `<section class="cfg-conta"><p id="lista-da-conta">Conta</p></section>` };
const HARNESS = `window.__acoes = []; document.addEventListener("click", (ev) => {
  const el = ev.target.closest("[data-act]"); if (!el) return; window.__acoes.push(el.dataset.act);
  const html = ${JSON.stringify(VOLTAS)}[el.dataset.act]; if (html !== undefined) document.querySelector("#app").innerHTML = html;
});`;

/** O centro do texto "Provedores de IA" (do nó de texto, não do botão), onde o dedo/mouse da pessoa cai. */
const CENTRO_DO_TEXTO = (texto: string) => `(() => {
  const w = document.createTreeWalker(document.querySelector(".cl-np-cab, .cfg-conta-pagina"), NodeFilter.SHOW_TEXT);
  let n; while ((n = w.nextNode())) if (n.textContent.trim() === ${JSON.stringify(texto)}) break;
  if (!n) return null; const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect();
  const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  return { x: b.left + b.width / 2, y: b.top + b.height / 2, cursor: getComputedStyle(el).cursor };
})()`;

descrever("Migalha dos Ajustes clicável (Chrome real)", () => {
  let cdp: Cdp;
  let processoChrome: ChildProcess;
  let perfil: string;

  beforeAll(async () => {
    perfil = mkdtempSync(join(tmpdir(), "nod-migalha-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp, chrome: processoChrome } = await abrirChrome(9950 + (process.pid % 40), perfil));
    await cdp.enviar("Page.enable");
    const estilos = [...readFileSync("web/index.html", "utf8").matchAll(/href="\/([^"]+\.css)"/g)].map((m) => `web/${m[1]}`).filter(existsSync);
    const css = estilos.map((p) => readFileSync(p, "utf8")).join("\n");
    await avaliar(cdp, `document.open();document.write(${JSON.stringify(`<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style><main id="app" class="espaco-corpo"></main>`)});document.close()`);
    await avaliar(cdp, HARNESS);
  }, 30_000);

  afterAll(async () => {
    const saiu = processoChrome?.exitCode === null && processoChrome.signalCode === null
      ? new Promise<void>((ok) => processoChrome.once("exit", () => ok()))
      : Promise.resolve();
    cdp?.fechar();
    await saiu;
    if (perfil) rmSync(perfil, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
  });

  const abrir = async (html: string, celular = false) => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: celular ? 390 : 1100, height: 800, deviceScaleFactor: 1, mobile: celular });
    await cdp.enviar("Emulation.setTouchEmulationEnabled", { enabled: celular });
    if (!celular) await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 790 });
    await avaliar(cdp, `(() => { window.__acoes = []; const a = document.querySelector("#app"); a.style.width = ${JSON.stringify(celular ? "auto" : "639px")}; a.innerHTML = ${JSON.stringify(html)}; })()`);
  };
  const clicar = async (x: number, y: number) => {
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  };
  const tocar = async (x: number, y: number) => {
    await cdp.enviar("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp.enviar("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const naLista = () => avaliar<boolean>(cdp, `!!document.querySelector('[data-ordem-lista="contas"]') && !document.querySelector('[data-pagina="cl-conta"]')`);
  const tecla = async (key: string, code: string, vk: number, text: string) => {
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, text });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  };

  it('clicar no texto "Provedores de IA" volta para a lista, com a mãozinha (o pedido do Marlon)', async () => {
    await abrir(tela({ aberta: GFK }));
    expect(await avaliar<string>(cdp, `document.querySelector(".cl-nova-tit").textContent`)).toBe("ChatGPT · Assinaturas GFK");
    const p = await avaliar<{ x: number; y: number; cursor: string }>(cdp, CENTRO_DO_TEXTO("Provedores de IA"));
    expect(p.cursor).toBe("pointer");
    await clicar(p.x, p.y);
    expect(await avaliar<string[]>(cdp, "window.__acoes")).toEqual(["cl-fechar-conta"]);
    expect(await naLista()).toBe(true);
  });

  it("seta e texto são um botão só, com o aria-label, o hover em --ink-2 e a parte atual fora do botão", async () => {
    await abrir(tela({ aberta: GFK }));
    const r = await avaliar<{ botoes: number; aria: string | null; atualNoBotao: boolean; atualAcao: boolean; antes: string; ink2: string; ink3: string; x: number; y: number }>(cdp, `(() => {
      const cab = document.querySelector(".cl-np-cab"); const bt = cab.querySelector("button");
      const t = document.createElement("span"); t.style.color = "var(--ink-2)"; document.body.append(t); const ink2 = getComputedStyle(t).color;
      t.style.color = "var(--ink-3)"; const ink3 = getComputedStyle(t).color; t.remove();
      const pai = bt.querySelector(".migalha-pai"); const b = pai.getBoundingClientRect();
      return { botoes: cab.querySelectorAll("button").length, aria: bt.getAttribute("aria-label"), atualNoBotao: !!bt.querySelector("h2"),
        atualAcao: !!cab.querySelector("h2").closest("[data-act]"), antes: getComputedStyle(pai).color, ink2, ink3, x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    expect(r.botoes).toBe(1);
    expect(r.aria).toBe("Voltar para Provedores de IA");
    expect(r.atualNoBotao).toBe(false);
    expect(r.atualAcao).toBe(false);
    expect(r.antes).toBe(r.ink3);
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y });
    expect(await avaliar<string>(cdp, `getComputedStyle(document.querySelector(".migalha-pai")).color`)).toBe(r.ink2);
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 790 });
    // Clicar no nome da conta (a parte atual) não volta.
    const h = await avaliar<{ x: number; y: number }>(cdp, `(() => { const b = document.querySelector(".cl-nova-tit").getBoundingClientRect(); return { x: b.left + 10, y: b.top + b.height / 2 }; })()`);
    await clicar(h.x, h.y);
    expect(await avaliar<string[]>(cdp, "window.__acoes")).toEqual([]);
  });

  for (const [nome, args] of [["Enter", ["Enter", "Enter", 13, "\r"]], ["Espaço", [" ", "Space", 32, " "]]] as const) {
    it(`pelo teclado: Tab até a migalha, foco visível e ${nome} volta`, async () => {
      await abrir(tela({ aberta: GFK }));
      await avaliar(cdp, "document.activeElement?.blur()");
      await tecla("Tab", "Tab", 9, "");
      const foco = await avaliar<{ aria: string | null; contorno: string }>(cdp, `({ aria: document.activeElement.getAttribute("aria-label"), contorno: getComputedStyle(document.activeElement).outlineStyle })`);
      expect(foco.aria).toBe("Voltar para Provedores de IA");
      expect(foco.contorno).toBe("solid");
      await tecla(args[0], args[1], args[2], args[3]);
      expect(await naLista()).toBe(true);
    });
  }

  it('no celular (390 px), tocar no texto "Provedores de IA" volta para a lista', async () => {
    await abrir(tela({ aberta: GFK }), true);
    const p = await avaliar<{ x: number; y: number }>(cdp, CENTRO_DO_TEXTO("Provedores de IA"));
    await tocar(p.x, p.y);
    expect(await naLista()).toBe(true);
    await cdp.enviar("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  it('a Nova conta ("‹ Provedores de IA / Nova conta") também volta pelo texto', async () => {
    await abrir(tela({ nova: { ia: "claude-cli", apelido: "", maquinas: [VM] } }));
    expect(await avaliar<string>(cdp, `document.querySelector("#cl-nova-tit").textContent`)).toBe("Nova conta");
    const p = await avaliar<{ x: number; y: number; cursor: string }>(cdp, CENTRO_DO_TEXTO("Provedores de IA"));
    expect(p.cursor).toBe("pointer");
    await clicar(p.x, p.y);
    expect(await avaliar<string[]>(cdp, "window.__acoes")).toEqual(["cl-nova-fechar"]);
    expect(await naLista()).toBe(true);
  });

  it('a página da Conta ("‹ Conta") volta pelo texto, com o mesmo botão', async () => {
    await abrir(renderContaPagina("<p>Minha conta</p>"));
    expect(await avaliar<string | null>(cdp, `document.querySelector(".cfg-voltar").getAttribute("aria-label")`)).toBe("Voltar para Conta");
    const p = await avaliar<{ x: number; y: number; cursor: string }>(cdp, CENTRO_DO_TEXTO("Conta"));
    expect(p.cursor).toBe("pointer");
    await clicar(p.x, p.y);
    expect(await avaliar<string[]>(cdp, "window.__acoes")).toEqual(["cfg-conta-voltar"]);
  });
});
