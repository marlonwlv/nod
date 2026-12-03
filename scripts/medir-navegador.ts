/**
 * Mede o navegador do bot no motor (o agent-browser de verdade, um Chrome real), sem servidor nem banco: o tempo de cada
 * comando, o de cada processo do CLI, o Chrome a frio, o tamanho das leituras e a CPU/RAM do Chrome. Roda o roteiro da
 * perf do navegador (Wikipedia pt → busca → resultado → texto → g1) do jeito que o portão chama o motor (os comandos
 * extras de cada ferramenta inclusos: a caixa do alvo, a URL depois do clique, o detector de CAPTCHA e as abas).
 *
 * Uso: NOD_NAVEGADOR_CHROME=<chrome> node scripts/medir-navegador.ts [--rodadas 3] [--saida medicao.json] [--playwright]
 *   --playwright: o mesmo roteiro direto pelo Playwright (uma conexão CDP, sem processo por comando), para comparar
 *   (NOD_PLAYWRIGHT=<caminho do index.mjs do playwright-core>, que não é dependência do nod).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarMotorAgentBrowser, executorPadrao, type ExecutorProcesso, type MotorNavegador, type SessaoNavegador } from "../src/adapters/navegador/motor-agent-browser.ts";
import { DETECTAR_DESAFIO } from "../src/adapters/fundo/navegadores.ts";

const arg = (nome: string, padrao: string | null = null): string | null => {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? (process.argv[i + 1] ?? "") : padrao;
};
const rodadas = Number(arg("rodadas", "3"));
const saida = arg("saida");
const chrome = process.env.NOD_NAVEGADOR_CHROME ?? null;
const agora = () => performance.now();
const escrever = (...partes: unknown[]) => { process.stdout.write(`${partes.map(String).join(" ")}\n`); };
const tokens = (s: string) => Math.round(s.length / 3.5);

type Processo = { comando: string; ms: number };
const processos: Processo[] = [];
const cronometrado: ExecutorProcesso = async (p) => {
  const t = agora();
  const r = await executorPadrao(p);
  processos.push({ comando: p.args.slice(0, 2).join(" "), ms: agora() - t });
  return r;
};

/**
 * CPU (s acumulados) e RAM do Chrome desta medição (os processos com a pasta de dados no argv). RAM em PSS (a memória
 * compartilhada dividida entre os processos), pois a soma do RSS conta a mesma página várias vezes; o RSS vai junto.
 */
