import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import { FERRAMENTAS_NAVEGADOR_DIRETAS } from "../../src/contracts/ferramentas-navegador.ts";
import { autoriaDoAgente } from "../../src/use-cases/registrar-negacao.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

const web = join(process.cwd(), "dist/web");
const descrever = process.env.NOD_CHROME && existsSync(join(web, "index.html")) ? describeIntegracao : describe.skip;
const antes = process.env.XUM34_ANTES === "1";
const pasta = process.env.XUM34_VIDEO;
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

descrever("XUM-34: cancelar login na conversa (servidor, banco e Chrome reais)", () => {
  let s: ServidorCompleto;
  let cdp: Cdp;
  let agenteId: string;
  let conversaId: string;
  let pararChrome: () => void;
  let diretorio: string;
  let frames = 0;
  const tempos: number[] = [];
  const escopo = () => ({ tenantId: s.pessoa.tenantId, pessoaId: s.pessoa.pessoaId });
  const esperar = async (expr: string) => {
    await s.esperar(async () => await avaliar<boolean>(cdp, `!!(${expr})`), { timeoutMs: 20000, nome: expr });
  };
  async function legenda(texto: string) {
    await avaliar(cdp, `(() => { let e=document.getElementById('prova-xum34'); if(!e){ e=document.createElement('div'); e.id='prova-xum34'; e.style='position:fixed;left:16px;top:8px;z-index:999999;background:var(--surface-raised);color:var(--ink);padding:12px;font-size:16px;border:1px solid var(--ink-3)';document.body.append(e); } e.textContent=${JSON.stringify(`XUM-34 · Fechar pedido de login · ${process.env.XUM34_PR ?? "PR em preparação"} · ${texto}`)}; })()`);
  }
  async function abrirTela() {
    await cdp.enviar("Page.navigate", { url: s.url });
    await esperar("document.querySelector('.app')");
    await esperar(`document.querySelector('[data-bot-contexto="${agenteId}"]')`);
    await avaliar(cdp, `document.querySelector('[data-bot-contexto="${agenteId}"] [data-act="abrir-conversa"], button[data-bot-contexto="${agenteId}"]').click()`);
  }
  async function pedir() {
    const turno = await s.app.dentro(escopo(), async (d) => {
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 3600000, profundidade: 0, entradaTexto: "Editar projeto", entradaConfianca: "confiavel", modelo: "auto", harness: "codex-cli" });
      if (!t) throw new Error("sem turno");
      await d.repos.mensagens.criar({ conversaId, turnoId: t.id, autoria: autoriaDoAgente(escopo(), agenteId), kind: "texto", texto: "O site pediu login para editar o projeto.", confianca: "confiavel" });
      return t;
    });
    await abrirTxEscopada(s.db, escopo())((tx) => tx`update turnos set estado = 'despachando' where id = ${turno.id}`);
    // A pergunta será a primeira não lida: o divisor Novas exercita o caminho isolado do print.
    await s.json("POST", `conversas/${conversaId}/lida`, {});
    const plano = { tenantId: s.pessoa.tenantId, turnoId: turno.id, agenteId, conversaId, expiraEm: Date.now() + 3600000, confiancaEntrada: "confiavel", autoria: autoriaDoAgente(escopo(), agenteId), catalogo: { ferramentas: Object.keys(FERRAMENTAS_NAVEGADOR_DIRETAS).map((nome) => ({ nome, origem: "navegador" })) } } as PlanoTurno;
    const r = await s.app.navegadores.chamar(escopo(), plano, "navegador_entrar", { site: "example.com", motivo: "editar o projeto" });
    expect(r).toMatchObject({ ok: true });
    await abrirTxEscopada(s.db, escopo())((tx) => tx`update turnos set estado = 'concluido' where id = ${turno.id}`);
    await s.app.dentro(escopo(), (d) => d.repos.mensagens.criar({ conversaId, turnoId: turno.id, autoria: autoriaDoAgente(escopo(), agenteId), kind: "texto", texto: "Entre pelo cartão para continuar.", confianca: "confiavel" }));
    const id = s.app.navegadores.vista(escopo(), agenteId)?.pedido?.decisaoId;
    expect(id).toBeTruthy();
    return id!;
  }
  const decisao = (id: string) => s.app.dentro(escopo(), (d) => d.repos.decisoes.buscar(id));

  beforeAll(async () => {
    diretorio = mkdtempSync(join(tmpdir(), "xum34-"));
    s = await servidorCompleto({ env: { NOD_STATIC_DIR: web, NOD_NAVEGADOR_NO_SERVIDOR: "1", NOD_HOME: diretorio }, intervalos: { orquestradorMs: 3600000, schedulerMs: 3600000, leaseMs: 3600000, expiracaoMs: 3600000 } });
    await s.json("POST", "onboarding/concluir", {});
    const bot = await s.json<{ agente: { id: string }; conversa: { id: string } }>("POST", "agentes", { dono: "pessoa", nome: "Assistente de projetos", interativo: true });
    agenteId = bot.agente.id; conversaId = bot.conversa.id;
    process.env.CARGA_CHROME = process.env.NOD_CHROME;
    const chrome = await abrirChrome(19700 + process.pid % 100, join(diretorio, "chrome"));
    cdp = chrome.cdp;
    pararChrome = () => { cdp.fechar(); chrome.chrome.kill(); };
    await cdp.enviar("Page.enable");
    await cdp.enviar("Network.enable");
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(s.pessoa.cookie), domain: new URL(s.url).hostname, path: "/" });
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    if (pasta) {
      mkdirSync(pasta, { recursive: true });
      cdp.ouvir("Page.screencastFrame", (f) => {
        const n = frames++;
        tempos.push(Number((f.metadata as { timestamp: number }).timestamp));
        writeFileSync(join(pasta, `${String(n).padStart(6, "0")}.jpg`), Buffer.from(String(f.data), "base64"));
        void cdp.enviar("Page.screencastFrameAck", { sessionId: f.sessionId });
      });
      await cdp.enviar("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: 1280, maxHeight: 900 });
    }
  }, 120000);

  afterAll(async () => {
    if (pasta) writeFileSync(join(pasta, "tempos.json"), JSON.stringify(tempos));
    if (cdp && process.env.XUM34_DIAGNOSTICO) {
      const shot = await cdp.enviar<{ data: string }>("Page.captureScreenshot", { format: "png" });
      writeFileSync(process.env.XUM34_DIAGNOSTICO, Buffer.from(shot.data, "base64"));
    }
    pararChrome?.();
    if (!s) return;
    await s.fechar();
    await limparPessoaE2E(s.db, s.dbDono, s.pessoa, { agentes: [agenteId], conversas: [conversaId] });
    await s.desligar();
    rmSync(diretorio, { recursive: true, force: true });
  }, 30000);

  it("mensagem nova preserva o fechamento existente; reload não o reabre; × também cancela e clique velho é recusado", async () => {
    const id = await pedir();
    await abrirTela();
    await esperar("document.querySelector('#timeline .nvc-login')");
    await legenda(antes ? "ANTES: sem ×; aviso centralizado" : "DEPOIS: × acessível; avisos no eixo do bot");
    if (pasta) await pausa(2000); // Tempo de leitura da evidência, sem decidir a ordem do teste.
    const temX = await avaliar<boolean>(cdp, "!!document.querySelector('#timeline [aria-label=\"Fechar pedido\"]')");
    expect(temX).toBe(!antes);
    // Digitação e envio reais no composer da conversa.
    await avaliar(cdp, `(() => { const e=document.querySelector('#composer-texto'); e.value='Mudei de ideia: use o MCP'; e.dispatchEvent(new Event('input',{bubbles:true})); e.focus(); })()`);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await s.esperar(async () => {
      const ms = await s.app.dentro(escopo(), (d) => d.repos.mensagens.listarDaConversa(conversaId));
      return ms.some((m) => m.texto === "Mudei de ideia: use o MCP");
    });
    await esperar("!document.querySelector('#timeline .nvc-login')");
    expect((await decisao(id))?.desfecho).toMatchObject({ tipo: "dispensada" });
    expect(s.app.navegadores.vista(escopo(), agenteId)?.pedido).toBeNull();
    await esperar("document.querySelector('#timeline .pedido-dispensado')");
    const geometria = await avaliar<{ bot: number; aviso: number; pessoa: number }>(cdp, `(() => {const rect=(s)=>document.querySelector(s).getBoundingClientRect();return {bot:rect('#timeline .message.bot .bubble').left,aviso:rect('#timeline .pedido-dispensado').left,pessoa:rect('#timeline .message.you .bubble').left};})()`);
    expect(geometria.pessoa).toBeGreaterThan(geometria.bot + 20);
    if (antes) {
      expect(geometria.aviso).toBeGreaterThan(geometria.bot + 20);
      if (pasta) await pausa(3000);
      return;
    }
    expect(Math.abs(geometria.aviso - geometria.bot)).toBeLessThan(2);
    if (pasta) await pausa(2000);
    await abrirTela();
    await legenda("DEPOIS: recarregar mantém o pedido encerrado");
    expect(await avaliar(cdp, "!!document.querySelector('#timeline .nvc-login')")).toBe(false);
    if (pasta) await pausa(1500);
    const outro = await pedir();
    await abrirTela();
    await esperar("document.querySelector('#timeline .nvc-login')");
    await legenda("DEPOIS: cancelar pelo ×, sem concluir login");
    const alvo = await avaliar<{ x: number; y: number; w: number; h: number }>(cdp, `(() => {const e=document.querySelector('#timeline [aria-label="Fechar pedido"]');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
    expect(alvo.w).toBeGreaterThanOrEqual(24); expect(alvo.h).toBeGreaterThanOrEqual(24); // XUM-43: 24 px no desktop (WCAG 2.5.8), 44 px no toque
    if (pasta) await pausa(1500);
    await avaliar(cdp, `document.querySelector('#timeline [aria-label="Fechar pedido"]').focus()`);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await esperar("!document.querySelector('#timeline .nvc-login')");
    expect((await decisao(outro))?.desfecho).toMatchObject({ tipo: "dispensada" });
    expect(s.app.navegadores.vista(escopo(), agenteId)?.pedido).toBeNull();
    const velho = await s.chamar("POST", `agentes/${agenteId}/navegador/login`, { decisaoId: outro, escolha: "eu_mesmo" });
    expect(velho.status).toBe(409);
    await abrirTela();
    await legenda("DEPOIS: cancelado também após reload; clique antigo retorna 409");
    expect(await avaliar(cdp, "!!document.querySelector('#timeline .nvc-login')")).toBe(false);
    if (pasta) await pausa(2000);
  }, 120000);
  it("devolução do navegador fica no eixo do bot, sem mover a mensagem da pessoa", async () => {
    const pedido = await pedir();
    await s.app.navegadores.escolherLogin(escopo(), agenteId, pedido, "eu_mesmo");
    await s.app.navegadores.operar(escopo(), agenteId, "devolver");
    await abrirTela();
    await esperar("[...document.querySelectorAll('#timeline .nvc-linha')].some(e=>e.textContent.includes('Você devolveu o navegador'))");
    await legenda(antes ? "ANTES: devolução centralizada" : "DEPOIS: devolução no eixo do bot");
    const g = await avaliar<{ bot: number; aviso: number }>(cdp, `(() => {const e=[...document.querySelectorAll('#timeline .nvc-linha')].find(e=>e.textContent.includes('Você devolveu o navegador'));e.scrollIntoView({block:'center'});return {bot:document.querySelector('#timeline .message.bot .bubble').getBoundingClientRect().left,aviso:e.getBoundingClientRect().left};})()`);
    if (antes) expect(g.aviso).toBeGreaterThan(g.bot + 20);
    else expect(Math.abs(g.aviso - g.bot)).toBeLessThan(2);
    if (pasta) await pausa(2500);
  }, 60000);

});
