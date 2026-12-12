import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
 * XUM-40 (2026-12-03): o que o bot entrega numa tarefa do quadro fica no card, guardado pelo nod. No Chrome real, pelo
 * caminho do bot: o turno segura, a mídia entra solta nele (como o upload do anexar_midia grava) e o bot comenta na
 * tarefa com `gerir_quadro comentar {anexos}`. A tarefa aberta tem de mostrar, nas Entregas e no comentário, o vídeo que
 * toca ali mesmo (XUM-85: o ▶ no card, só o ⛶ do player vai para a tela cheia; Range 206 na rota do card), a miniatura que
 * abre a tela cheia e o cartão do markdown que abre a prévia renderizada, sem executar o <script> do arquivo. Antes da XUM-40 as Entregas eram só links (o comentário não tinha
 * `anexos`). `NOD_EVIDENCIA_DIR` grava os quadros do vídeo de evidência (com as mídias de `NOD_EVIDENCIA_MIDIA`) e
 * `NOD_EVIDENCIA_MODO=antes` roda o cenário de antes (só links, como a main). Sem a web montada ou sem Chrome, pula.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("entregas no card: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
/** Um nó do DOM.getDocument (com a sombra do navegador, `pierce`): o player nativo do <video> mora nela. */
type NoCdp = { nodeId: number; nodeName: string; attributes?: string[]; children?: NoCdp[]; shadowRoots?: NoCdp[] };
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EVID = process.env.NOD_EVIDENCIA_DIR ?? "";
const MIDIA = process.env.NOD_EVIDENCIA_MIDIA ?? "";
const ANTES = process.env.NOD_EVIDENCIA_MODO === "antes";
const TITULO = "Card de exemplo · evidência visível";
/** 1×1 PNG de verdade (decodifica: a miniatura tem largura natural). */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/**
 * As mídias do cenário: as reais da evidência, ou as mínimas do fixture. O vídeo do fixture é um mp4 de verdade (8 s,
 * 128×72, 17 KB): o player precisa decodificar o 1º quadro (a capa) e tocar; um mp4 só de cabeçalho não toca (XUM-85).
 */
function midias(): { nome: string; mime: MimeMidia; bytes: Buffer; largura?: number; altura?: number; duracaoMs?: number }[] {
  const ler = (n: string) => readFileSync(join(MIDIA, n));
  return [
    { nome: "evidencia.mp4", mime: "video/mp4", bytes: MIDIA ? ler("evidencia.mp4") : readFileSync(join(process.cwd(), "tests/fixtures/midia/curto.mp4")), largura: 1280, altura: 720, duracaoMs: 8000 },
    { nome: "antes.png", mime: "image/png", bytes: MIDIA ? ler("antes.png") : PNG, largura: MIDIA ? 1200 : 1, altura: MIDIA ? 750 : 1 },
    { nome: "README.md", mime: "text/markdown", bytes: MIDIA ? ler("README.md") : Buffer.from("# Evidência\n\n- antes: só link\n- depois: no card\n\n<script>window.__xss = 1</script>\n") },
  ];
}

descrever("tarefa do quadro: as entregas do bot ficam no card (Chrome real, XUM-40)", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;
  const agentes: string[] = [];
  const conversas: string[] = [];
  let agenteId = "";
  let conversaId = "";
  let quadro = 0;

  beforeAll(async () => {
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: WEB }, drivers: ({ urlNod }) => [criarCatcherDriver({ urlNod, atrasoMs: 0 })] });
    const onb = await srv.json<EstadoOnboarding>("GET", "onboarding");
    if (onb.guia) { agentes.push(onb.guia.id); conversas.push(onb.guia.conversaId); agenteId = onb.guia.id; conversaId = onb.guia.conversaId; }
    await srv.json("POST", "onboarding/concluir", {});
    await srv.json("PUT", "preferencias", { experimentos: { quadro: true } });
    dir = mkdtempSync(join(tmpdir(), "entregas-card-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9750 + (process.pid % 100), join(dir, "perfil")));
    await cdp.enviar("Page.enable");
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const u = new URL(srv.url);
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(srv.pessoa.cookie), domain: u.hostname, path: "/" });
    if (EVID) mkdirSync(EVID, { recursive: true });
  }, 120_000);

  afterAll(async () => {
    cdp?.fechar();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (!srv) return;
    // A limpeza do e2e não conhece o quadro: sem tirá-lo antes, apagar o bot falha e a pessoa inteira fica no banco.
    await srv.json("DELETE", `agentes/${agenteId}/quadro`).catch(() => {});
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes, conversas }).catch(() => {});
  });

  const esperarAte = async (expr: string, ms = 10_000): Promise<boolean> => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await avaliar<boolean>(cdp, expr)) return true; await espera(150); } return false; };
  const escopo = () => ({ tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId });
  /** Quadros do vídeo de evidência (só com NOD_EVIDENCIA_DIR): `n` fotos, uma a cada `ms`. */
  const filmar = async (n: number, ms = 200): Promise<void> => {
    if (!EVID) return;
    for (let i = 0; i < n; i++) {
      const r = (await cdp.enviar("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(join(EVID, `q${String(quadro++).padStart(5, "0")}.png`), Buffer.from(r.data, "base64"));
      await espera(ms);
    }
  };

  it(ANTES ? "antes: o comentário do bot com links do GitHub; as Entregas só listam links" : "vídeo que toca ali mesmo (só o ⛶ vai para a tela cheia), miniatura e markdown renderizado nas Entregas e no comentário", async () => {
    await srv.json("POST", `agentes/${agenteId}/quadro`, {});
    const criada = await srv.json<{ quadro: { tarefas: { id: string; titulo: string }[] } }>("POST", `agentes/${agenteId}/quadro/tarefas`, { titulo: TITULO, status: "backlog" });
    const tarefaId = criada.quadro.tarefas.find((t) => t.titulo === TITULO)!.id;

    // O roteiro do bot (catcher): segura o turno (a mídia entra solta nele) e comenta na tarefa pelo gerir_quadro.
    const raw = "https://github.com/marlonwlv/nod/raw/refs/heads/frente/exemplo/docs/evidencias/evidencia.mp4";
    const blob = "https://github.com/marlonwlv/nod/blob/frente/exemplo/docs/evidencias/README.md";
    const comentario = ANTES
      ? { tipo: "comentar", tarefa: tarefaId, texto: `/note Entrega para avaliação: PR https://github.com/marlonwlv/nod/pull/1. Vídeo: ${raw} . Relatório: ${blob} .` }
      : { tipo: "comentar", tarefa: tarefaId, texto: "/note Entrega para avaliação: o vídeo, o print e o relatório estão aqui no card. PR https://github.com/marlonwlv/nod/pull/1", anexos: ["evidencia.mp4", "antes.png", "README.md"] };
    const pedido = ["Entregue a evidência no card.", "[[delta: Vou anexar a evidência no card.]]", "[[espera: 4000]]", `[[tool: gerir_quadro ${JSON.stringify({ acoes: [comentario] })}]]`, "[[texto: Pronto: a evidência está no card.]]"].join("\n");
    await srv.json("POST", `conversas/${conversaId}/mensagens`, { texto: pedido });

    if (!ANTES) {
      const turno = async () => abrirTxEscopada(srv.db, escopo())(async (trx) => (await trx<{ id: string; conversa_id: string }[]>`select id, conversa_id from turnos where conversa_id = ${conversaId} and estado = 'despachando' limit 1`)[0] ?? null);
      let vivo: { id: string; conversa_id: string } | null = null;
      for (let i = 0; i < 100 && !vivo; i++) { vivo = await turno(); if (!vivo) await espera(50); }
      expect(vivo).not.toBeNull();
      await abrirTxEscopada(srv.db, escopo())(async (trx) => {
        const repo = anexosRepo(trx, escopo());
        for (const m of midias()) {
          await repo.criarDoBot({ conversaId: vivo!.conversa_id, turnoId: vivo!.id, machineId: null, nome: m.nome, mime: m.mime, conteudo: m.bytes, tamanho: m.bytes.length, semBytes: false, caminhoRelativo: `Guia/evidencias/${m.nome}`, sha256: createHash("sha256").update(m.bytes).digest("hex"), ...(m.largura ? { largura: m.largura } : {}), ...(m.altura ? { altura: m.altura } : {}), ...(m.duracaoMs ? { duracaoMs: m.duracaoMs } : {}) });
        }
      });
    }

    // O comentário do bot chegou à tarefa.
    const lidos = async () => srv.json<{ comentarios: { texto: string }[]; entregas?: unknown[] }>("GET", `agentes/${agenteId}/quadro/tarefas/${tarefaId}/comentarios`);
    let n = 0;
    for (let i = 0; i < 120 && n === 0; i++) { n = (await lidos()).comentarios.length; if (!n) await espera(250); }
    expect(n).toBe(1);
    if (!ANTES) expect((await lidos()).entregas).toHaveLength(3);

    // Abre o card pela mesma ação do link nod-tarefa.
    await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
    expect(await esperarAte(`!!document.querySelector(".app")`, 15_000)).toBe(true);
    if (!ANTES) {
      // XUM-85: a conversa continua igual. As mídias do turno também estão na fala do bot, e a capa do vídeo ali segue nos
      // 320 px dela (o player da tarefa não mexe no desenho da conversa).
      const capaDaConversa = `document.querySelector("[data-mensagem] .msg-midia-vid")`;
      expect(await esperarAte(`!!${capaDaConversa}`, 10_000)).toBe(true);
      expect(await avaliar<number>(cdp, `${capaDaConversa}.getBoundingClientRect().width`)).toBeCloseTo(320, 0);
    }
    const abrirCard = `(() => { const b = document.createElement("button"); b.dataset.act = "abrir-tarefa-quadro"; b.dataset.agente = ${JSON.stringify(agenteId)}; b.dataset.tarefa = ${JSON.stringify(tarefaId)}; document.body.append(b); b.click(); b.remove(); return true; })()`;
    await avaliar(cdp, abrirCard);
    // O card abre na página Quadro do bot (a pílula Conversa | Quadro).
    await esperarAte(`!![...document.querySelectorAll("button, [role=tab]")].find((x) => x.textContent.trim() === "Quadro")`, 10_000);
    await avaliar(cdp, `[...document.querySelectorAll("button, [role=tab]")].find((x) => x.textContent.trim() === "Quadro")?.click()`);
    await espera(800);
    if (!(await avaliar<boolean>(cdp, `!!document.querySelector('.ta-lado-sec[data-sec="ent"]')`))) await avaliar(cdp, abrirCard);
    const abriu = await esperarAte(`!!document.querySelector('.ta-lado-sec[data-sec="ent"]')`, 20_000);
    if (!abriu && process.env.NOD_DEBUG_PNG) {
      const r = (await cdp.enviar("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(process.env.NOD_DEBUG_PNG, Buffer.from(r.data, "base64"));
      writeFileSync(`${process.env.NOD_DEBUG_PNG}.txt`, await avaliar<string>(cdp, `document.body.innerText.slice(0, 3000)`));
    }
    expect(abriu).toBe(true);
    await esperarAte(`document.querySelectorAll(".ta-com").length > 0`, 10_000);
    await espera(600);
    await filmar(12);

    const ent = `document.querySelector('.ta-lado-sec[data-sec="ent"]')`;
    if (ANTES) {
      const t = await avaliar<{ links: string[]; video: boolean }>(cdp, `(() => ({ links: [...${ent}.querySelectorAll("a")].map((a) => a.textContent), video: !!${ent}.querySelector("video") }))()`);
      expect(t.video).toBe(false);
      expect(t.links).toEqual(expect.arrayContaining(["evidencia.mp4", "README.md"]));
      // O "vídeo" é um link para o GitHub: a seção não mostra nada do arquivo.
      await avaliar(cdp, `${ent}.scrollIntoView({ block: "center" })`);
      await filmar(10);
      return;
    }

    // 2026-12-04 (T1 do Paper): na lateral cada arquivo é uma linha (nome, versão, hora); o player e a miniatura moram no
    // comentário que entregou.
    const com = `[...document.querySelectorAll(".ta-com")].find((x) => x.textContent.includes("estão aqui no card"))`;
    // XUM-85 (pedido corrigido em 11/12): o vídeo toca ali mesmo. O ▶ toca no card, sem abrir a luz; só o ⛶ do próprio
    // player vai para a tela cheia (Esc ou o mesmo ⛶ volta); sem o link "Tela cheia" e sem o menu ⋮; o 1º quadro é a capa.
    // `?.` depois do find: com o card redesenhando (no celular, logo depois de reabrir), o comentário ainda não existe.
    const vid = `${com}?.querySelector('video.ta-arq-player')`;
    const tela = await avaliar<{ src: string; controls: boolean; lista: string; pip: boolean; autoplay: boolean; cheia: boolean; fundo: string; img: boolean; md: boolean; noComentario: boolean; luz: string; links: string[] }>(cdp, `(() => {
      const e = ${ent};
      const c = ${com};
      const v = ${vid};
      return { src: v?.getAttribute("src") ?? "", controls: !!v?.controls, lista: v?.getAttribute("controlslist") ?? "", pip: !!v?.disablePictureInPicture, autoplay: !!v?.autoplay,
        cheia: [...(c?.querySelectorAll("button, a") ?? [])].some((x) => x.textContent.trim() === "Tela cheia"), fundo: v ? getComputedStyle(v).backgroundColor : "",
        img: !!e.querySelector('[data-act="midia-abrir"]'), md: !!e.querySelector('[data-act="previa-arquivo"]'),
        noComentario: !!v && !!c?.querySelector(".ta-arq-mini img"), luz: c?.querySelector(".ta-arqs")?.dataset.luz ?? "", links: [...e.querySelectorAll(".ta-ents a")].map((a) => a.textContent) };
    })()`);
    expect(tela).toMatchObject({ controls: true, lista: "nodownload noplaybackrate noremoteplayback", pip: true, autoplay: false, cheia: false, fundo: "rgb(0, 0, 0)", img: true, md: true, noComentario: true });
    expect(tela.src).toContain(`/quadro/tarefas/${tarefaId}/anexos/`);
    expect(tela.src).toMatch(/#t=0\.1$/);
    // A tela cheia das imagens (a luz) não leva o vídeo: ele não abre a luz.
    expect(tela.luz).not.toContain("evidencia.mp4");
    expect(tela.links).toEqual(["marlonwlv/nod #1"]);
    // O player pede faixas: a rota do card responde 206 com a fatia.
    const faixa = await avaliar<number>(cdp, `fetch(${JSON.stringify(tela.src.split("#")[0])}, { credentials: "same-origin", headers: { range: "bytes=0-99" } }).then((r) => r.status)`);
    expect(faixa).toBe(206);
    expect(await esperarAte(`${com}.querySelector(".ta-arq-mini img").naturalWidth > 0`, 10_000)).toBe(true);
    // O 1º quadro desenhado antes do play (a capa): nunca um retângulo em branco.
    expect(await esperarAte(`${vid}.readyState >= 2 && ${vid}.paused`, 10_000)).toBe(true);
    await avaliar(cdp, `${vid}.scrollIntoView({ block: "center" })`);
    await espera(400);
    await filmar(10);

    // Os botões do próprio player (a sombra do navegador): o ▶, o ⛶ e, sem nada para mostrar, nenhum ⋮.
    const nativos = async (chave: string): Promise<Record<string, { x: number; y: number; w: number; h: number }>> => {
      const { root } = (await cdp.enviar("DOM.getDocument", { depth: -1, pierce: true })) as { root: NoCdp };
      const achar = (n: NoCdp, f: (n: NoCdp) => boolean): NoCdp | null => { if (f(n)) return n; for (const k of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) { const r = achar(k, f); if (r) return r; } return null; };
      const attr = (n: NoCdp, a: string): string | undefined => { const l = n.attributes ?? []; const i = l.indexOf(a); return i >= 0 ? l[i + 1] : undefined; };
      const video = achar(root, (n) => n.nodeName === "VIDEO" && attr(n, "data-video") === chave);
      const out: Record<string, { x: number; y: number; w: number; h: number }> = {};
      if (!video) return out;
      const botoes = { play: "-webkit-media-controls-play-button", cheia: "-webkit-media-controls-fullscreen-button", menu: "-internal-media-controls-overflow-button", grande: "-internal-media-controls-overlay-play-button" };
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
    const chaveCom = await avaliar<string>(cdp, `${vid}.dataset.video`);
    const c1 = await nativos(chaveCom);
    expect(c1.play).toBeDefined();
    expect(c1.cheia).toBeDefined();
    expect(c1.menu).toBeUndefined();

    // O ▶ toca ali mesmo: sem tela cheia e sem a luz.
    await clicar(c1.play!);
    expect(await esperarAte(`!${vid}.paused && ${vid}.currentTime > 0.6`, 10_000)).toBe(true);
    expect(await avaliar<boolean>(cdp, `!document.fullscreenElement && !document.querySelector(".luz")`)).toBe(true);
    await filmar(MIDIA ? 14 : 6, 220);

    // O quadro regrava a tarefa (um comentário novo chega): o vídeo segue o mesmo nó, tocando, sem voltar ao começo.
    // Revisão do PR #544: com o foco no player (teclado: espaço pausa), o redesenho não o joga no body.
    await avaliar(cdp, `(() => { const v = ${vid}; v.__xum85 = 1; v.focus({ preventScroll: true }); return document.activeElement === v; })()`);
    const antesDoComentario = await avaliar<number>(cdp, `${vid}.currentTime`);
    await srv.json("POST", `agentes/${agenteId}/quadro/tarefas/${tarefaId}/comentarios`, { texto: "Comentário que chega com o vídeo tocando." });
    expect(await esperarAte(`[...document.querySelectorAll(".ta-com")].some((x) => x.textContent.includes("chega com o vídeo tocando"))`, 10_000)).toBe(true);
    expect(await avaliar<{ mesmo: boolean; tocando: boolean; t: number }>(cdp, `(() => { const v = ${vid}; return { mesmo: v.__xum85 === 1, tocando: !v.paused, t: v.currentTime }; })()`)).toMatchObject({ mesmo: true, tocando: true });
    expect(await avaliar<number>(cdp, `${vid}.currentTime`)).toBeGreaterThan(antesDoComentario);
    expect(await avaliar<boolean>(cdp, `document.activeElement === ${vid}`)).toBe(true);

    // O ⛶ do player vai para a tela cheia; um redesenho no meio espera (não tira dela); o mesmo ⛶ volta.
    const c2 = await nativos(chaveCom);
    await clicar(c2.cheia!);
    expect(await esperarAte(`document.fullscreenElement === ${vid}`, 5_000)).toBe(true);
    await espera(500);
    await filmar(8);
    await srv.json("POST", `agentes/${agenteId}/quadro/tarefas/${tarefaId}/comentarios`, { texto: "Outro comentário durante a tela cheia." });
    await espera(1_500);
    expect(await avaliar<boolean>(cdp, `document.fullscreenElement === ${vid}`)).toBe(true);
    const c3 = await nativos(chaveCom);
    await clicar(c3.cheia ?? c3.play!);
    expect(await esperarAte(`!document.fullscreenElement`, 5_000)).toBe(true);
    // Fora da tela cheia, o desenho adiado roda (o comentário aparece) e o vídeo ainda é o mesmo nó.
    expect(await esperarAte(`[...document.querySelectorAll(".ta-com")].some((x) => x.textContent.includes("durante a tela cheia"))`, 10_000)).toBe(true);
    expect(await avaliar<boolean>(cdp, `${vid}.__xum85 === 1`)).toBe(true);
    await avaliar(cdp, `${vid}.pause()`);
    await espera(300);
    await filmar(6);

    // XUM-85: a linha do vídeo nas Entregas da lateral abre o mesmo player logo abaixo dela, já tocando (sem a luz);
    // clicada de novo, fecha.
    const linhaVid = `${ent}.querySelector('[data-act="entrega-tocar"]')`;
    await avaliar(cdp, `${linhaVid}.scrollIntoView({ block: "center" })`);
    const caixaLinha = await avaliar<{ x: number; y: number }>(cdp, `(() => { const r = ${linhaVid}.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
    await clicar(caixaLinha);
    const vidLado = `${ent}.querySelector('.ta-ent-tocando video.ta-arq-player')`;
    expect(await esperarAte(`!!${vidLado} && !${vidLado}.paused && ${vidLado}.currentTime > 0.4`, 10_000)).toBe(true);
    // A linha recriada pelo desenho fica com o foco (revisão do PR #544: caía no body).
    expect(await avaliar<{ expandida: string | null; luz: boolean; cheia: boolean; foco: boolean }>(cdp, `({ expandida: ${linhaVid}.getAttribute("aria-expanded"), luz: !!document.querySelector(".luz"), cheia: !!document.fullscreenElement, foco: document.activeElement === ${linhaVid} })`)).toEqual({ expandida: "true", luz: false, cheia: false, foco: true });
    const lado = await nativos(await avaliar<string>(cdp, `${vidLado}.dataset.video`));
    expect(lado.cheia).toBeDefined();
    expect(lado.menu).toBeUndefined();
    await filmar(MIDIA ? 12 : 6, 220);
    await clicar(await avaliar<{ x: number; y: number }>(cdp, `(() => { const r = ${linhaVid}.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`));
    expect(await esperarAte(`!${vidLado} && ${linhaVid}.getAttribute("aria-expanded") === "false"`, 5_000)).toBe(true);
    await espera(300);

    // A linha da imagem na lateral abre a tela cheia (a mesma do chat).
    await avaliar(cdp, `[...${ent}.querySelectorAll('[data-act="midia-abrir"]')].at(-1).click()`);
    expect(await esperarAte(`!!document.querySelector("dialog[open], [role=dialog] img, .luz")`, 8_000)).toBe(true);
    await espera(500);
    await filmar(8);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await espera(400);

    // O markdown abre a prévia renderizada; o <script> do arquivo vira texto e não roda.
    await avaliar(cdp, `${ent}.querySelector('[data-act="previa-arquivo"]').click()`);
    expect(await esperarAte(`!!document.querySelector(".pv-md")`, 10_000)).toBe(true);
    const md = await avaliar<{ titulo: boolean; script: boolean; xss: unknown; texto: string }>(cdp, `(() => { const p = document.querySelector(".pv-md"); return { titulo: !!p.querySelector(".md-titulo"), script: !!p.querySelector("script"), xss: window.__xss ?? null, texto: p.textContent }; })()`);
    expect(md).toMatchObject({ titulo: true, script: false, xss: null });
    expect(md.texto).toContain("<script>");
    await espera(400);
    await filmar(8);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await espera(400);

    // XUM-85: no celular (toque), o vídeo do comentário toca ali mesmo (playsinline) e o ▶ e o ⛶ do player têm 44 px.
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.enviar("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await espera(600);
    // No celular a troca de tamanho volta à lista: o card reabre pela mesma ação do link nod-tarefa.
    await avaliar(cdp, abrirCard);
    expect(await esperarAte(`!!${vid}?.offsetParent && ${vid}.readyState >= 2`, 15_000)).toBe(true);
    await avaliar(cdp, `${vid}.scrollIntoView({ block: "center" })`);
    await espera(600);
    await filmar(6);
    const cel = await nativos(await avaliar<string>(cdp, `${vid}.dataset.video`));
    const playCel = cel.grande ?? cel.play;
    expect(playCel).toBeDefined();
    expect(cel.cheia).toBeDefined();
    expect(Math.min(playCel!.w, playCel!.h)).toBeGreaterThanOrEqual(44);
    expect(Math.min(cel.cheia!.w, cel.cheia!.h)).toBeGreaterThanOrEqual(44);
    await cdp.enviar("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: playCel!.x, y: playCel!.y }] });
    await cdp.enviar("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    expect(await esperarAte(`!${vid}.paused && ${vid}.currentTime > 0.4`, 10_000)).toBe(true);
    expect(await avaliar<boolean>(cdp, `!document.fullscreenElement && !document.querySelector(".luz")`)).toBe(true);
    await filmar(MIDIA ? 10 : 6, 220);
    await avaliar(cdp, `${vid}.pause()`);

    // Regression: ISSUE-001 (QA do PR #544, 2026-12-11) — a regra dos 44 px da linha das Entregas só valia no celular, onde
    // a lateral nem aparece; no tablet (toque, lateral à vista) a linha ficava com 30 px.
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 820, height: 1180, deviceScaleFactor: 2, mobile: true });
    await espera(600);
    await avaliar(cdp, abrirCard);
    const linhaDoTablet = `document.querySelector('.ta-lado-sec[data-sec="ent"] .ta-ent-bt')`;
    expect(await esperarAte(`!!${linhaDoTablet}?.offsetParent`, 15_000)).toBe(true);
    const linhas = await avaliar<number[]>(cdp, `[...document.querySelectorAll('.ta-lado-sec[data-sec="ent"] .ta-ent-bt')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height)`);
    expect(linhas).toHaveLength(3);
    for (const h of linhas) expect(h).toBeGreaterThanOrEqual(44);
  }, 180_000);
});
