// XUM-75 (épico P2 do benchmark XUM-51): o benchmark contínuo do navegador remoto. Roda os cenários de
// tests/helpers/navegador-benchmark/cenarios.ts sobre o caminho real (servidor → ponte HTTP → laço da máquina → motor
// agent-browser → Chromium), NOD_BENCH_REPETICOES vezes cada, cada repetição com um bot novo (perfil limpo). Mede acerto,
// chamadas, bytes ao modelo, latência p50/p95 e recuperação; mede o stream numa página animada (a decisão do codec);
// compara com docs/navegador-benchmark/base.json e reprova se houver regressão.
//
// Pulado sem NOD_NAVEGADOR_BENCH=1: sobe Chrome e leva minutos. Roda toda noite e à mão no workflow navegador-benchmark
// (docs/navegador-benchmark.md). Local:
//   NOD_NAVEGADOR_BENCH=1 NOD_CHROME=<chrome> DATABASE_URL_TEST=… DATABASE_URL_DONO=… \
//     npx vitest run --project concurrency tests/concurrency/navegador-benchmark-chrome.test.ts
// Saída em NOD_BENCH_SAIDA (padrão: <tmp>/nod-navegador-benchmark): relatorio.json, resumo.md e rodadas.json.
// NOD_BENCH_QUADROS=<pasta> guarda as imagens que o modelo recebeu. NOD_BENCH_ATUALIZAR_BASE=1 regrava a base com esta rodada (de propósito, revisada no PR como código).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { baseDoRelatorio, comparar, montarRelatorio, relatorioMarkdown, type Base, type RodadaMedida, type StreamMedido } from "../../scripts/navegador-benchmark/medidas.ts";
import { subirBancada, type Bancada } from "../helpers/navegador-benchmark/bancada.ts";
import { botMedido, CENARIOS, medirStream, type DesfechoCenario } from "../helpers/navegador-benchmark/cenarios.ts";

const LIGADO = process.env.NOD_NAVEGADOR_BENCH === "1";
const REPETICOES = Math.max(1, Math.min(20, Number(process.env.NOD_BENCH_REPETICOES ?? 3) || 3));
const SAIDA = process.env.NOD_BENCH_SAIDA ?? join(tmpdir(), "nod-navegador-benchmark");
const BASE = join(import.meta.dirname, "../../docs/navegador-benchmark/base.json");
/** Uma jornada que passa disto travou: conta como errada e o benchmark segue para a próxima. */
const PRAZO_CENARIO_MS = 120_000;
/** NOD_BENCH_QUADROS=<pasta>: guarda ali a imagem que o modelo recebeu em cada chamada (evidência do que o bot viu). */
const QUADROS = process.env.NOD_BENCH_QUADROS?.trim() || null;
const SO = process.env.NOD_BENCH_CENARIOS?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;

function versaoDoChrome(chrome: string): string | null {
  try { return execFileSync(chrome, ["--version"], { encoding: "utf8", timeout: 15_000 }).trim(); } catch { return null; }
}
function commitAtual(): string | null {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 12);
  try { return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; }
}
async function comPrazo<T>(p: Promise<T>, ms: number, nome: string): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_ok, falha) => { t = setTimeout(() => falha(new Error(`${nome} passou de ${ms / 1000} s`)), ms); })]);
  } finally { clearTimeout(t); }
}

