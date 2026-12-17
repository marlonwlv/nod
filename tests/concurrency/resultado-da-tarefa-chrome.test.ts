import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarCatcherDriver } from "../../src/adapters/executor/drivers/catcher.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import type { ConversaDto } from "../../src/contracts/api.ts";
import type { Agente } from "../../src/contracts/agente.ts";
import type { MimeMidia } from "../../src/contracts/anexo.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import type { EstadoOnboarding } from "../../src/contracts/onboarding.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { anexosRepo } from "../../src/repositories/anexos.repo.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * XUM-88 (13/12, QA do #559): o resultado da tarefa aberta pelo chat volta ao chat — no Chrome real, sem recarregar. A
 * pessoa pede no chat; o bot abre uma tarefa (abrir_frentes, de verdade pelo MCP do catcher); a tarefa publica um artefato
 * e anexa PDF, imagem e vídeo (a mídia entra solta no turno dela, como o upload do proxy grava); a tarefa termina e o
 * retorno do lote fala no chat. Com a página aberta desde antes do pedido, o chat principal tem de mostrar AO VIVO, na
 * fala do retorno, o cartão do PDF (que abre a prévia de verdade, pdf.js), a imagem e o vídeo; o artefato da tarefa
 * aparece no chat; o cartão da tarefa ("Ver") continua abrindo a tarefa, que segue com os anexos dela.
 * Sem a web montada (npx vite build) ou sem Chrome, pula, como os outros e2e de Chrome.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("resultado da tarefa no chat: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Um PDF de uma página, válido (xref com os deslocamentos certos): a prévia do pdf.js desenha a página. */
function pdfDeUmaPagina(): Buffer {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const PDF = pdfDeUmaPagina();
/** 1×1 PNG transparente. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
/** Só o cabeçalho ftyp (isom): a tela não toca o vídeo aqui, só desenha a capa. */
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from([0, 0, 2, 0]), Buffer.from("isomiso2"), Buffer.alloc(64)]);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** O roteiro da tarefa: publica o artefato, segura o turno (a mídia entra solta nele) e fecha com a fala final. */
const PEDIDO_DA_TAREFA = `faça o ofício ilustrado [[tool: publicar_artefato ${JSON.stringify({ titulo: "Checklist do ofício", html: "<p>Checklist ok</p>" })}]] [[espera: 5000]] [[texto: Pronto, segue o ofício ilustrado em PDF.]]`;
const PEDIDO = `Faça o ofício ilustrado. [[tool: abrir_frentes ${JSON.stringify({ frentes: [{ titulo: "Ofício ilustrado", pedido: PEDIDO_DA_TAREFA }] })}]] [[texto: Abri a tarefa do ofício.]]`;

