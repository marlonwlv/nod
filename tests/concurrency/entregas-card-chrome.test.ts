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
 * tarefa com `gerir_quadro comentar {anexos}`. A tarefa aberta tem de mostrar, nas Entregas e no comentário, o vídeo na
 * capa da conversa que abre a mesma tela cheia (XUM-85; Range 206 na rota do card), a miniatura que abre a tela cheia e o
 * cartão do markdown que abre a prévia
 * renderizada, sem executar o <script> do arquivo. Antes da XUM-40 as Entregas eram só links (o comentário não tinha
 * `anexos`). `NOD_EVIDENCIA_DIR` grava os quadros do vídeo de evidência (com as mídias de `NOD_EVIDENCIA_MIDIA`) e
 * `NOD_EVIDENCIA_MODO=antes` roda o cenário de antes (só links, como a main). Sem a web montada ou sem Chrome, pula.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("entregas no card: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EVID = process.env.NOD_EVIDENCIA_DIR ?? "";
const MIDIA = process.env.NOD_EVIDENCIA_MIDIA ?? "";
const ANTES = process.env.NOD_EVIDENCIA_MODO === "antes";
const TITULO = "Card de exemplo · evidência visível";
/** 1×1 PNG de verdade (decodifica: a miniatura tem largura natural). */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/**
 * As mídias do cenário: as reais da evidência, ou as mínimas do fixture. O vídeo do fixture é um mp4 de verdade (8 s,
 * 128×72, 17 KB): a capa precisa decodificar o 1º quadro, e um mp4 só de cabeçalho cai em "Não carregou" (XUM-85).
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

  it(ANTES ? "antes: o comentário do bot com links do GitHub; as Entregas só listam links" : "vídeo na capa da conversa com a mesma tela cheia, miniatura e markdown renderizado nas Entregas e no comentário", async () => {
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
      // XUM-85: a conversa continua igual. As mídias do turno também estão na fala do bot, e a capa do vídeo ali fica nos
      // 320 px dela: a largura da capa na tarefa (`.ta-arq .msg-midia-vid`) não pode vazar para a conversa.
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

    // 2026-12-04 (T1 do Paper): na lateral cada arquivo é uma linha (nome, versão, hora) que abre a tela cheia ou a prévia;
    // o player e a miniatura moram no comentário que entregou.
    const com = `[...document.querySelectorAll(".ta-com")].find((x) => x.textContent.includes("estão aqui no card"))`;
    // XUM-85: no comentário, o vídeo é a capa da conversa (1º quadro, ▶ e duração), sem o player nativo nem o link
    // "Tela cheia"; o fundo da capa é preto (nunca um quadro em branco antes do play).
    // `?.` depois do find: com o card ainda redesenhando (no celular, logo depois de reabrir), o comentário não existe e a
    // espera tem de continuar, não estourar `undefined.querySelector`.
    const capa = `${com}?.querySelector('button.msg-midia-vid[data-act="midia-abrir"]')`;
    const tela = await avaliar<{ video: string; controls: boolean; play: boolean; dur: string; cheia: boolean; fundo: string; img: boolean; md: boolean; noComentario: boolean; links: string[] }>(cdp, `(() => {
      const e = ${ent};
      const c = ${com};
      const b = ${capa};
      return { video: b?.querySelector("video")?.getAttribute("src") ?? "", controls: !!c?.querySelector("video[controls]"), play: !!b?.querySelector(".msg-midia-play"), dur: b?.querySelector(".msg-midia-dur")?.textContent ?? "",
        cheia: [...(c?.querySelectorAll("button, a") ?? [])].some((x) => x.textContent.trim() === "Tela cheia"), fundo: b ? getComputedStyle(b).backgroundColor : "",
        img: !!e.querySelector('[data-act="midia-abrir"]'), md: !!e.querySelector('[data-act="previa-arquivo"]'),
        noComentario: !!b && !!c?.querySelector(".ta-arq-mini img"), links: [...e.querySelectorAll(".ta-ents a")].map((a) => a.textContent) };
    })()`);
    expect(tela).toMatchObject({ controls: false, play: true, dur: "0:08", cheia: false, fundo: "rgb(0, 0, 0)", img: true, md: true, noComentario: true });
    expect(tela.video).toContain(`/quadro/tarefas/${tarefaId}/anexos/`);
    // A capa paisagem ocupa a largura do comentário; a em retrato (gravação de tela do celular, 9:16, ou uma captura longa)
    // não passa de 320 px de altura, como o player antigo, nem fica estreita demais para o toque (o comentário vai a 520 px:
    // sem teto, a 9:16 teria ~920 px e empurraria a linha do tempo).
    const caixas = await avaliar<{ paisagem: number; lista: number; retrato: { w: number; h: number }[] }>(cdp, `(() => {
      const c = ${com};
      const lista = c.querySelector(".ta-arqs-lista");
      const r = (ar) => { const li = document.createElement("li"); li.className = "ta-arq ta-arq-video"; li.innerHTML = '<button type="button" class="msg-midia-vid" style="--ar:' + ar + '"></button>'; lista.append(li); const b = li.firstChild.getBoundingClientRect(); li.remove(); return { w: b.width, h: b.height }; };
      return { paisagem: ${capa}.getBoundingClientRect().width, lista: lista.getBoundingClientRect().width, retrato: [r(0.5625), r(0.27), r(0.05)] };
    })()`);
    expect(caixas.paisagem).toBeCloseTo(caixas.lista, 0);
    for (const b of caixas.retrato) {
      expect(b.h).toBeLessThanOrEqual(320.5);
      expect(b.w).toBeGreaterThanOrEqual(44);
    }
    expect(tela.links).toEqual(["marlonwlv/nod #1"]);
    // A luz pede faixas: a rota do card responde 206 com a fatia.
    const faixa = await avaliar<number>(cdp, `fetch(${JSON.stringify(tela.video.split("#")[0])}, { credentials: "same-origin", headers: { range: "bytes=0-99" } }).then((r) => r.status)`);
    expect(faixa).toBe(206);
    expect(await esperarAte(`${com}.querySelector(".ta-arq-mini img").naturalWidth > 0`, 10_000)).toBe(true);
    // A capa desenha o 1º quadro (nunca o quadro em branco) e não caiu em "Não carregou".
    expect(await esperarAte(`${capa}.querySelector("video").readyState >= 2 && !${capa}.classList.contains("falhou")`, 10_000)).toBe(true);
    await avaliar(cdp, `${capa}.scrollIntoView({ block: "center" })`);
    await espera(400);
    await filmar(10);

    // O clique na capa abre a mesma tela cheia da conversa: o vídeo com a barra (play, trilha, tempo, velocidade), e
    // ← → passam pelas mídias do comentário (o vídeo e o print); Esc fecha.
    const tecla = async (key: string, code: number): Promise<void> => {
      await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code });
      await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
    };
    const legenda = `(document.querySelector(".luz #luz-legenda")?.textContent ?? "")`;
    await avaliar(cdp, `${capa}.click()`);
    expect(await esperarAte(`!!document.querySelector('.luz [data-luz="video"]')`, 8_000)).toBe(true);
    const barra = await avaliar<string[]>(cdp, `["play", "ir", "tempo", "vel"].filter((x) => !!document.querySelector('.luz [data-luz="' + x + '"]'))`);
    expect(barra).toEqual(["play", "ir", "tempo", "vel"]);
    expect(await avaliar<string>(cdp, legenda)).toContain("evidencia.mp4");
    await filmar(MIDIA ? 18 : 8, 220);
    await tecla("ArrowRight", 39);
    expect(await esperarAte(`${legenda}.includes("antes.png") && !!document.querySelector(".luz img.luz-midia")`, 5_000)).toBe(true);
    await espera(300);
    await filmar(8);
    await tecla("ArrowLeft", 37);
    expect(await esperarAte(`${legenda}.includes("evidencia.mp4") && !!document.querySelector('.luz [data-luz="video"]')`, 5_000)).toBe(true);
    await espera(300);
    await filmar(6);
    await tecla("Escape", 27);
    expect(await esperarAte(`!document.querySelector(".luz")`, 5_000)).toBe(true);
    // O foco volta à capa que abriu a tela cheia (o teclado continua de onde estava).
    expect(await esperarAte(`document.activeElement === ${capa}`, 3_000)).toBe(true);
    await espera(300);

    // XUM-85: a linha do vídeo nas Entregas da lateral abre a mesma tela cheia, já no vídeo e com a barra.
    await avaliar(cdp, `${ent}.querySelector('[data-act="midia-abrir"]').click()`);
    expect(await esperarAte(`!!document.querySelector('.luz [data-luz="video"]') && !!document.querySelector('.luz [data-luz="vel"]')`, 8_000)).toBe(true);
    await espera(400);
    await filmar(6);
    await tecla("Escape", 27);
    expect(await esperarAte(`!document.querySelector(".luz")`, 5_000)).toBe(true);
    await espera(300);

    // A linha da imagem na lateral abre a tela cheia (a mesma do chat).
    await avaliar(cdp, `[...${ent}.querySelectorAll('[data-act="midia-abrir"]')].at(-1).click()`);
    expect(await esperarAte(`!!document.querySelector("dialog[open], [role=dialog] img, .luz")`, 8_000)).toBe(true);
    await espera(500);
    await filmar(10);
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
    await filmar(12);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await espera(400);

    // O comentário em que o bot entregou mostra os mesmos arquivos.
    await avaliar(cdp, `[...document.querySelectorAll(".ta-com")].find((x) => x.textContent.includes("estão aqui no card")).scrollIntoView({ block: "center" })`);
    await espera(500);
    await filmar(12);

    // XUM-85: no celular (toque), a capa abre a mesma tela cheia e os alvos têm 44 px: a capa, a linha das Entregas (se
    // a lateral aparece; no celular as entregas ficam no comentário) e os botões da luz.
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.enviar("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await espera(600);
    // No celular a troca de tamanho volta à lista: o card reabre pela mesma ação do link nod-tarefa.
    await avaliar(cdp, abrirCard);
    expect(await esperarAte(`!!${capa}?.offsetParent`, 15_000)).toBe(true);
    await espera(400);
    const alvos = await avaliar<{ capa: number; linhas: number[] }>(cdp, `(() => ({ capa: ${capa}.getBoundingClientRect().height,
      linhas: [...document.querySelectorAll(".ta-ent-bt")].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height) }))()`);
    expect(alvos.capa).toBeGreaterThanOrEqual(44);
    for (const h of alvos.linhas) expect(h).toBeGreaterThanOrEqual(44);
    await avaliar(cdp, `${capa}.scrollIntoView({ block: "center" })`);
    await espera(300);
    await filmar(6);
    await avaliar(cdp, `${capa}.click()`);
    expect(await esperarAte(`!!document.querySelector('.luz [data-luz="video"]')`, 8_000)).toBe(true);
    await espera(400);
    const botoes = await avaliar<number[]>(cdp, `[...document.querySelectorAll(".luz .luz-bt")].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height)`);
    expect(botoes.length).toBeGreaterThan(0);
    for (const h of botoes) expect(h).toBeGreaterThanOrEqual(44);
    await filmar(8);
    await tecla("Escape", 27);

    // Regression: ISSUE-001 (QA do PR #544, 2026-12-11) — a regra dos 44 px da linha das Entregas só valia no celular, onde
    // a lateral nem aparece; no tablet (toque, lateral à vista) a linha que abre a tela cheia ficava com 30 px.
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
