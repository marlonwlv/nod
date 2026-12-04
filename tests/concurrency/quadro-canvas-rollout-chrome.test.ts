import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { lerLiberacaoQuadros, lerLiberacaoQuadrosN } from "../../src/domain/flag-quadros.ts";
import { configurarLiberacaoQuadros, configurarLiberacaoQuadrosN } from "../../src/repositories/raio-x.repo.ts";
import { publicar } from "../../src/use-cases/canvas.ts";
import { depsSobreTrx } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto, type SessaoDeTeste } from "../helpers/servidor-completo.ts";
import type { EstadoOnboarding } from "../../src/contracts/onboarding.ts";

import { limparPessoaE2E } from "./limpeza-e2e.ts";

const pessoas: SessaoDeTeste[] = [];
const WEB = join(process.cwd(), "dist/web");
const saida = process.env.XUM31_EVIDENCIA;
let srv: ServidorCompleto;
let cdp: Cdp;
let encerrarChrome: (() => void) | undefined;

// O servidor e os dados são exclusivos do banco descartável desta worktree.
describeIntegracao("XUM-31: rollout e isolamento pela API e app real", () => {
  afterAll(async () => {
    cdp?.fechar(); encerrarChrome?.();
    if (!srv) return;
    await srv.fechar();
    try {
      for (const pessoa of pessoas) {
        await abrirTxEscopada(srv.db, pessoa)(async (trx) => {
          await trx`delete from canvas where owner_id = ${pessoa.pessoaId}`;
          await trx`delete from canvas_blobs where owner_id = ${pessoa.pessoaId}`;
          await trx`delete from canvas_instalacoes where owner_id = ${pessoa.pessoaId}`;
          await trx`delete from quadros where owner_id = ${pessoa.pessoaId}`;
        });
        await limparPessoaE2E(srv.db, srv.dbDono, pessoa, { agentes: [], conversas: [] });
      }
    } finally { await srv.desligar(); }
  });
  it("fora da lista: bloqueado antes, quadro e Canvas depois; sem sessão e outra pessoa continuam sem acesso", async () => {
    srv = await servidorCompleto({ env: { NOD_STATIC_DIR: WEB, NOD_QUADROS: "admins", NOD_ADMINS: "admin@exemplo.com", NOD_QUADROS_PESSOAS: "piloto@exemplo.com" } });
    pessoas.push(srv.pessoa);
    const onb = await srv.json<EstadoOnboarding>("GET", "onboarding");
    const bot = onb.guia!;
    expect(bot).toBeTruthy();
    await srv.json("POST", "onboarding/concluir", {});
    expect(await srv.json("PUT", "preferencias", { experimentos: { quadro: true } })).toMatchObject({ quadroLiberado: false, experimentos: { quadro: false } });
    expect((await srv.chamar("POST", `agentes/${bot.id}/quadro`, { meta: null, prazo: null })).status).toBe(403);

    const fotos: string[] = [];
    const foto = async (fase: string) => {
      if (!saida) return;
      await avaliar(cdp, `(() => { let e = document.getElementById('evidencia-xum31'); if (!e) { e = document.createElement('div'); e.id = 'evidencia-xum31'; e.style.cssText = 'position:fixed;bottom:8px;right:8px;z-index:2147483647;background:#111;color:#fff;padding:12px;font:14px sans-serif;border-radius:8px;pointer-events:none'; document.body.append(e); } e.textContent = ${JSON.stringify(`XUM-31 · Liberar quadro e canvas · PR #457 · ${fase}`)}; })()`);
      // Tempo só para a evidência visual; as asserções esperam condições do DOM.
      for (let i = 0; i < 12; i++) {
        const img = await cdp.enviar<{ data: string }>("Page.captureScreenshot", { format: "png" });
        const nome = `${String(fotos.length).padStart(4, "0")}.png`;
        writeFileSync(join(saida, nome), Buffer.from(img.data, "base64")); fotos.push(nome);
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    const ate = async (expressao: string) => srv.esperar(async () => await avaliar<boolean>(cdp, expressao), { timeoutMs: 20_000, nome: expressao });
    if (saida) {
      expect(existsSync(join(WEB, "index.html"))).toBe(true);
      mkdirSync(saida, { recursive: true });
      const chrome = await abrirChrome(0, join(saida, "perfil")); cdp = chrome.cdp; encerrarChrome = () => chrome.chrome.kill();
      await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await cdp.enviar("Network.setCookie", { name: "nod_sessao", value: srv.pessoa.cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" });
      await cdp.enviar("Page.navigate", { url: srv.url });
      await ate(`!!document.querySelector('#cabecalho')`);
      await foto("ANTES: pessoa comum fora da lista");
      expect(await avaliar(cdp, `!!document.querySelector('#cabecalho [data-pg-id="tarefas"]')`)).toBe(false);
    }

    configurarLiberacaoQuadros(lerLiberacaoQuadros({ NODE_ENV: "production" }));
    configurarLiberacaoQuadrosN(lerLiberacaoQuadrosN({ NODE_ENV: "production" }));
    expect(await srv.json("PUT", "preferencias", { experimentos: { quadro: true } })).toMatchObject({ quadroLiberado: true, modoDev: false, experimentos: { quadro: true } });
    await srv.json("POST", `agentes/${bot.id}/quadro`, { meta: null, prazo: null });
    await srv.json("POST", `agentes/${bot.id}/quadro/tarefas`, { titulo: "Quadro disponível para pessoa comum", status: "backlog" });
    await srv.json("PUT", "canvas/app", {});
    await srv.json("PUT", `canvas/app/acessos/${bot.id}`, { nivel: "criar_publicar" });
    const canvas = await abrirTxEscopada(srv.db, srv.pessoa)(async (trx) => {
      const d = depsSobreTrx(trx, srv.pessoa);
      await publicar(d, { agenteId: bot.id, bruto: { titulo: "Canvas da pessoa comum", issue: "TEST-31", jornadas: [{ titulo: "Disponível", telas: [{ id: "J1-1", html: "<h1>Canvas disponível</h1><p>Conteúdo privado desta pessoa.</p>" }] }] }, origemUrl: null, confianca: "confiavel" });
      return (await d.repos.canvas.porIssue(bot.id, "TEST-31"))!;
    });
    expect((await srv.chamar("GET", `canvas/${canvas.id}`)).status).toBe(200);
    const outra = srv.sessaoDe({ tenantId: srv.pessoa.tenantId, pessoaId: randomUUID() });
    await srv.dbDono`insert into pessoas (tenant_id, id, nome, iniciais) values (${outra.tenantId}, ${outra.pessoaId}, 'Outra pessoa', 'OP')`;
    pessoas.push(outra);
    await srv.json("PUT", "preferencias", { experimentos: { quadro: true } }, outra);
    expect((await srv.chamar("GET", `canvas/${canvas.id}`, undefined, outra)).status).toBe(404);
    expect((await srv.chamar("POST", `agentes/${bot.id}/quadro/tarefas`, { titulo: "Invadida", status: "backlog" }, outra)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/t/${srv.pessoa.tenantId}/canvas/${canvas.id}`)).status).toBe(401);
    if (saida) {
      await cdp.enviar("Page.navigate", { url: srv.url });
      await ate(`!!document.querySelector('#cabecalho [data-pg-id="tarefas"]')`);
      await avaliar(cdp, `document.querySelector('#cabecalho [data-pg-id="tarefas"]').click()`);
      await ate(`document.body.innerText.includes('Quadro disponível para pessoa comum')`);
      await foto("DEPOIS: Quadro disponível, Modo dev desligado");
      await avaliar(cdp, `document.querySelector('#cabecalho [data-pg-id="canvas"]').click()`);
      await ate(`!!document.querySelector('.cv-fer-nome')`);
      expect(await avaliar<string>(cdp, `document.querySelector('.cv-fer-nome')?.textContent`)).toContain('TEST-31');
      await foto("DEPOIS: Canvas disponível; outra pessoa recebe 404");
    }
  }, 120_000);
});