descrever("XUM-88: o resultado da tarefa aberta pelo chat aparece ao vivo no chat (Chrome real)", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;
  const agentes: string[] = [];
  const conversas: string[] = [];

  beforeAll(async () => {
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: WEB }, drivers: ({ urlNod }) => [criarCatcherDriver({ urlNod, atrasoMs: 0 })] });
    const onb = await srv.json<EstadoOnboarding>("GET", "onboarding");
    if (onb.guia) { agentes.push(onb.guia.id); conversas.push(onb.guia.conversaId); }
    await srv.json("POST", "onboarding/concluir", {});
    dir = mkdtempSync(join(tmpdir(), "resultado-tarefa-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9550 + (process.pid % 100), join(dir, "perfil")));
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
  }, 30_000);

  const esperarAte = async (expr: string, ms = 10_000): Promise<boolean> => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await avaliar<boolean>(cdp, expr)) return true; await espera(150); } return false; };
  const escopo = () => ({ tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId });
  const comoPessoa = <T>(fn: Parameters<ReturnType<typeof abrirTxEscopada>>[0]) => abrirTxEscopada(srv.db, escopo())(fn) as Promise<T>;

  it("a fala do retorno ganha, ao vivo, o PDF (com prévia), a imagem e o vídeo da tarefa; o artefato aparece no chat; o cartão da tarefa segue abrindo a tarefa com os anexos dela", async () => {
    const r = await srv.json<{ agente: Agente; conversa: Conversa }>("POST", "agentes", { dono: "pessoa", nome: "Ada", descricao: "Faz ofícios" });
    agentes.push(r.agente.id);
    conversas.push(r.conversa.id);
    const bot = { id: r.agente.id, conversaId: r.conversa.id };

    // A pessoa está com o chat do bot aberto ANTES de pedir: tudo o que vem depois tem de chegar sem recarregar.
    await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
    const seletor = `[data-bot-contexto="${bot.id}"] [data-act="abrir-conversa"], button[data-bot-contexto="${bot.id}"]`;
    expect(await esperarAte(`[...document.querySelectorAll('${seletor}')].some((e) => e.getClientRects().length)`, 20_000)).toBe(true);
    await avaliar(cdp, `[...document.querySelectorAll('${seletor}')].find((e) => e.getClientRects().length).click()`);
    expect(await esperarAte(`document.querySelector("#cabecalho .pilula-nome")?.textContent === "Ada" && !!document.getElementById("composer-texto")`, 15_000)).toBe(true);
    await avaliar(cdp, `window.__semRecarga = true`);

    await srv.json("POST", `conversas/${bot.conversaId}/mensagens`, { texto: PEDIDO });

    // O turno vivo da tarefa: a mídia entra solta nele, como o POST /api/interno/midias do proxy grava (ADR-126).
    const turnoDaTarefa = () => comoPessoa<{ id: string; conversa_id: string; trabalho_id: string } | null>(async (trx) => (await trx<{ id: string; conversa_id: string; trabalho_id: string }[]>`
      select t.id, t.conversa_id, t.trabalho_id from turnos t join trabalhos w on w.tenant_id = t.tenant_id and w.id = t.trabalho_id
      where w.agente_id = ${bot.id} and t.estado = 'despachando' limit 1`)[0] ?? null);
    let vivo: { id: string; conversa_id: string; trabalho_id: string } | null = null;
    for (let i = 0; i < 150 && !vivo; i++) { vivo = await turnoDaTarefa(); if (!vivo) await espera(100); }
    expect(vivo, "a tarefa deveria estar rodando").not.toBeNull();
    expect(vivo!.conversa_id).toBe(bot.conversaId);
    const midias: { nome: string; mime: MimeMidia; bytes: Buffer; largura?: number; altura?: number; duracaoMs?: number }[] = [
      { nome: "oficio-ilustrado.pdf", mime: "application/pdf", bytes: PDF },
      { nome: "capa.png", mime: "image/png", bytes: PNG, largura: 1, altura: 1 },
      { nome: "making-of.mp4", mime: "video/mp4", bytes: MP4, largura: 1280, altura: 720, duracaoMs: 8_000 },
    ];
    const ids = await comoPessoa<string[]>(async (trx) => {
      const repo = anexosRepo(trx, escopo());
      const saida: string[] = [];
      for (const m of midias) {
        const a = await repo.criarDoBot({ conversaId: vivo!.conversa_id, turnoId: vivo!.id, machineId: null, nome: m.nome, mime: m.mime, conteudo: m.bytes, tamanho: m.bytes.length, semBytes: false, caminhoRelativo: `Ada/${m.nome}`, sha256: sha(m.bytes), ...(m.largura ? { largura: m.largura } : {}), ...(m.altura ? { altura: m.altura } : {}), ...(m.duracaoMs ? { duracaoMs: m.duracaoMs } : {}) });
        saida.push(a!.anexo.id);
      }
      return saida;
    });
    const [pdfId] = ids;

    // A fala do retorno (fora da tarefa) chega com os três anexos; o mesmo id do PDF da tarefa, sem cópia.
    const retorno = await srv.esperar(async () => {
      const dto = await srv.json<ConversaDto>("GET", `conversas/${bot.conversaId}/mensagens`);
      return dto.mensagens.find((m) => m.kind === "texto" && m.autoria.autor_tipo === "agente" && m.turnoId !== vivo!.id && (m.anexos ?? []).some((a) => a.id === pdfId)) ?? null;
    }, { nome: "a fala do retorno com o PDF", timeoutMs: 45_000 });
    expect(retorno.anexos?.map((a) => a.id)).toEqual(ids);
    const copias = await comoPessoa<{ n: number }[]>(async (trx) => trx`select count(*)::int as n from anexos where owner_id = ${srv.pessoa.pessoaId} and sha256 = ${sha(PDF)}`);
    expect(copias[0]!.n).toBe(1);

    // No Chrome, sem recarregar: a fala do retorno mostra o cartão do PDF, a imagem e o vídeo.
    const fala = `document.querySelector('#timeline [data-mensagem="${retorno.id}"]')`;
    expect(await esperarAte(`!!${fala}?.querySelector(".msg-midias")`, 20_000), "o cartão do PDF ao vivo na fala do retorno").toBe(true);
    expect(await avaliar<boolean>(cdp, `window.__semRecarga === true`), "a página não recarregou").toBe(true);
    const tela = await avaliar<{ pdf: boolean; previa: boolean; imagem: boolean; video: boolean }>(cdp, `(() => {
      const f = ${fala};
      const m = f.querySelector(".msg-midias");
      return { pdf: (m.textContent ?? "").includes("oficio-ilustrado.pdf"), previa: !!m.querySelector('[data-act="previa-arquivo"][data-id="${pdfId}"]'),
        imagem: !!m.querySelector('[data-act="midia-abrir"] img'), video: !!m.querySelector(".msg-midia-vid video") };
    })()`);
    expect(tela).toEqual({ pdf: true, previa: true, imagem: true, video: true });
    // Uma vez só no chat: o PDF não aparece também numa fala da tarefa (que mora na tela dela).
    expect(await avaliar<number>(cdp, `document.querySelectorAll('#timeline [data-act="previa-arquivo"][data-id="${pdfId}"]').length`)).toBe(1);

    // O artefato que a tarefa publicou aparece no chat principal, uma vez.
    // Regression: ISSUE-001 — o fecho repetia a linha do artefato no turno do retorno e o chat mostrava dois cartões.
    // Found by /qa on 2026-12-13 (QA do #559).
    const artefatos = `[...document.querySelectorAll('#timeline section.artefato')].filter((s) => s.dataset.titulo === "Checklist do ofício" && s.getClientRects().length > 0)`;
    expect(await esperarAte(`${artefatos}.length > 0`, 15_000), "o artefato da tarefa no chat").toBe(true);
    await espera(1000);
    expect(await avaliar<number>(cdp, `${artefatos}.length`), "o artefato uma vez só no chat").toBe(1);

    // O clique no cartão abre a mesma prévia da conversa: o pdf.js desenha a página.
    await avaliar(cdp, `${fala}.querySelector('[data-act="previa-arquivo"]').click()`);
    expect(await esperarAte(`(document.querySelector(".pv-pdf-pagina-de")?.textContent ?? "").includes("Página 1 de 1") && !!document.querySelector(".pv-pdf-paginas canvas")`, 20_000), "a prévia do PDF").toBe(true);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    expect(await esperarAte(`!document.querySelector(".pv-pdf-paginas")`, 5_000)).toBe(true);

    // O cartão da tarefa ("Ver") continua levando à tarefa, e a fala dela segue com os anexos dela.
    const ver = `document.querySelector('#timeline [data-act="abrir-trabalho"][data-id="${vivo!.trabalho_id}"]')`;
    expect(await esperarAte(`!!${ver}`, 10_000), "o cartão da tarefa no chat").toBe(true);
    await avaliar(cdp, `${ver}.click()`);
    const falaDaTarefa = `[...document.querySelectorAll(".tk-timeline .message")].find((m) => m.textContent.includes("segue o ofício ilustrado em PDF"))`;
    expect(await esperarAte(`!!${falaDaTarefa}?.querySelector(".msg-midias")`, 15_000), "a tarefa com os anexos dela").toBe(true);
    expect(await avaliar<boolean>(cdp, `(${falaDaTarefa}.querySelector(".msg-midias").textContent ?? "").includes("oficio-ilustrado.pdf")`)).toBe(true);
  }, 150_000);
});
