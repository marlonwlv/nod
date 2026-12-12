import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarCatcherDriver } from "../../src/adapters/executor/drivers/catcher.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import type { MimeMidia } from "../../src/contracts/anexo.ts";
import type { EstadoOnboarding } from "../../src/contracts/onboarding.ts";
import { anexosRepo } from "../../src/repositories/anexos.repo.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * XUM-85 (QA do PR #544, 2026-12-12): o vídeo da tarefa no Chrome real, no que o entregas-card-chrome não cobre. Dois
 * vídeos no mesmo comentário (um toca, depois o outro, com o quadro regravando no meio), o pausado no meio que fica onde
 * parou, o Esc saindo da tela cheia sem fechar o card, o vídeo cuja src não decodifica (a tarefa segue), a lateral tocando
 * quando chega um comentário, a capa no tema escuro e o teclado (Tab até o player, espaço toca e pausa). Sem a web
 * montada (`npx vite build`) ou sem Chrome, pula.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("vídeo da tarefa: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
type NoCdp = { nodeId: number; nodeName: string; attributes?: string[]; children?: NoCdp[]; shadowRoots?: NoCdp[] };
type Caixa = { x: number; y: number; w: number; h: number };
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TITULO = "Card com dois vídeos";
const MP4 = readFileSync(join(process.cwd(), "tests/fixtures/midia/curto.mp4"));
/** O mesmo mp4 com uma caixa `free` de 16 bytes no fim: toca igual, mas outro sha256 (o mesmo sha no turno é deduplicado). */
const MP4_B = Buffer.concat([MP4, Buffer.from([0, 0, 0, 16, 0x66, 0x72, 0x65, 0x65, 0, 0, 0, 0, 0, 0, 0, 0])]);
/** Um "mp4" que não decodifica: o player mostra o erro dele e a tarefa segue. */
const QUEBRADO = Buffer.from("isto não é um vídeo, só bytes com o mime errado".repeat(8));

const midias: { nome: string; mime: MimeMidia; bytes: Buffer }[] = [
  { nome: "primeiro.mp4", mime: "video/mp4", bytes: MP4 },
  { nome: "segundo.mp4", mime: "video/mp4", bytes: MP4_B },
  { nome: "quebrado.mp4", mime: "video/mp4", bytes: QUEBRADO },
];

descrever("tarefa do quadro: o vídeo que toca no card, nos cantos (Chrome real, XUM-85)", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;
  const agentes: string[] = [];
  const conversas: string[] = [];
  let agenteId = "";
  let conversaId = "";

  beforeAll(async () => {
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: WEB }, drivers: ({ urlNod }) => [criarCatcherDriver({ urlNod, atrasoMs: 0 })] });
    const onb = await srv.json<EstadoOnboarding>("GET", "onboarding");
    if (onb.guia) { agentes.push(onb.guia.id); conversas.push(onb.guia.conversaId); agenteId = onb.guia.id; conversaId = onb.guia.conversaId; }
    await srv.json("POST", "onboarding/concluir", {});
    await srv.json("PUT", "preferencias", { experimentos: { quadro: true } });
    dir = mkdtempSync(join(tmpdir(), "video-da-tarefa-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9850 + (process.pid % 100), join(dir, "perfil")));
    await cdp.enviar("Page.enable");
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const u = new URL(srv.url);
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(srv.pessoa.cookie), domain: u.hostname, path: "/" });
  }, 120_000);

  afterAll(async () => {
    cdp?.fechar();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (!srv) return;
    await srv.json("DELETE", `agentes/${agenteId}/quadro`).catch(() => {});
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes, conversas }).catch(() => {});
  });

  const esperarAte = async (expr: string, ms = 10_000): Promise<boolean> => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await avaliar<boolean>(cdp, expr)) return true; await espera(150); } return false; };
  const escopo = () => ({ tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId });

  /** Os botões do próprio player, na sombra do navegador (DOM.getDocument com pierce). */
  const nativos = async (chave: string): Promise<Record<string, Caixa>> => {
    const { root } = (await cdp.enviar("DOM.getDocument", { depth: -1, pierce: true })) as { root: NoCdp };
    const achar = (n: NoCdp, f: (n: NoCdp) => boolean): NoCdp | null => { if (f(n)) return n; for (const k of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) { const r = achar(k, f); if (r) return r; } return null; };
    const attr = (n: NoCdp, a: string): string | undefined => { const l = n.attributes ?? []; const i = l.indexOf(a); return i >= 0 ? l[i + 1] : undefined; };
    const video = achar(root, (n) => n.nodeName === "VIDEO" && attr(n, "data-video") === chave);
    const out: Record<string, Caixa> = {};
    if (!video) return out;
    const botoes = { play: "-webkit-media-controls-play-button", cheia: "-webkit-media-controls-fullscreen-button" };
    for (const [nome, pseudo] of Object.entries(botoes)) {
      const n = achar(video, (x) => attr(x, "pseudo") === pseudo);
      if (!n) continue;
      try {
        const { model } = (await cdp.enviar("DOM.getBoxModel", { nodeId: n.nodeId })) as { model: { border: number[]; width: number; height: number } };
        if (model.width > 0 && model.height > 0) out[nome] = { x: (model.border[0]! + model.border[4]!) / 2, y: (model.border[1]! + model.border[5]!) / 2, w: model.width, h: model.height };
      } catch { /* sem caixa: escondido */ }
    }
    return out;
  };
  const clicar = async (p: { x: number; y: number }): Promise<void> => {
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y });
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
    await cdp.enviar("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
  };
  const tecla = async (key: string, code: string, vk: number, text?: string): Promise<void> => {
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  };
  /** A cor média de um pedaço do player na tela (a foto da página, lida num canvas da própria página). */
  const corMedia = async (sel: string): Promise<[number, number, number]> => {
    const r = await avaliar<{ x: number; y: number; w: number; h: number }>(cdp, `(() => { const b = ${sel}.getBoundingClientRect(); return { x: b.left + b.width * 0.1, y: b.top + b.height * 0.1, w: b.width * 0.3, h: b.height * 0.3 }; })()`);
    const { data } = (await cdp.enviar("Page.captureScreenshot", { format: "png", clip: { ...r, width: r.w, height: r.h, scale: 1 } })) as { data: string };
    return avaliar<[number, number, number]>(cdp, `new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const x = c.getContext("2d"); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let s = [0, 0, 0]; for (let k = 0; k < d.length; k += 4) { s[0] += d[k]; s[1] += d[k + 1]; s[2] += d[k + 2]; } const n = d.length / 4; ok(s.map((v) => Math.round(v / n))); }; i.src = "data:image/png;base64,${data}"; })`);
  };
  const comentar = (tarefaId: string, texto: string) => srv.json("POST", `agentes/${agenteId}/quadro/tarefas/${tarefaId}/comentarios`, { texto });
  const chegou = (texto: string) => esperarAte(`[...document.querySelectorAll(".ta-com")].some((x) => x.textContent.includes(${JSON.stringify(texto)}))`);

  it("dois vídeos, pausa no meio, Esc, src quebrada, lateral tocando, tema escuro e teclado", async () => {
    await srv.json("POST", `agentes/${agenteId}/quadro`, {});
    const criada = await srv.json<{ quadro: { tarefas: { id: string; titulo: string }[] } }>("POST", `agentes/${agenteId}/quadro/tarefas`, { titulo: TITULO, status: "backlog" });
    const tarefaId = criada.quadro.tarefas.find((t) => t.titulo === TITULO)!.id;
    const comentario = { tipo: "comentar", tarefa: tarefaId, texto: "/note Os dois vídeos e o que quebrou.", anexos: midias.map((m) => m.nome) };
    const pedido = ["Entregue os vídeos no card.", "[[delta: Vou anexar.]]", "[[espera: 4000]]", `[[tool: gerir_quadro ${JSON.stringify({ acoes: [comentario] })}]]`, "[[texto: Pronto.]]"].join("\n");
    await srv.json("POST", `conversas/${conversaId}/mensagens`, { texto: pedido });
    const turno = async () => abrirTxEscopada(srv.db, escopo())(async (trx) => (await trx<{ id: string; conversa_id: string }[]>`select id, conversa_id from turnos where conversa_id = ${conversaId} and estado = 'despachando' limit 1`)[0] ?? null);
    let vivo: { id: string; conversa_id: string } | null = null;
    for (let i = 0; i < 100 && !vivo; i++) { vivo = await turno(); if (!vivo) await espera(50); }
    expect(vivo).not.toBeNull();
    await abrirTxEscopada(srv.db, escopo())(async (trx) => {
      const repo = anexosRepo(trx, escopo());
      for (const m of midias) {
        await repo.criarDoBot({ conversaId: vivo!.conversa_id, turnoId: vivo!.id, machineId: null, nome: m.nome, mime: m.mime, conteudo: m.bytes, tamanho: m.bytes.length, semBytes: false, caminhoRelativo: `Guia/${m.nome}`, sha256: createHash("sha256").update(m.bytes).digest("hex"), largura: 128, altura: 72, duracaoMs: 8000 });
      }
    });
    const lidos = async () => srv.json<{ comentarios: unknown[]; entregas?: unknown[] }>("GET", `agentes/${agenteId}/quadro/tarefas/${tarefaId}/comentarios`);
    let n = 0;
    for (let i = 0; i < 120 && n === 0; i++) { n = (await lidos()).comentarios.length; if (!n) await espera(250); }
    expect(n).toBe(1);
    expect((await lidos()).entregas).toHaveLength(3);

    // Tema escuro escolhido antes de abrir (como o index.html aplica).
    await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
    expect(await esperarAte(`!!document.querySelector(".app")`, 15_000)).toBe(true);
    await avaliar(cdp, `localStorage.setItem("nod.tema", "escuro")`);
    await cdp.enviar("Page.reload", {});
    expect(await esperarAte(`!!document.querySelector(".app") && document.documentElement.dataset.theme === "dark"`, 15_000)).toBe(true);
    const abrirCard = `(() => { const b = document.createElement("button"); b.dataset.act = "abrir-tarefa-quadro"; b.dataset.agente = ${JSON.stringify(agenteId)}; b.dataset.tarefa = ${JSON.stringify(tarefaId)}; document.body.append(b); b.click(); b.remove(); return true; })()`;
    await avaliar(cdp, abrirCard);
    await esperarAte(`!![...document.querySelectorAll("button, [role=tab]")].find((x) => x.textContent.trim() === "Quadro")`, 10_000);
    await avaliar(cdp, `[...document.querySelectorAll("button, [role=tab]")].find((x) => x.textContent.trim() === "Quadro")?.click()`);
    await espera(800);
    if (!(await avaliar<boolean>(cdp, `!!document.querySelector('.ta-lado-sec[data-sec="ent"]')`))) await avaliar(cdp, abrirCard);
    expect(await esperarAte(`!!document.querySelector('.ta-lado-sec[data-sec="ent"]') && document.querySelectorAll(".ta-com video.ta-arq-player").length === 3`, 20_000)).toBe(true);

    const com = `[...document.querySelectorAll(".ta-com")].find((x) => x.textContent.includes("o que quebrou"))`;
    const vA = `${com}.querySelectorAll('video.ta-arq-player')[0]`;
    const vB = `${com}.querySelectorAll('video.ta-arq-player')[1]`;
    const vQ = `${com}.querySelectorAll('video.ta-arq-player')[2]`;
    // Marcas nos nós: o mesmo nó segue depois de cada redesenho.
    await avaliar(cdp, `(() => { const c = ${com}.querySelectorAll("video.ta-arq-player"); c[0].__m = "A"; c[1].__m = "B"; c[2].__m = "Q"; })()`);

    // Tema escuro: a capa (o 1º quadro, cinza no fixture) aparece antes do play; nunca branco, nunca o preto do fundo.
    expect(await esperarAte(`${vA}.readyState >= 2 && ${vB}.readyState >= 2 && ${vA}.paused && ${vB}.paused`, 10_000)).toBe(true);
    await avaliar(cdp, `${vA}.scrollIntoView({ block: "center" })`);
    await espera(500);
    const capa = await corMedia(vA);
    expect.soft(Math.max(...capa), `capa no escuro ${capa}`).toBeLessThan(200);
    expect.soft(Math.max(...capa), `capa no escuro ${capa}`).toBeGreaterThan(40);
    // A src quebrada: o player dá erro, fica preto (nunca branco) e o resto da tarefa segue.
    expect(await esperarAte(`!!${vQ}.error`, 10_000)).toBe(true);
    await avaliar(cdp, `${vQ}.scrollIntoView({ block: "center" })`);
    await espera(300);
    const quebrado = await corMedia(vQ);
    expect.soft(Math.max(...quebrado), `player quebrado ${quebrado}`).toBeLessThan(60);

    // Dois vídeos: o ▶ do primeiro toca; o quadro regrava; o ▶ do segundo toca; regrava de novo.
    await avaliar(cdp, `${vA}.scrollIntoView({ block: "center" })`);
    await espera(300);
    const a1 = await nativos(await avaliar<string>(cdp, `${vA}.dataset.video`));
    await clicar(a1.play!);
    expect(await esperarAte(`!${vA}.paused && ${vA}.currentTime > 0.4`, 10_000)).toBe(true);
    await comentar(tarefaId, "Primeiro redesenho.");
    expect(await chegou("Primeiro redesenho.")).toBe(true);
    expect(await avaliar(cdp, `({ a: ${vA}.__m, b: ${vB}.__m, q: ${vQ}.__m, tocaA: !${vA}.paused })`)).toEqual({ a: "A", b: "B", q: "Q", tocaA: true });
    await avaliar(cdp, `${vB}.scrollIntoView({ block: "center" })`);
    await espera(300);
    const b1 = await nativos(await avaliar<string>(cdp, `${vB}.dataset.video`));
    await clicar(b1.play!);
    expect(await esperarAte(`!${vB}.paused && ${vB}.currentTime > 0.4`, 10_000)).toBe(true);
    await comentar(tarefaId, "Segundo redesenho.");
    expect(await chegou("Segundo redesenho.")).toBe(true);
    expect(await avaliar(cdp, `({ a: ${vA}.__m, b: ${vB}.__m, tocaB: !${vB}.paused, cheia: !!document.fullscreenElement, luz: !!document.querySelector(".luz") })`)).toEqual({ a: "A", b: "B", tocaB: true, cheia: false, luz: false });

    // Pausado no meio: o redesenho não o move nem o toca.
    await avaliar(cdp, `(() => { ${vA}.pause(); ${vB}.pause(); })()`);
    await espera(200);
    const tA = await avaliar<number>(cdp, `${vA}.currentTime`);
    expect(tA).toBeGreaterThan(0.4);
    await cdp.enviar("Network.enable");
    const pedidos: string[] = [];
    const parar = cdp.ouvir("Network.requestWillBeSent", (p) => { const u = (p["request"] as { url: string }).url; if (u.includes("/anexos/")) pedidos.push(u); });
    await comentar(tarefaId, "Redesenho com os dois pausados.");
    expect(await chegou("Redesenho com os dois pausados.")).toBe(true);
    await espera(1_000);
    parar();
    expect(await avaliar(cdp, `({ m: ${vA}.__m, pausado: ${vA}.paused, t: ${vA}.currentTime })`)).toEqual({ m: "A", pausado: true, t: tA });

    // Teclado: Tab até o player e espaço toca; espaço de novo pausa (o atalho do quadro não engole a tecla).
    await avaliar(cdp, `(() => { const todos = [...document.querySelectorAll("a[href], button, input, textarea, select, video[controls], [tabindex]")].filter((e) => e.tabIndex >= 0 && e.offsetParent); const i = todos.indexOf(${vB}); todos[i - 1].focus(); return i; })()`);
    for (let i = 0; i < 4 && !(await avaliar<boolean>(cdp, `document.activeElement === ${vB}`)); i++) await tecla("Tab", "Tab", 9);
    expect(await avaliar<boolean>(cdp, `document.activeElement === ${vB}`)).toBe(true);
    await tecla(" ", "Space", 32, " ");
    expect.soft(await esperarAte(`!${vB}.paused`, 3_000), "espaço toca").toBe(true);
    await espera(600);
    await tecla(" ", "Space", 32, " ");
    expect.soft(await esperarAte(`${vB}.paused`, 3_000), "espaço pausa").toBe(true);
    expect.soft(await avaliar<boolean>(cdp, `document.activeElement === ${vB} && !!document.querySelector(".ta-lado-sec")`), "foco segue no player, card aberto").toBe(true);

    // Esc sai da tela cheia do player e o card continua aberto.
    await avaliar(cdp, `${vA}.scrollIntoView({ block: "center" })`);
    await espera(300);
    const a2 = await nativos(await avaliar<string>(cdp, `${vA}.dataset.video`));
    await clicar(a2.cheia!);
    expect(await esperarAte(`document.fullscreenElement === ${vA}`, 5_000)).toBe(true);
    await espera(400);
    await tecla("Escape", "Escape", 27);
    const saiuPeloEsc = await esperarAte(`!document.fullscreenElement`, 3_000);
    if (!saiuPeloEsc) {
      // O Chrome headless não trata o Esc do navegador: registra e sai pelo próprio ⛶.
      const a3 = await nativos(await avaliar<string>(cdp, `${vA}.dataset.video`));
      await clicar(a3.cheia!);
      expect(await esperarAte(`!document.fullscreenElement`, 5_000)).toBe(true);
    }
    expect.soft(await avaliar<boolean>(cdp, `!!document.querySelector('.ta-lado-sec[data-sec="ent"]') && ${vA}.__m === "A"`), "Esc não fecha o card").toBe(true);

    // A lateral tocando quando chega um comentário: o mesmo nó, tocando, sem voltar ao começo.
    const ent = `document.querySelector('.ta-lado-sec[data-sec="ent"]')`;
    const linha = `${ent}.querySelector('[data-act="entrega-tocar"]')`;
    await avaliar(cdp, `${linha}.scrollIntoView({ block: "center" })`);
    await clicar(await avaliar<{ x: number; y: number }>(cdp, `(() => { const r = ${linha}.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`));
    const vL = `${ent}.querySelector('.ta-ent-tocando video.ta-arq-player')`;
    expect(await esperarAte(`!!${vL} && !${vL}.paused && ${vL}.currentTime > 0.4`, 10_000)).toBe(true);
    await avaliar(cdp, `(() => { const v = ${vL}; v.__m = "L"; })()`);
    // Os players novos que o redesenho descarta (o mesmo nó volta no lugar deles) não podem tocar escondidos.
    await avaliar(cdp, `(() => { window.__descartados = []; const o = new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) { if (n.nodeName === "VIDEO") window.__descartados.push(n); else if (n.querySelectorAll) window.__descartados.push(...n.querySelectorAll("video")); } }); o.observe(document.body, { childList: true, subtree: true }); window.__obs = o; })()`);
    const tL = await avaliar<number>(cdp, `${vL}.currentTime`);
    await comentar(tarefaId, "Chega com a lateral tocando.");
    expect(await chegou("Chega com a lateral tocando.")).toBe(true);
    expect(await avaliar(cdp, `({ m: ${vL}.__m, tocando: !${vL}.paused })`)).toEqual({ m: "L", tocando: true });
    expect(await avaliar<number>(cdp, `${vL}.currentTime`)).toBeGreaterThan(tL);
    await espera(2_000);
    const fantasmas = await avaliar<{ n: number; tocando: number; src: number }>(cdp, `(() => { const d = window.__descartados.filter((v) => !v.isConnected && !v.__m); return { n: d.length, tocando: d.filter((v) => !v.paused).length, src: d.filter((v) => v.networkState === 2 || v.readyState > 0).length }; })()`);
    expect.soft(fantasmas.tocando, "player descartado tocando escondido").toBe(0);
  }, 180_000);
});