function chromeUso(marca: string): { processos: number; pssMb: number; rssMb: number; cpuS: number } {
  try {
    const out = execFileSync("ps", ["-eo", "pid=,rss=,times=,args="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    let n = 0; let rss = 0; let cpu = 0; let pss = 0;
    for (const l of out.split("\n")) {
      if (!l.includes(marca) || !/chrom/i.test(l)) continue;
      const [pid, r, t] = l.trim().split(/\s+/);
      n++; rss += Number(r); cpu += Number(t);
      try { pss += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0); } catch { /* saiu */ }
    }
    return { processos: n, pssMb: Math.round(pss / 1024), rssMb: Math.round(rss / 1024), cpuS: cpu };
  } catch { return { processos: 0, pssMb: 0, rssMb: 0, cpuS: 0 }; }
}

type Passo = { passo: string; ferramenta: string; ms: number; comandos: number; msProcessos: number; extra?: Record<string, unknown> };

/** Uma ferramenta como o portão a roda hoje (`efeito` + `passo` + `conferirDesafio` de fundo/navegadores.ts). */
async function ferramenta(m: MotorNavegador, s: SessaoNavegador, nome: string, fn: () => Promise<Record<string, unknown> | void>, extras: { caixa?: string; url?: boolean; abas?: boolean; desafio?: boolean; mirarMs?: number }): Promise<Passo> {
  const antes = processos.length;
  const t = agora();
  if (extras.caixa) await m.obter(s, "caixa", extras.caixa).catch(() => null);
  if (extras.mirarMs) await new Promise((r) => setTimeout(r, extras.mirarMs));
  const extra = (await fn()) ?? undefined;
  if (extras.abas) await m.abas(s).catch(() => null);
  if (extras.url) await m.url(s).catch(() => null);
  if (extras.desafio) await m.avaliar(s, DETECTAR_DESAFIO).catch(() => null);
  const novos = processos.slice(antes);
  return { passo: nome, ferramenta: nome.split(" ")[0]!, ms: Math.round(agora() - t), comandos: novos.length, msProcessos: Math.round(novos.reduce((a, p) => a + p.ms, 0)), ...(extra ? { extra } : {}) };
}

const achar = (refs: Readonly<Record<string, { papel: string; nome: string }>>, papel: RegExp, nome: RegExp = /./) =>
  Object.entries(refs).find(([, r]) => papel.test(r.papel) && nome.test(r.nome))?.[0] ?? null;

async function roteiroNod(rodada: number) {
  const dados = await mkdtemp(join(tmpdir(), "nod-medir-"));
  processos.length = 0;
  const m = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 7), chrome, executor: cronometrado, ociosoMs: 120_000 });
  const s = { agenteId: `00000000-0000-4000-8000-00000000000${rodada}` };
  const passos: Passo[] = [];
  const clique = { url: true, desafio: true, mirarMs: 300 } as const;

  passos.push(await ferramenta(m, s, "navegador_abrir wikipedia (a frio)", async () => ({ titulo: (await m.abrir(s, "https://pt.wikipedia.org/wiki/Wikip%C3%A9dia:P%C3%A1gina_principal")).titulo }), { abas: true, desafio: true }));
  const frio = [...processos];
  let l = await m.ler(s);
  passos.push(await ferramenta(m, s, "navegador_ler wikipedia", async () => { l = await m.ler(s); return { refs: Object.keys(l.refs).length, chars: l.arvore.length, tokens: tokens(l.arvore) }; }, { desafio: true }));
  const busca = achar(l.refs, /searchbox|combobox|textbox/, /pesquis|busca|search/i) ?? achar(l.refs, /searchbox|combobox/);
  if (!busca) throw new Error("caixa de busca da Wikipedia não achada");
  passos.push(await ferramenta(m, s, "navegador_preencher busca", async () => { await m.preencher(s, busca, "Machado de Assis"); }, { caixa: busca, url: true }));
  passos.push(await ferramenta(m, s, "navegador_tecla Enter", async () => { await m.tecla(s, "Enter"); }, { url: true, desafio: true }));
  passos.push(await ferramenta(m, s, "navegador_ler resultado", async () => { l = await m.ler(s); return { refs: Object.keys(l.refs).length, chars: l.arvore.length, tokens: tokens(l.arvore) }; }, { desafio: true }));
  const link = achar(l.refs, /^link$/, /Dom Casmurro|Mem[oó]rias P[oó]stumas|Academia Brasileira/i) ?? achar(l.refs, /^link$/, /.{6,}/);
  if (!link) throw new Error("link do resultado não achado");
  passos.push(await ferramenta(m, s, "navegador_clicar resultado", async () => { await m.clicar(s, link); }, { caixa: link, ...clique }));
  passos.push(await ferramenta(m, s, "navegador_texto artigo", async () => { const t = await m.texto(s); return { chars: t.length, tokens: tokens(t.slice(0, 20_000)) }; }, {}));
  passos.push(await ferramenta(m, s, "navegador_abrir g1", async () => ({ titulo: (await m.abrir(s, "https://g1.globo.com/")).titulo }), { abas: true, desafio: true }));
  passos.push(await ferramenta(m, s, "navegador_ler g1", async () => { l = await m.ler(s); return { refs: Object.keys(l.refs).length, chars: l.arvore.length, tokens: tokens(l.arvore) }; }, { desafio: true }));
  passos.push(await ferramenta(m, s, "navegador_ler g1 (árvore inteira)", async () => { const c = await m.ler(s, { soInterativos: false }); return { refs: Object.keys(c.refs).length, chars: c.arvore.length, tokens: tokens(c.arvore) }; }, {}));
  passos.push(await ferramenta(m, s, "navegador_ver g1", async () => { const p = await m.print(s); return { kb: Math.round(p.jpeg.length * 0.75 / 1024) }; }, { desafio: true }));

  // O custo fixo do CLI: o comando mais barato que existe (`get url`), dez vezes.
  const fixos: number[] = [];
  for (let i = 0; i < 10; i++) { const t = agora(); await m.url(s); fixos.push(agora() - t); }
  const uso = chromeUso(dados);
  await m.fechar(s);
  return { rodada, passos, total: passos.reduce((a, p) => a + p.ms, 0), comandos: passos.reduce((a, p) => a + p.comandos, 0), frio: frio.map((p) => ({ ...p, ms: Math.round(p.ms) })), getUrlMs: fixos.map(Math.round), chrome: uso };
}

