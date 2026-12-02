import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarCatcherDriver } from "../../src/adapters/executor/drivers/catcher.ts";
import { FALA_DO_LOGIN } from "../../src/adapters/fundo/navegadores.ts";
import { cookieDeSessao } from "../../src/adapters/http/rotas/tela.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import type { RespostaNavegador } from "../../src/contracts/navegador-do-bot.ts";
import type { EstadoOnboarding } from "../../src/contracts/onboarding.ts";
import type { SuaVezDto } from "../../src/contracts/api.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * XUM (2026-12-02, pedido do Marlon): na conversa, o cartão de login do navegador ("Navegador · Entre no Orgo", com
 * "Entrar eu mesmo" e "Trazer do meu Chrome") aparecia grudado na linha de baixo ("Guardar a chave do Orgo · expirou sem
 * resposta, nada mudou · Reabrir · Dispensar"): o cartão não tinha margem e a linha sobe 4 px. No Chrome real: um turno
 * pede o login (a fala do `navegador_entrar`) e a chave da Orgo (`pedir_credencial`), a chave vence, e a vista do
 * navegador chega com o pedido de login (a rota é interceptada: aqui não há motor). Mede o espaço entre os dois e o
 * recuo, no computador e no celular. Sem a web montada (npx vite build) ou sem Chrome, pula, como os outros e2e de Chrome.
 */

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("cartão do navegador: o CI precisa da web montada (npx vite build) e do Chromium");

const descrever = chrome ? describeIntegracao : describe.skip;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** O espaço mínimo entre dois blocos seguidos da conversa (o mesmo respiro das falas e dos cartões). */
const RESPIRO_MIN = 12;
const SITE = "orgo.ai";
const MOTIVO = "Para pegar a chave da API da Orgo";
const ERRO = "O seu Chrome não tem uma sessão deste site.";

type Medida = { gapNav: number | null; esqNav: number | null; gapAcima: number; gap: number; esqCartao: number; esqLinha: number; noMolde: boolean; erroComoAviso: boolean };

descrever("conversa: o cartão de login do navegador não cola no cartão de baixo (Chrome real)", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;
  const agentes: string[] = [];
  const conversas: string[] = [];
  let agenteId = "";
  let conversaId = "";
  let decisaoLogin = "";

  beforeAll(async () => {
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: WEB }, drivers: ({ urlNod }) => [criarCatcherDriver({ urlNod, atrasoMs: 0 })] });
    const onb = await srv.json<EstadoOnboarding>("GET", "onboarding");
    if (onb.guia) { agentes.push(onb.guia.id); conversas.push(onb.guia.conversaId); agenteId = onb.guia.id; conversaId = onb.guia.conversaId; }
    await srv.json("POST", "onboarding/concluir", {});

    // O print: o bot pediu a chave da Orgo (`pedir_credencial`) e ela venceu sem resposta; num turno depois, pediu o login no
    // navegador (a fala do `navegador_entrar`). A linha da chave vencida fica no fim da conversa, logo abaixo do cartão.
    const escopo = { tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId };
    await srv.json("POST", `conversas/${conversaId}/mensagens`, { texto: 'Liga o computador da Orgo. [[tool: pedir_credencial {"alvo":"app","app":"orgo","para":"Ligar o computador da Orgo"}]] [[texto: Pedi a chave da Orgo.]]' });
    const chave = await srv.esperar(async () => (await srv.json<SuaVezDto>("GET", "sua-vez")).itens.find((i) => i.decisao.tipo === "credencial") ?? null, { timeoutMs: 30_000, nome: "o pedido da chave" });
    // A chave vence sem resposta (o varredor de decisões a marca, como em produção).
    await abrirTxEscopada(srv.db, escopo)(async (trx) => trx`update decisoes set prazo_decisao_em = now() - interval '1 minute' where id = ${chave.decisao.id}`);
    await srv.esperar(async () => ((await srv.json<SuaVezDto>("GET", "sua-vez")).itens.find((i) => i.decisao.id === chave.decisao.id)?.estadoColuna === "vencido" ? true : null), { timeoutMs: 20_000, nome: "a chave vencida" });
    // A linha "Este pedido venceu" gravada antes do turno seguinte (sem ela, a fala nova faz a chave virar "seguiu sem responder").
    await srv.esperar(async () => ((await srv.json<{ mensagens: { kind: string; texto: string }[] }>("GET", `conversas/${conversaId}/mensagens`)).mensagens.some((m) => m.kind === "sistema" && m.texto.includes("Este pedido venceu")) ? true : null), { timeoutMs: 20_000, nome: "a linha do vencimento" });
    const fala = FALA_DO_LOGIN(SITE, MOTIVO);
    await srv.json("POST", `conversas/${conversaId}/mensagens`, { texto: `Entra na Orgo pelo navegador. [[tool: pedir_a_pessoa {"tipo":"pergunta","texto":${JSON.stringify(fala)}}]]` });
    const login = await srv.esperar(async () => (await srv.json<SuaVezDto>("GET", "sua-vez")).itens.find((i) => i.decisao.tipo === "pergunta") ?? null, { timeoutMs: 30_000, nome: "o pedido de login" });
    decisaoLogin = login.decisao.id;

    dir = mkdtempSync(join(tmpdir(), "nv-cartao-espaco-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(9550 + (process.pid % 100), join(dir, "perfil")));
    await cdp.enviar("Page.enable");
    const u = new URL(srv.url);
    await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: cookieDeSessao(srv.pessoa.cookie), domain: u.hostname, path: "/" });
    // A vista do navegador com o pedido de login aberto: sem motor neste servidor, a rota é respondida aqui.
    const vista: RespostaNavegador = {
      disponivel: true,
      vista: {
        agenteId, estado: "ao_vivo", controle: "pessoa", lugar: { tipo: "mac", nome: "Mac" },
        abas: [{ id: "a1", titulo: "Orgo · Entrar", url: "https://www.orgo.ai/login", ativa: true, carregando: false, inseguro: false }],
        aviso: null, passo: null,
        pedido: { tipo: "login", decisaoId: decisaoLogin, site: SITE, motivo: MOTIVO, opcoes: [], podeTrazerDoChrome: true, etapa: "escolher", erro: ERRO },
        gravacao: null, descarte: null, segredoNaPagina: false, ofertaGuardar: null, atividadeEm: Date.now(), erro: null,
        viewport: { w: 1280, h: 800 }, aparelho: "mac",
      },
    };
    await cdp.enviar("Fetch.enable", { patterns: [{ urlPattern: `*/agentes/${agenteId}/navegador`, requestStage: "Request" }] });
    cdp.ouvir("Fetch.requestPaused", (p) => {
      const req = p.request as { method: string };
      const requestId = String(p.requestId);
      if (req.method !== "GET") { void cdp.enviar("Fetch.continueRequest", { requestId }); return; }
      void cdp.enviar("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(vista)).toString("base64") });
    });
  }, 120_000);

  afterAll(async () => {
    cdp?.fechar();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (!srv) return;
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes, conversas }).catch(() => {});
    await srv.desligar();
  }, 30_000);

  const esperarAte = async (expr: string, ms = 15_000): Promise<boolean> => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await avaliar<boolean>(cdp, `!!(${expr})`)) return true; await espera(150); } return false; };

  async function abrir(largura: number, altura: number, tema: "light" | "dark"): Promise<void> {
    const celular = largura < 700;
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: largura, height: altura, deviceScaleFactor: celular ? 2 : 1, mobile: celular });
    await cdp.enviar("Emulation.setTouchEmulationEnabled", { enabled: celular, maxTouchPoints: celular ? 5 : 1 });
    await cdp.enviar("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: tema }, { name: "prefers-reduced-motion", value: "reduce" }, { name: "hover", value: celular ? "none" : "hover" }, { name: "pointer", value: celular ? "coarse" : "fine" }] });
    await cdp.enviar("Page.navigate", { url: `${srv.url}/` });
    expect(await esperarAte(`document.querySelector(".app")`)).toBe(true);
    const seletor = `[data-bot-contexto="${agenteId}"] [data-act="abrir-conversa"], button[data-bot-contexto="${agenteId}"]`;
    if (!await avaliar<boolean>(cdp, `!!document.querySelector('#timeline .nvc-login')`)) {
      expect(await esperarAte(`[...document.querySelectorAll('${seletor}')].some((e) => e.getClientRects().length)`)).toBe(true);
      await avaliar(cdp, `[...document.querySelectorAll('${seletor}')].find((e) => e.getClientRects().length).click()`);
    }
    expect(await esperarAte(`document.querySelector('#timeline .nvc-login') && document.querySelector('#timeline .cp-linha.cp-expirado')`, 45_000)).toBe(true);
  }

  /** Evidência do card (vídeo e prints de antes e depois): com XUM_PRINTS, salva a tela de cada caso. */
  async function print(nome: string): Promise<void> {
    const pasta = process.env.XUM_PRINTS;
    if (!pasta) return;
    const shot = await cdp.enviar<{ data: string }>("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(pasta, `${nome}.png`), Buffer.from(shot.data, "base64"));
  }

  const medir = () => avaliar<Medida>(cdp, `(() => {
    const c = document.querySelector('#timeline .nvc-login');
    const l = document.querySelector('#timeline .cp-linha.cp-expirado');
    c.scrollIntoView({ block: "center" });
    const balao = [...document.querySelectorAll('#timeline .bubble')].filter((b) => b.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
    const rc = c.getBoundingClientRect(); const rl = l.getBoundingClientRect();
    const rn = document.querySelector('#timeline .nv-linha')?.getBoundingClientRect();
    return { gapNav: rn ? Math.round(rn.top - rl.bottom) : null, esqNav: rn ? Math.round(rn.left) : null, gapAcima: Math.round(rc.top - balao.getBoundingClientRect().bottom), gap: Math.round(rl.top - rc.bottom), esqCartao: Math.round(rc.left), esqLinha: Math.round(rl.left),
      noMolde: c.classList.contains("cp"), erroComoAviso: !!c.querySelector('.cp-erro[role="alert"]') && !c.querySelector('.nvc-erro') };
  })()`);

  it("computador, tema claro: o cartão de login tem o respiro de uma fala acima e abaixo, e o mesmo recuo da linha da chave vencida", async () => {
    await abrir(1280, 860, "light");
    const m = await medir();
    await print("computador-claro");
    expect(m.gapAcima).toBeGreaterThanOrEqual(RESPIRO_MIN);
    expect(m.gap).toBeGreaterThanOrEqual(RESPIRO_MIN);
    expect(Math.abs(m.esqCartao - m.esqLinha)).toBeLessThanOrEqual(1);
    // A linha "Navegador do Nod · no seu Mac · Ver" logo abaixo: o mesmo respiro e o mesmo recuo.
    expect(m.gapNav).toBeGreaterThanOrEqual(RESPIRO_MIN);
    expect(Math.abs((m.esqNav ?? 0) - m.esqLinha)).toBeLessThanOrEqual(1);
  }, 60_000);

  it("no molde dos cartões do chat: o erro do Chrome é aviso, Entrar eu mesmo vem primeiro, o Chrome sem sessão fica desabilitado com o motivo, e Tab e Enter entram", async () => {
    const m = await medir();
    expect(m).toMatchObject({ noMolde: true, erroComoAviso: true });
    const botoes = await avaliar<{ texto: string; desabilitado: boolean; motivo: string }[]>(cdp, `[...document.querySelectorAll('#timeline .nvc-login button')].map((b) => ({ texto: b.textContent.trim(), desabilitado: b.disabled, motivo: (b.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ") }))`);
    expect(botoes.map((b) => b.texto)).toEqual(["Entrar eu mesmo", "Trazer do meu Chrome"]);
    expect(botoes[0]?.desabilitado).toBe(false);
    expect(botoes[1]?.desabilitado).toBe(true);
    expect(botoes[1]?.motivo).toContain(ERRO.replace(/\.$/u, ""));
    // Teclado: o primário recebe o foco com o anel visível, e o Enter nele é o clique (aqui só observado, sem ir ao servidor).
    await avaliar(cdp, `(() => { window.__escolha = ""; document.addEventListener("click", (e) => { const b = e.target.closest?.('[data-act="nv-login"]'); if (b) { window.__escolha = b.dataset.escolha; e.stopImmediatePropagation(); e.preventDefault(); } }, { capture: true, once: true }); document.querySelector('#timeline .nvc-login .cp-sim').focus(); })()`);
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 });
    const foco = await avaliar<{ texto: string; anel: string }>(cdp, `(() => { const b = document.activeElement; return { texto: b?.textContent.trim() ?? "", anel: getComputedStyle(b).outlineStyle }; })()`);
    expect(foco.texto).toBe("Entrar eu mesmo");
    expect(foco.anel).not.toBe("none");
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    expect(await avaliar<string>(cdp, "window.__escolha")).toBe("eu_mesmo");
  }, 30_000);

  it("celular, tema escuro: o mesmo respiro e recuo, e os botões com alvo de toque de 44 px", async () => {
    await abrir(390, 844, "dark");
    const m = await medir();
    await print("celular-escuro");
    expect(m.gapAcima).toBeGreaterThanOrEqual(RESPIRO_MIN);
    expect(m.gap).toBeGreaterThanOrEqual(RESPIRO_MIN);
    expect(Math.abs(m.esqCartao - m.esqLinha)).toBeLessThanOrEqual(1);
    expect(m.gapNav).toBeGreaterThanOrEqual(RESPIRO_MIN);
    expect(Math.abs((m.esqNav ?? 0) - m.esqLinha)).toBeLessThanOrEqual(1);
    const alturas = await avaliar<number[]>(cdp, `[...document.querySelectorAll('#timeline .nvc-login button')].map((b) => Math.round(b.getBoundingClientRect().height))`);
    for (const h of alturas) expect(h).toBeGreaterThanOrEqual(44);
  }, 60_000);
});
