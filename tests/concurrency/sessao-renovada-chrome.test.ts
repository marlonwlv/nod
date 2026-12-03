import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { cunharCookie } from "../../src/adapters/http/sessao-cookie.ts";
import { criarSessaoConta } from "../../src/repositories/contas.repo.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { SEGREDO_DE_TESTE, servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * NOD-511 (ADR-094, emenda de 2026-12-02): o celular apagava o cookie 30 dias depois do login, mesmo com uso diário. A
 * renovação mora no GET /api/sessao da ABERTURA, e quem a pede é o boot da web (web/main.ts). Os testes de unidade cobrem
 * o servidor e o `sessao.abertura()`; só este prova que o boot de verdade usa a abertura: com `sessaoApi.atual()` no boot
 * nenhum teste caía (mutante do QA do PR #430). App inteiro, Chrome real, banco real. Sem a web montada (npx vite build)
 * ou sem Chrome, pula, como quadro-celular-chrome.test.ts.
 */
// Regression: o boot da web voltando a ler a sessão sem o cabeçalho da abertura (o cookie do celular não renova)
// Found by /qa on 2026-12-02 (PR #430)

const WEB = join(process.cwd(), "dist/web");
const chrome = existsSync(join(WEB, "index.html")) ? (() => { try { return acharChrome(); } catch { return null; } })() : null;
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("NOD-511: o CI precisa da web montada (npx vite build) e do Chromium para o e2e da renovação do cookie");

const descrever = chrome ? describeIntegracao : describe.skip;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TRINTA_DIAS_S = 30 * 24 * 60 * 60;

type CookieCdp = { name: string; value: string; expires: number; httpOnly: boolean; secure: boolean; sameSite?: string; session: boolean };

descrever("NOD-511: a abertura do app renova o cookie da sessão web (Chrome real, app inteiro)", () => {
  let srv: ServidorCompleto;
  let cdp: Cdp;
  let dir: string;

  beforeAll(async () => {
    srv = await servidorCompleto({ env: { NOD_CONTAS: "1", NOD_STATIC_DIR: WEB } });
    dir = mkdtempSync(join(tmpdir(), "nod511-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp } = await abrirChrome(0, join(dir, "perfil")));
    await cdp.enviar("Page.enable");
    await cdp.enviar("Network.enable");
  }, 120_000);

  afterAll(async () => {
    cdp?.fechar();
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (!srv) return;
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: [], conversas: [] });
    await srv.desligar();
  }, 30_000);

  const cookie = async (): Promise<CookieCdp | undefined> =>
    (await cdp.enviar<{ cookies: CookieCdp[] }>("Network.getCookies", { urls: [srv.url] })).cookies.find((c) => c.name === "nod_sessao");
  const porCookie = (valor: string, expires?: number) =>
    cdp.enviar("Network.setCookie", { name: "nod_sessao", value: valor, url: srv.url, path: "/", httpOnly: true, sameSite: "Strict", ...(expires ? { expires } : {}) });

  /** Abre o app (o boot) e espera a resposta do GET /api/sessao dele chegar ao navegador. */
  async function abrirOApp(): Promise<void> {
    let viu = false;
    const parar = cdp.ouvir("Network.responseReceived", (p) => {
      const r = p.response as { url: string } | undefined;
      if (r && new URL(r.url).pathname === "/api/sessao") viu = true;
    });
    try {
      await cdp.enviar("Page.navigate", { url: srv.url });
      for (let t = 0; t < 20_000 && !viu; t += 100) await espera(100);
      if (!viu) throw new Error("o boot não leu GET /api/sessao em 20 s");
      await espera(300);
    } finally {
      parar();
    }
  }

  it("sessão web a segundos de vencer: abrir o app devolve o MESMO cookie com 30 dias, HttpOnly e SameSite=Strict", async () => {
    await cdp.enviar("Page.navigate", { url: srv.url });
    for (let t = 0; t < 10_000 && (await avaliar<string>(cdp, "document.readyState")) !== "complete"; t += 100) await espera(100);
    const st = await avaliar<number>(cdp, `fetch("/api/sessao/entrar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pessoaId: ${JSON.stringify(srv.pessoa.pessoaId)} }) }).then((r) => r.status)`);
    expect(st).toBe(200);
    const doLogin = await cookie();
    expect(doLogin).toBeDefined();
    // O fim dos 30 dias do login: o aparelho guarda o mesmo cookie por mais 60 s (a sessão no banco segue viva).
    await porCookie(doLogin!.value, Math.floor(Date.now() / 1000) + 60);
    expect((await cookie())!.expires - Date.now() / 1000).toBeLessThan(61);

    await abrirOApp();
    const renovado = await cookie();
    expect(renovado?.value).toBe(doLogin!.value);
    expect(renovado!.expires - Date.now() / 1000).toBeGreaterThan(TRINTA_DIAS_S - 120);
    expect(renovado).toMatchObject({ httpOnly: true, sameSite: "Strict", secure: false });
  }, 60_000);

  it("sessão da máquina (app do Mac/PC pela ponte): abrir o app não dá prazo ao cookie, que segue de sessão do navegador", async () => {
    const escopo = { tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId };
    const sid = await criarSessaoConta(srv.dbDono, { ...escopo, origem: "maquina", aparelho: "MacBook" });
    await porCookie(cunharCookie(escopo, SEGREDO_DE_TESTE, sid));
    expect((await cookie())!.session).toBe(true);

    await abrirOApp();
    const depois = await cookie();
    expect(depois?.value).toBe(cunharCookie(escopo, SEGREDO_DE_TESTE, sid));
    expect(depois!.session).toBe(true);
  }, 60_000);
});
