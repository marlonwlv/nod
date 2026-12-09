import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { criarMotorAgentBrowser, type MotorNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { criarZeladorRecursos, type ZeladorRecursos } from "../../../src/adapters/navegador/zelador-recursos.ts";
import { CONGELAR_APOS_MS, DESCARREGAR_APOS_MS } from "../../../src/domain/navegador-watchdog.ts";

/**
 * XUM-67 (QA do PR #527): o zelador sobre o motor de verdade, num Chrome de verdade. Duas abas; a de fundo roda um timer
 * que gasta CPU. Parada há 2 min (relógio do zelador), congela e a CPU dela some; o bot troca para ela e ela acorda com o
 * estado de antes; parada há 15 min, descarrega e aparece com a URL de antes; trocar para ela reabre a URL. Fechado o
 * Chrome, o zelador não acha nada e não religa. Sem a contenção de rede (a página é do 127.0.0.1, que ela barra). Pulado sem NOD_NAVEGADOR_FUMACA=1 (sobe Chrome); NOD_NAVEGADOR_CHROME
 * aponta o binário.
 */
vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const LIGADO = process.env.NOD_NAVEGADOR_FUMACA === "1";
const s = { agenteId: "00000000-0000-4000-8000-0000000000f8" };
const LIVRE = { trabalhando: false, comPessoa: false };
let servidor: Server | null = null;
let porta = 0;
let dados: string | null = null;
let cru: MotorNavegador | null = null;
let m: MotorNavegador | null = null;
let z: ZeladorRecursos | null = null;
let relogio = 1_000_000;

// A aba "/pesada" gasta ~300 ms de CPU por volta do timer (o Chrome segura o timer da aba de fundo em 1 por segundo).
const PAGINA = (pesada: boolean) => `<!doctype html><title>${pesada ? "Pesada" : "Leve"}</title><script>window.n=0;setInterval(()=>{const t=performance.now();while(performance.now()-t<${pesada ? 300 : 0});window.n++;},${pesada ? 100 : 1000});</script>`;

beforeAll(async () => {
  if (!LIGADO) return;
  servidor = createServer((req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(PAGINA(req.url === "/pesada")); });
  await new Promise<void>((ok) => servidor!.listen(0, "127.0.0.1", ok));
  porta = (servidor.address() as { port: number }).port;
  dados = await mkdtemp(join(tmpdir(), "nod-navegador-zelador-"));
  cru = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 8), chrome: process.env.NOD_NAVEGADOR_CHROME ?? null, ociosoMs: 120_000, quietude: false, rede: async () => ({ argsChrome: [] }) });
  z = criarZeladorRecursos({ agora: () => relogio });
  m = z.envolver(cru);
});

afterAll(async () => {
  await m?.fechar(s).catch(() => undefined);
  if (dados) await rm(dados, { recursive: true, force: true });
  servidor?.close();
});

/** Os núcleos que o Chrome inteiro gastou numa janela, pela CPU acumulada que o zelador lê. */
async function nucleos(ms: number): Promise<number> {
  const a = await cru!.recursos!(s);
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, ms));
  const b = await cru!.recursos!(s);
  return (b!.cpuSeg - a!.cpuSeg) / ((Date.now() - t0) / 1000);
}
const contador = async () => Number(await m!.avaliar(s, "window.n"));
const url = (p: string) => `http://127.0.0.1:${porta}${p}`;

it.skipIf(!LIGADO)("congela a aba de fundo parada (a CPU some), acorda pelo bot com o estado, descarrega e reabre a URL guardada; fechado, não religa", async () => {
  await m!.abrir(s, url("/pesada"));
  await new Promise((r) => setTimeout(r, 1500));
  const antesDeSair = await contador();
  await m!.abaNova(s, url("/leve"));
  const abas = await m!.abas(s);
  expect(abas.map((a) => [a.id, a.ativa])).toEqual([["t1", false], ["t2", true]]);
  expect(await z!.zelar(m!, s, LIVRE)).toMatchObject({ acao: "nada", mexeu: false });

  const rodando = await nucleos(8_000);
  relogio += CONGELAR_APOS_MS;
  expect(await z!.zelar(m!, s, LIVRE)).toMatchObject({ mexeu: true });
  expect(z!.cicloDe(s.agenteId, "t1")).toBe("congelada");
  expect((await m!.abas(s)).find((a) => a.id === "t1")).toMatchObject({ dormindo: "congelada", url: url("/pesada") });
  const congelada = await nucleos(8_000);
  // medido em 2026-12-09 (QA, host com load ~35 em 8 núcleos): ~0,22 núcleo rodando, ~0,02 congelada.
  expect(rodando).toBeGreaterThan(0.05);
  expect(congelada).toBeLessThan(rodando / 2);

  // O bot traz a aba para frente: ela acorda, com o contador de antes (nada se perdeu) e andando de novo.
  await m!.abaTrocar(s, "t1");
  expect(z!.cicloDe(s.agenteId, "t1")).toBe("viva");
  const n1 = await contador();
  expect(n1).toBeGreaterThanOrEqual(antesDeSair);
  await new Promise((r) => setTimeout(r, 1500));
  expect(await contador()).toBeGreaterThan(n1);

  // De volta à leve; a pesada fica parada 15 min e descarrega: vai para about:blank e aparece com a URL de antes.
  await m!.abaTrocar(s, "t2");
  await m!.abas(s);
  relogio += DESCARREGAR_APOS_MS;
  expect(await z!.zelar(m!, s, LIVRE)).toMatchObject({ mexeu: true });
  expect(z!.cicloDe(s.agenteId, "t1")).toBe("descarregada");
  // Como o varredor faz (mexeu → lista as abas na hora): medido aqui, o `tab` ainda mostra a URL de antes por ~0,5 s
  // depois do Page.navigate. Essa lista atrasada não pode passar a aba por "navegada por alguém" e perder a URL guardada.
  await m!.abas(s);
  await vi.waitFor(async () => expect((await cru!.abas(s)).find((a) => a.id === "t1")).toMatchObject({ url: "about:blank", ativa: false }), { timeout: 10_000, interval: 250 });
  expect(z!.cicloDe(s.agenteId, "t1")).toBe("descarregada");
  expect((await m!.abas(s)).find((a) => a.id === "t1")).toMatchObject({ url: url("/pesada"), titulo: "Pesada", dormindo: "descarregada" });

  // Trazida para frente, volta à URL guardada.
  await m!.abaTrocar(s, "t1");
  expect((await cru!.abas(s)).find((a) => a.id === "t1")).toMatchObject({ url: url("/pesada"), ativa: true });
  expect(z!.cicloDe(s.agenteId, "t1")).toBe("viva");

  // Fechado (a pausa), o zelador não acha o Chrome e não manda nada que o religue.
  await m!.fechar(s);
  expect(await cru!.recursos!(s)).toBeNull();
  expect(await z!.zelar(m!, s, LIVRE)).toEqual({ acao: "nada", saude: null, mexeu: false });
  const vivos = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(`--user-data-dir=${join(dados!, "")}`) && !l.startsWith("ps "));
  expect(vivos).toEqual([]);
});
