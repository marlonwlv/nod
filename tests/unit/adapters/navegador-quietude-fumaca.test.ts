import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarMotorAgentBrowser, type MotorNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { TETO_ACAO_MS } from "../../../src/domain/navegador-quietude.ts";

/**
 * XUM-64 no Chrome de verdade: um site local com busca lenta (fetch de 800 ms), polling a cada 250 ms, fetch abortado,
 * link para página lenta e uma requisição que nunca volta. Pulado sem NOD_NAVEGADOR_FUMACA=1 (sobe Chrome); rode sozinho.
 * A contenção de rede (XUM-56) fica de fora só aqui: ela recusa o 127.0.0.1 do site de teste.
 */
// medido em 2026-12-08: ~14 s na nod-motor-teste (Chrome 159, agent-browser 0.43.0), 5 s deles no teto da requisição pendurada.
vi.setConfig({ testTimeout: 120_000 });

const LIGADO = process.env.NOD_NAVEGADOR_FUMACA === "1";
const chrome = process.env.NOD_NAVEGADOR_CHROME ?? null;
const PAGINA = `<!doctype html><meta charset=utf-8><title>Loja</title>
<button id=buscar onclick="document.getElementById('r').textContent='Buscando…';fetch('/lento?ms=800').then(r=>r.json()).then(()=>{document.getElementById('r').innerHTML='<p>Resultado pronto</p>'})">Buscar</button>
<button id=abortar onclick="const c=new AbortController();fetch('/lento?ms=4000',{signal:c.signal}).catch(()=>{document.getElementById('r').textContent='Cancelado'});setTimeout(()=>c.abort(),150)">Abortar</button>
<button id=pendurar onclick="fetch('/pendura');document.getElementById('r').textContent='Esperando…'">Pendurar</button>
<button id=confirmar onclick="fetch('/lento?ms=300').then(()=>{document.getElementById('r').textContent=String(confirm('Salvar?'))})">Confirmar</button>
<a id=ir href="/devagar">Ir</a><div id=r></div>
<script>setInterval(()=>fetch('/poll?t='+Date.now()),250)</script>`;

let servidor: Server;
let base = "";
let dados = "";
const abertos: { m: MotorNavegador; s: { agenteId: string } }[] = [];

beforeAll(async () => {
  if (!LIGADO) return;
  servidor = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/lento") { setTimeout(() => { res.setHeader("content-type", "application/json"); res.end("{}"); }, Number(u.searchParams.get("ms"))); return; }
    if (u.pathname === "/poll") { res.end("ok"); return; }
    if (u.pathname === "/pendura") { req.on("close", () => res.destroy()); return; }
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (u.pathname === "/devagar") { setTimeout(() => res.end("<!doctype html><title>Devagar</title><h1>Chegou</h1>"), 700); return; }
    res.end(PAGINA);
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  dados = await mkdtemp(join(tmpdir(), "nod-quietude-fumaca-"));
});
afterAll(async () => {
  for (const { m, s } of abertos) await m.fechar(s).catch(() => undefined);
  servidor?.closeAllConnections();
  servidor?.close();
  if (dados) await rm(dados, { recursive: true, force: true });
});

const motor = (agenteId: string, quietude: boolean) => {
  const m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 3), chrome, ociosoMs: 60_000, quietude, rede: async () => ({ argsChrome: [] }) });
  const s = { agenteId };
  abertos.push({ m, s });
  return { m, s };
};

describe.skipIf(!LIGADO)("a página assenta de verdade depois da ação", () => {
  it("antes (sem a espera): logo depois do clique a busca ainda não voltou", async () => {
    const { m, s } = motor("00000000-0000-4000-8000-0000000000a1", false);
    await m.abrir(s, base);
    expect(await m.clicar(s, "#buscar")).toBeUndefined();
    expect(await m.texto(s, "#r")).not.toContain("Resultado pronto");
  });

  it("depois: o clique volta quando a busca voltou e o DOM parou; o polling não segura", async () => {
    const { m, s } = motor("00000000-0000-4000-8000-0000000000a2", true);
    const aberto = await m.abrir(s, base);
    expect(aberto.assentamento).toMatchObject({ estavel: true });
    const a = await m.clicar(s, "#buscar");
    expect(a).toMatchObject({ estavel: true });
    expect((a as { ms: number }).ms).toBeGreaterThanOrEqual(700);
    expect((a as { ms: number }).ms).toBeLessThan(TETO_ACAO_MS);
    expect(await m.texto(s, "#r")).toContain("Resultado pronto");
  });

  it("o fetch abortado termina (a página registra o recurso) e não prende até o teto", async () => {
    const { m, s } = motor("00000000-0000-4000-8000-0000000000a2", true);
    const a = await m.clicar(s, "#abortar");
    expect(a).toMatchObject({ estavel: true });
    expect((a as { ms: number }).ms).toBeLessThan(2_000);
    expect(await m.texto(s, "#r")).toContain("Cancelado");
  });

  it("revisão: o confirm que abre no meio da espera volta como diálogo na hora (antes: sem medida no teto de 5 s)", async () => {
    const { m, s } = motor("00000000-0000-4000-8000-0000000000a4", true);
    await m.abrir(s, base);
    const a = await m.clicar(s, "#confirmar");
    expect(a).toMatchObject({ estavel: false, motivo: "dialogo" });
    expect((a as { ms: number }).ms).toBeLessThan(TETO_ACAO_MS / 2);
    // O esperar sem argumentos com o diálogo ainda aberto diz o mesmo; respondido, a página assenta.
    expect(await m.esperar(s, {})).toMatchObject({ estavel: false, motivo: "dialogo" });
    expect(await m.dialogo(s, true)).toMatchObject({ estavel: true });
    expect(await m.texto(s, "#r")).toContain("true");
  });

  it("o link para a página lenta espera o documento novo", async () => {
    const { m, s } = motor("00000000-0000-4000-8000-0000000000a2", true);
    const a = await m.clicar(s, "#ir");
    expect(a).toMatchObject({ estavel: true });
    expect(await m.url(s)).toBe(`${base}/devagar`);
    expect(await m.texto(s)).toContain("Chegou");
  });

  it("a requisição que nunca volta: para no teto e diz por quê; o esperar sem argumentos também", async () => {
    const { m, s } = motor("00000000-0000-4000-8000-0000000000a2", true);
    await m.abrir(s, base);
    const a = await m.clicar(s, "#pendurar");
    expect(a).toMatchObject({ estavel: false, motivo: "rede", pendentes: 1 });
    expect((a as { ms: number }).ms).toBeGreaterThanOrEqual(TETO_ACAO_MS - 200);
    // A página sem nada no ar (o polling não conta): o esperar assenta rápido.
    const { m: m2, s: s2 } = motor("00000000-0000-4000-8000-0000000000a3", true);
    await m2.abrir(s2, base);
    expect(await m2.esperar(s2, {})).toMatchObject({ estavel: true });
  });
});
