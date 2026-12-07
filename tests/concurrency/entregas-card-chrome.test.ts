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
import { mp4 } from "../fixtures/midia/construir.ts";

/**
 * XUM-40 (2026-12-03): o que o bot entrega numa tarefa do quadro fica no card, guardado pelo nod. No Chrome real, pelo
 * caminho do bot: o turno segura, a mídia entra solta nele (como o upload do anexar_midia grava) e o bot comenta na
 * tarefa com `gerir_quadro comentar {anexos}`. A tarefa aberta tem de mostrar, nas Entregas e no comentário, o vídeo com
 * o player (Range 206 na rota do card), a miniatura que abre a tela cheia e o cartão do markdown que abre a prévia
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

/** As mídias do cenário: as reais da evidência (o vídeo toca), ou as sintéticas mínimas do fixture. */
function midias(): { nome: string; mime: MimeMidia; bytes: Buffer; largura?: number; altura?: number; duracaoMs?: number }[] {
  const ler = (n: string) => readFileSync(join(MIDIA, n));
  return [
    { nome: "evidencia.mp4", mime: "video/mp4", bytes: MIDIA ? ler("evidencia.mp4") : Buffer.from(mp4(1280, 720, 8000)), largura: 1280, altura: 720, duracaoMs: 8000 },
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

  it(ANTES ? "antes: o comentário do bot com links do GitHub; as Entregas só listam links" : "vídeo com player, miniatura com tela cheia e markdown renderizado nas Entregas e no comentário", async () => {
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
    const tela = await avaliar<{ video: string; img: boolean; md: boolean; noComentario: boolean; links: string[] }>(cdp, `(() => {
      const e = ${ent};
      const c = ${com};
      return { video: c?.querySelector("video.ta-arq-player")?.getAttribute("src") ?? "", img: !!e.querySelector('[data-act="midia-abrir"]'), md: !!e.querySelector('[data-act="previa-arquivo"]'),
        noComentario: !!c?.querySelector("video.ta-arq-player") && !!c?.querySelector(".ta-arq-mini img"), links: [...e.querySelectorAll(".ta-ents a")].map((a) => a.textContent) };
    })()`);
    expect(tela).toMatchObject({ img: true, md: true, noComentario: true });
    expect(tela.video).toContain(`/quadro/tarefas/${tarefaId}/anexos/`);
    expect(tela.links).toEqual(["marlonwlv/nod #1"]);
    // O player pede faixas: a rota do card responde 206 com a fatia.
    const faixa = await avaliar<number>(cdp, `fetch(${JSON.stringify(tela.video.split("#")[0])}, { credentials: "same-origin", headers: { range: "bytes=0-99" } }).then((r) => r.status)`);
    expect(faixa).toBe(206);
    expect(await esperarAte(`${com}.querySelector(".ta-arq-mini img").naturalWidth > 0`, 10_000)).toBe(true);

    // O vídeo toca ali mesmo (com o vídeo real da evidência; o do fixture só tem o cabeçalho).
    if (MIDIA) {
      await avaliar(cdp, `(() => { const v = ${com}.querySelector("video.ta-arq-player"); v.scrollIntoView({ block: "center" }); v.muted = true; return v.play().then(() => true, () => false); })()`);
      await filmar(18, 220);
      expect(await esperarAte(`${com}.querySelector("video.ta-arq-player").currentTime > 1`, 10_000)).toBe(true);
      await avaliar(cdp, `${com}.querySelector("video.ta-arq-player").pause()`);
    }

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
  }, 180_000);
});
