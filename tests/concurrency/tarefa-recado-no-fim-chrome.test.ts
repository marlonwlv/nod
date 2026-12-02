import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarCatcherDriver } from "../../src/adapters/executor/drivers/catcher.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import type { EstadoOnboarding } from "../../src/contracts/onboarding.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * NOD-515 (2026-12-02): o recado que a pessoa manda na tarefa com o bot trabalhando ia parar no meio da conversa (ou lá no
 * topo, num turno longo): os passos já gravados do turno vivo eram desenhados na região ao vivo, sempre embaixo do
 * histórico, e o recado (histórico) ficava acima deles. No Chrome real: a tarefa roda duas ferramentas e espera; a pessoa
 * manda "e ai ?" pelo campo; o recado tem de aparecer DEPOIS de todos os passos que já estão na tela, e cada passo leva o
 * ícone do tipo. Sem a web montada (npx vite build) ou sem Chrome, pula, como os outros e2e de Chrome.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("recado no fim da tarefa: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** O roteiro do catcher: narra, roda duas ferramentas e segura o turno vivo para o recado chegar com ele rodando. */
const PEDIDO = [
  "Baixe as pranchetas e monte o comparativo.",
  "[[delta: Começo pelo túnel. Acompanhe pelo [Computador](nod-computador:).]]",
  '[[tool: listar_rotinas {"descricao":"Derrubar o túnel e listar as pranchetas"}]]',
  "[[delta: Agora as pranchetas.]]",
  '[[tool: ver_colegas {"descricao":"Baixar as 195 pranchetas do Paper"}]]',
  "[[espera: 30000]]",
  "[[texto: Pronto.]]",
].join("\n");

descrever("tarefa: o recado da pessoa vai para o fim (Chrome real)", () => {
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
    // Um colega confirmado para a menção @ no campo da tarefa (o POST cria o bot ainda sem o perfil confirmado).
    const colega = await srv.json<{ agente: { id: string }; conversa: { id: string } }>("POST", "agentes", { dono: "pessoa", nome: "Elis" });
    agentes.push(colega.agente.id); conversas.push(colega.conversa.id);
    await abrirTxEscopada(srv.db, { tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId })(async (trx) => { await trx`update agentes set confirmado = true where id = ${colega.agente.id}`; });
    dir = mkdtempSync(join(tmpdir(), "tarefa-recado-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9750 + (process.pid % 100), join(dir, "perfil")));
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

  it("com o bot trabalhando, o recado aparece depois dos passos que vieram antes dele", async () => {
    const criada = await srv.json<{ trabalhoId: string }>("POST", `agentes/${agenteId}/tarefas`, { texto: PEDIDO });
    expect(criada.trabalhoId).toBeTruthy();
    await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
    expect(await esperarAte(`!!document.querySelector(".app")`, 15_000)).toBe(true);
    await avaliar(cdp, `sessionStorage.setItem("nod.taskAberta", JSON.stringify({ id: ${JSON.stringify(criada.trabalhoId)}, voltar: { tipo: "inicio" } }))`);
    await cdp.enviar("Page.reload");
    // Os dois passos gravados do turno vivo, com o ícone do tipo e a descrição como rótulo.
    expect(await esperarAte(`document.querySelectorAll(".tk-timeline .tk-passo").length >= 2`, 20_000)).toBe(true);
    expect(await avaliar<string>(cdp, `[...document.querySelectorAll(".tk-timeline .tk-passo-rot")].map((e) => e.textContent).join("|")`)).toContain("Baixar as 195 pranchetas do Paper");
    expect(await avaliar<boolean>(cdp, `[...document.querySelectorAll(".tk-timeline .tk-passo")].every((p) => p.dataset.tipo && p.querySelector(".tk-passo-ic svg"))`)).toBe(true);

    // QA do PR 435: o chip [Computador](nod-computador:) na narração da tarefa abre o cartão do bot da tarefa.
    await avaliar(cdp, `document.querySelector('.tk-timeline .tk-narracao [data-act="computador-chip"]')?.click()`);
    expect(await esperarAte(`!!document.querySelector('.cc-destino [data-act="abrir-computador"][data-id=${JSON.stringify(agenteId)}]')`, 5_000)).toBe(true);
    await avaliar(cdp, `document.querySelector(".tk-timeline").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
    expect(await esperarAte(`!document.querySelector(".cc-destino")`, 5_000)).toBe(true);

    // QA do PR 435: a tarefa reaberta pelo recarregar desenha o campo antes da frota chegar; a menção @ sugere o colega mesmo assim.
    await avaliar(cdp, `document.getElementById("composer-texto").focus()`);
    await cdp.enviar("Input.insertText", { text: "@" });
    expect(await esperarAte(`(() => { const m = document.getElementById("autocomplete"); return !!m && !m.hidden && m.textContent.includes("@Elis"); })()`, 5_000)).toBe(true);
    await avaliar(cdp, `(() => { const t = document.getElementById("composer-texto"); t.value = ""; t.dispatchEvent(new Event("input", { bubbles: true })); })()`);

    // A pessoa manda o recado pelo campo da tarefa, com o turno ainda rodando.
    await cdp.enviar("Input.insertText", { text: "e ai ?" });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    const recado = `[...document.querySelectorAll(".tk-timeline .message.you")].find((m) => m.textContent.includes("e ai ?"))`;
    expect(await esperarAte(`!!${recado}`, 15_000)).toBe(true);
    // Espera a releitura do detalhe assentar (o recado e os passos vêm na mesma resposta).
    await espera(800);
    const ordem = await avaliar<{ passos: number; antesDoRecado: number; vivo: boolean }>(cdp, `(() => {
      const r = ${recado};
      const passos = [...document.querySelectorAll(".tk-timeline .tk-passo")];
      const antes = passos.filter((p) => r.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_PRECEDING).length;
      return { passos: passos.length, antesDoRecado: antes, vivo: !!document.querySelector(".tk-timeline .tk-agora") };
    })()`);
    expect(ordem.passos).toBeGreaterThanOrEqual(2);
    expect(ordem.antesDoRecado).toBe(ordem.passos);
  }, 120_000);
});
