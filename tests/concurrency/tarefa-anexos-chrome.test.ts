import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
 * XUM-19 (2026-12-02): a mídia que o bot anexou numa tarefa (`anexar_midia`, ADR-126) não aparecia no chat da tarefa — a
 * linha "Anexou uma mídia" saía, mas no lugar do vídeo ficava um balão vazio. A fala chegava à tela pelo detalhe da tarefa
 * (GET trabalhos/:id), que devolvia as mensagens sem os anexos; o chat principal os traz. No Chrome real: a tarefa segura
 * o turno, a mídia (PNG, MP4 e PDF) entra solta no turno como o upload do proxy faz, a fala final a prende e a tela da
 * tarefa tem de desenhar a imagem, o vídeo com capa e o cartão do PDF, com a URL do anexo respondendo. Sem a correção: 0 de 3.
 * Sem a web montada (npx vite build) ou sem Chrome, pula, como os outros e2e de Chrome.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("anexos na tarefa: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 1×1 PNG transparente. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
/** Só o cabeçalho ftyp (isom): a tela não toca o vídeo aqui, só desenha a capa. */
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from([0, 0, 2, 0]), Buffer.from("isomiso2"), Buffer.alloc(64)]);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

/** O roteiro do catcher: avisa que vai anexar, segura o turno (a mídia entra solta nele) e fecha com a fala final. */
const PEDIDO = [
  "Grave a jornada do workspace e mande o vídeo.",
  "[[delta: Gravei a jornada; vou anexar o vídeo.]]",
  '[[tool: ver_colegas {"descricao":"Anexar o vídeo da jornada"}]]',
  "[[espera: 6000]]",
  "[[texto: Segue o vídeo da jornada, o print e o roteiro em PDF.]]",
].join("\n");

descrever("tarefa: a mídia que o bot anexou aparece no chat da tarefa (Chrome real)", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;
  const agentes: string[] = [];
  const conversas: string[] = [];
  let agenteId = "";

  beforeAll(async () => {
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: WEB }, drivers: ({ urlNod }) => [criarCatcherDriver({ urlNod, atrasoMs: 0 })] });
    const onb = await srv.json<EstadoOnboarding>("GET", "onboarding");
    if (onb.guia) { agentes.push(onb.guia.id); conversas.push(onb.guia.conversaId); agenteId = onb.guia.id; }
    await srv.json("POST", "onboarding/concluir", {});
    dir = mkdtempSync(join(tmpdir(), "tarefa-anexos-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9650 + (process.pid % 100), join(dir, "perfil")));
    await cdp.enviar("Page.enable");
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const u = new URL(srv.url);
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(srv.pessoa.cookie), domain: u.hostname, path: "/" });
  }, 120_000);

  afterAll(async () => {
    cdp?.fechar();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (!srv) return;
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes, conversas }).catch(() => {});
  });

  const esperarAte = async (expr: string, ms = 10_000): Promise<boolean> => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await avaliar<boolean>(cdp, expr)) return true; await espera(150); } return false; };
  const escopo = () => ({ tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId });

  it("a imagem, o vídeo e o PDF anexados pelo bot aparecem abaixo da fala na tarefa", async () => {
    const criada = await srv.json<{ trabalhoId: string }>("POST", `agentes/${agenteId}/tarefas`, { texto: PEDIDO });
    expect(criada.trabalhoId).toBeTruthy();

    // O turno vivo da tarefa: a mídia entra solta nele, como o POST /api/interno/midias do proxy grava (ADR-126).
    const turno = async () => abrirTxEscopada(srv.db, escopo())(async (trx) => (await trx<{ id: string; conversa_id: string }[]>`select id, conversa_id from turnos where trabalho_id = ${criada.trabalhoId} and estado = 'despachando' limit 1`)[0] ?? null);
    let vivo: { id: string; conversa_id: string } | null = null;
    for (let i = 0; i < 100 && !vivo; i++) { vivo = await turno(); if (!vivo) await espera(100); }
    expect(vivo).not.toBeNull();
    const midias: { nome: string; mime: MimeMidia; bytes: Buffer; largura?: number; altura?: number; duracaoMs?: number }[] = [
      { nome: "jornada-workspace-paper-v2.mp4", mime: "video/mp4", bytes: MP4, largura: 1280, altura: 720, duracaoMs: 12_000 },
      { nome: "print-da-jornada.png", mime: "image/png", bytes: PNG, largura: 1, altura: 1 },
      { nome: "roteiro.pdf", mime: "application/pdf", bytes: PDF },
    ];
    await abrirTxEscopada(srv.db, escopo())(async (trx) => {
      const repo = anexosRepo(trx, escopo());
      for (const m of midias) {
        await repo.criarDoBot({ conversaId: vivo!.conversa_id, turnoId: vivo!.id, machineId: null, nome: m.nome, mime: m.mime, conteudo: m.bytes, tamanho: m.bytes.length, semBytes: false, caminhoRelativo: `Guia/${m.nome}`, sha256: createHash("sha256").update(m.bytes).digest("hex"), ...(m.largura ? { largura: m.largura } : {}), ...(m.altura ? { altura: m.altura } : {}), ...(m.duracaoMs ? { duracaoMs: m.duracaoMs } : {}) });
      }
    });

    await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
    expect(await esperarAte(`!!document.querySelector(".app")`, 15_000)).toBe(true);
    await avaliar(cdp, `sessionStorage.setItem("nod.taskAberta", JSON.stringify({ id: ${JSON.stringify(criada.trabalhoId)}, voltar: { tipo: "inicio" } }))`);
    await cdp.enviar("Page.reload");

    // A fala final chega com o turno assentado; a mídia solta do turno foi presa a ela.
    const fala = `[...document.querySelectorAll(".tk-timeline .message")].find((m) => m.textContent.includes("Segue o vídeo da jornada"))`;
    expect(await esperarAte(`!!${fala}`, 30_000)).toBe(true);
    expect(await esperarAte(`!!${fala}?.querySelector(".msg-midias")`, 10_000)).toBe(true);
    const tela = await avaliar<{ video: boolean; imagem: boolean; pdf: boolean; urlImagem: string }>(cdp, `(() => {
      const f = ${fala};
      const img = f.querySelector('.msg-midias [data-act="midia-abrir"] img');
      return { video: !!f.querySelector(".msg-midias .msg-midia-vid video"), imagem: !!img, pdf: (f.querySelector(".msg-midias")?.textContent ?? "").includes("roteiro.pdf"), urlImagem: img?.getAttribute("src") ?? "" };
    })()`);
    expect(tela).toMatchObject({ video: true, imagem: true, pdf: true });
    // A URL do anexo vale no escopo da tarefa (a conversa da fala): a imagem responde 200 com os bytes que subiram.
    expect(tela.urlImagem).toContain("/anexos/");
    const status = await avaliar<number>(cdp, `fetch(${JSON.stringify(tela.urlImagem.split("#")[0])}, { credentials: "same-origin" }).then((r) => r.status)`);
    expect(status).toBe(200);
  }, 120_000);
});