describe.skipIf(!LIGADO)("benchmark contínuo do navegador remoto (XUM-75)", () => {
  let b: Bancada | null = null;
  const chrome = process.env.NOD_CHROME?.trim() ?? "";

  beforeAll(async () => {
    if (!chrome) throw new Error("NOD_CHROME ausente: o benchmark precisa do Chromium fixado");
    if (!process.env.DATABASE_URL_TEST) throw new Error("DATABASE_URL_TEST ausente: o benchmark sobe o servidor completo");
    b = await subirBancada(chrome);
  }, 120_000);

  afterAll(async () => { await b?.fechar(); }, 120_000);

  it(`mede ${CENARIOS.length} cenários × ${REPETICOES} repetições e compara com a base`, async () => {
    const bancada = b!;
    const rodadas: RodadaMedida[] = [];
    if (QUADROS) mkdirSync(QUADROS, { recursive: true });
    const cenarios = CENARIOS.filter((c) => !SO || SO.includes(c.nome));
    for (let rep = 1; rep <= REPETICOES; rep++) {
      for (const cen of cenarios) {
        bancada.sites.limpar();
        const bot = await bancada.novoBot();
        const plano = await bancada.turno(bot);
        const { ctx, chamadas } = botMedido(bancada, bot, plano, QUADROS ? { dir: QUADROS, prefixo: `r${rep}-${cen.nome}` } : undefined);
        bancada.cronometro.zerar(bot.agente.id);
        const t0 = performance.now();
        let d: DesfechoCenario;
        try { d = await comPrazo(cen.rodar(ctx), PRAZO_CENARIO_MS, cen.nome); } catch (e) { d = { ok: false, motivo: e instanceof Error ? e.message : String(e) }; }
        const msTotal = performance.now() - t0;
        rodadas.push({ cenario: cen.nome, ok: d.ok, ...(d.motivo ? { motivo: d.motivo } : {}), chamadas, msTotal, msMotor: bancada.cronometro.total(bot.agente.id), ...(d.recuperacaoMs !== undefined ? { recuperacaoMs: d.recuperacaoMs } : {}), ...(d.chamadasAteRecuperar !== undefined ? { chamadasAteRecuperar: d.chamadasAteRecuperar } : {}) });
        // eslint-disable-next-line no-console
        console.log(`[benchmark] ${rep}/${REPETICOES} ${cen.nome}: ${d.ok ? "ok" : `FALHOU (${d.motivo})`} · ${chamadas.length} chamadas · ${Math.round(msTotal)} ms`);
        await bancada.descartarBot(bot);
      }
    }

    let stream: StreamMedido | null = null;
    const streamEsperado = !SO || SO.includes("stream");
    if (streamEsperado) {
      const bot = await bancada.novoBot();
      stream = await comPrazo(medirStream(bancada, bot, await bancada.turno(bot)), 60_000, "stream").catch(() => null);
      await bancada.descartarBot(bot);
    }

    const relatorio = montarRelatorio({ rodadas, stream, commit: commitAtual(), chrome: versaoDoChrome(chrome), plataforma: `${process.platform}-${process.arch}`, repeticoes: REPETICOES });
    const base = existsSync(BASE) ? JSON.parse(readFileSync(BASE, "utf8")) as Base : null;
    // Só um pedaço dos cenários (NOD_BENCH_CENARIOS) compara só o que rodou: o que não rodou não "sumiu".
    const baseDoQueRodou = base && SO ? { ...base, cenarios: Object.fromEntries(Object.entries(base.cenarios).filter(([n]) => SO.includes(n))) } : base;
    const achados = comparar(relatorio, baseDoQueRodou, { streamEsperado });
    const resumo = relatorioMarkdown(relatorio, achados);
    mkdirSync(SAIDA, { recursive: true });
    writeFileSync(join(SAIDA, "relatorio.json"), `${JSON.stringify(relatorio, null, 2)}\n`);
    writeFileSync(join(SAIDA, "rodadas.json"), `${JSON.stringify(rodadas, null, 2)}\n`);
    writeFileSync(join(SAIDA, "resumo.md"), resumo);
    // eslint-disable-next-line no-console
    console.log(resumo);
    if (process.env.NOD_BENCH_ATUALIZAR_BASE === "1") {
      // Regravar aceita regressão contra a base velha (é o motivo de regravar), não jornada errada nem stream que não
      // mediu: `baseDoRelatorio` recusa a primeira, e a rodada parcial mantém os cenários que não rodaram.
      expect(achados.filter((a) => a.grave && a.metrica === "stream")).toEqual([]);
      const nova = baseDoRelatorio(relatorio, `${relatorio.ambiente.plataforma}, ${relatorio.ambiente.chrome ?? "Chrome ?"}, commit ${relatorio.commit ?? "?"}, ${relatorio.geradoEm.slice(0, 10)}, ${REPETICOES} repetições`, base);
      mkdirSync(join(BASE, ".."), { recursive: true });
      writeFileSync(BASE, `${JSON.stringify(nova, null, 2)}\n`);
      return;
    }
    expect(achados.filter((a) => a.grave).map((a) => `${a.cenario} (${a.metrica}): ${a.frase}`)).toEqual([]);
  }, 60 * 60_000);
});