/** O mesmo roteiro pelo Playwright direto (um processo, uma conexão CDP): o piso do que o Chrome custa. */
async function roteiroPlaywright() {
  // Fora das dependências do nod: NOD_PLAYWRIGHT aponta o index.mjs de um playwright(-core) instalado à parte.
  const modulo: string = process.env.NOD_PLAYWRIGHT ?? "playwright";
  type Loc = { first(): Loc; fill(t: string): Promise<void>; click(): Promise<void>; ariaSnapshot(): Promise<string>; innerText(): Promise<string> };
  type Pagina = { goto(u: string): Promise<unknown>; locator(sel: string): Loc; getByRole(papel: string, o: { name: RegExp }): Loc; keyboard: { press(k: string): Promise<void> }; url(): string; waitForURL(u: RegExp | ((u: URL) => boolean)): Promise<void>; screenshot(o: Record<string, unknown>): Promise<unknown> };
  type Chrome = { newContext(o: Record<string, unknown>): Promise<{ newPage(): Promise<Pagina> }>; close(): Promise<void> };
  const { chromium } = await import(modulo) as { chromium: { launch(o: Record<string, unknown>): Promise<Chrome> } };
  const t0 = agora();
  const b = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}), args: ["--lang=pt-BR"] });
  const pg = await (await b.newContext({ locale: "pt-BR" })).newPage();
  const passos: { passo: string; ms: number }[] = [];
  const medir = async (passo: string, fn: () => Promise<unknown>) => { const t = agora(); await fn(); passos.push({ passo, ms: Math.round(agora() - t) }); };
  await medir("abrir wikipedia (a frio, com o launch)", async () => { await pg.goto("https://pt.wikipedia.org/wiki/Wikip%C3%A9dia:P%C3%A1gina_principal"); });
  passos[0]!.ms = Math.round(agora() - t0);
  await medir("ler wikipedia (ariaSnapshot)", () => pg.locator("body").ariaSnapshot());
  await medir("preencher busca", () => pg.locator("input[name=search]:visible").first().fill("Machado de Assis"));
  await medir("tecla Enter", async () => { await pg.keyboard.press("Enter"); await pg.waitForURL(/Machado_de_Assis/); });
  await medir("ler resultado", () => pg.locator("body").ariaSnapshot());
  await medir("clicar resultado", async () => { const antes = pg.url(); await pg.getByRole("link", { name: /^(Dom Casmurro|Memórias Póstumas de Brás Cubas)$/ }).first().click(); await pg.waitForURL((u: URL) => u.toString() !== antes); });
  await medir("texto artigo", () => pg.locator("body").innerText());
  await medir("abrir g1", () => pg.goto("https://g1.globo.com/"));
  await medir("ler g1", () => pg.locator("body").ariaSnapshot());
  await medir("print g1", () => pg.screenshot({ type: "jpeg", quality: 70 }));
  await b.close();
  return { passos, total: passos.reduce((a, p) => a + p.ms, 0) };
}

const resultado: Record<string, unknown> = { quando: new Date().toISOString(), chrome, nproc: Number(execFileSync("nproc", { encoding: "utf8" }).trim()) };
const nod = [];
for (let r = 1; r <= (process.argv.includes("--so-playwright") ? 0 : rodadas); r++) {
  const x = await roteiroNod(r);
  nod.push(x);
  escrever(`rodada ${r}: ${Math.round(x.total)} ms, ${x.comandos} comandos; get url ${x.getUrlMs.join("/")} ms`);
  for (const p of x.passos) escrever(`  ${p.passo.padEnd(36)} ${String(p.ms).padStart(6)} ms  ${p.comandos} cmd  ${p.extra ? JSON.stringify(p.extra) : ""}`);
  escrever("  a frio:", x.frio.map((p) => `${p.comando} ${p.ms}`).join(" | "), "| chrome:", JSON.stringify(x.chrome));
}
resultado.nod = nod;
if (process.argv.includes("--playwright") || process.argv.includes("--so-playwright")) {
  const pw = [];
  for (let r = 1; r <= rodadas; r++) { const x = await roteiroPlaywright(); pw.push(x); escrever(`playwright ${r}: ${x.total} ms`, x.passos.map((p) => `${p.passo} ${p.ms}`).join(" | ")); }
  resultado.playwright = pw;
}
if (saida) await writeFile(saida, JSON.stringify(resultado, null, 2));
