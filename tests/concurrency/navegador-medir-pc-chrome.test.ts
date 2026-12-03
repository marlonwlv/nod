// Perf do navegador do bot no PC (2026-12-03, "o navegador do bot no Windows está muito lento"): o caminho inteiro de
// uma ferramenta, medido com o Chrome de verdade. Servidor completo com NOD_NAVEGADOR_NA_MAQUINA=1 → ponte HTTP real
// (chave de máquina, long-poll `navegador/puxar`, `navegador/resultado`) → o laço do navegador da máquina
// (iniciarNavegadorDaMaquina, o mesmo do app do Windows) → o motor de verdade (agent-browser 0.43.0 + Chrome). O bot
// chama as ferramentas pelo HTTP interno com o token do turno, como o CLI. Roteiro: Wikipedia pt → busca → resultado →
// texto → g1. Separa o tempo do motor (na máquina) do tempo do canal e do portão (servidor ↔ máquina).
//
// Opt-in, porque abre sites de verdade: NOD_MEDIR_NAVEGADOR=1 NOD_NAVEGADOR_CHROME=<chrome> [NOD_MEDIR_SAIDA=x.json]
//   npx vitest run --project concurrency tests/concurrency/navegador-medir-pc-chrome.test.ts
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import type { ResultadoChamada } from "../../src/use-cases/chamar-ferramenta.ts";
import { emitirPlanoTurno } from "../../src/use-cases/emitir-plano-turno.ts";
import { iniciarNavegadorDaMaquina, type NavegadorDaMaquina } from "../../src/adapters/executor/navegador.ts";
import { criarPonteHttp } from "../../src/adapters/executor/ponte-http.ts";
import { criarMotorAgentBrowser, executorPadrao, type ExecutorProcesso, type MotorNavegador } from "../../src/adapters/navegador/motor-agent-browser.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

type Bot = { agente: Agente; conversa: Conversa };
const ligado = process.env.NOD_MEDIR_NAVEGADOR === "1";
const agora = () => performance.now();

/** O motor da máquina, cronometrado: o tempo de cada operação e de cada processo do agent-browser. */
function motorCronometrado(dados: string, ops: { op: string; ms: number }[], processos: { cmd: string; ms: number }[]): MotorNavegador {
  const executor: ExecutorProcesso = async (p) => {
    const t = agora();
    try { return await executorPadrao(p); } finally { processos.push({ cmd: p.args.slice(0, 2).join(" "), ms: agora() - t }); }
  };
  const real = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 9), chrome: process.env.NOD_NAVEGADOR_CHROME ?? null, executor, ociosoMs: 120_000 });
  return new Proxy(real, {
    get(alvo, nome: string) {
      const v = (alvo as unknown as Record<string, unknown>)[nome];
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        const t = agora();
        try { return await (v as (...a: unknown[]) => Promise<unknown>).apply(alvo, args); } finally { ops.push({ op: nome, ms: agora() - t }); }
      };
    },
  });
}

const suite = ligado ? describeIntegracao : (nome: string, fn: () => void) => describe.skip(nome, fn);

suite("navegador do bot no PC: o tempo de cada ferramenta, ponta a ponta, com o Chrome de verdade", () => {
  let srv: ServidorCompleto;
  const bots: Bot[] = [];
  let laco: NavegadorDaMaquina | null = null;
  let anuncio: ReturnType<typeof setInterval> | null = null;
  let dados = "";

  beforeAll(async () => {
    // NOD_MEDIR_DADOS fixa a pasta dos navegadores entre rodadas (o que a máquina guarda de uma vez para a outra).
    dados = process.env.NOD_MEDIR_DADOS ?? await mkdtemp(join(tmpdir(), "nod-medir-pc-"));
    srv = await servidorCompleto({ env: { NOD_MODO: "compartilhado", NOD_NAVEGADOR_NA_MAQUINA: "1" }, intervalos: { orquestradorMs: 3_600_000, schedulerMs: 3_600_000, expiracaoMs: 3_600_000, leaseMs: 3_600_000 } });
    bots.push(await srv.json<Bot>("POST", "agentes", { dono: "pessoa", interativo: true }));
  }, 60_000);

  afterAll(async () => {
    laco?.parar();
    if (anuncio) clearInterval(anuncio);
    if (srv) {
      await srv.fechar();
      await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: bots.map((b) => b.agente.id), conversas: bots.map((b) => b.conversa.id) });
      await srv.desligar();
    }
  }, 60_000);

  it("roteiro Wikipedia → g1: tempo por ferramenta, motor × canal", async () => {
    const bot = bots[0]!;
    const { chave, dados: maq } = await srv.json<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: "PC de medição" });
    const cliente = criarPonteHttp({ url: srv.url, chave, versao: "1.0.0-rc.16" });
    const a = { machineId: maq.id, nome: "PC de medição", versaoContrato: 1, plataforma: "win32", inventario: { estado: "pronto", versao: "fake-sem-custo", em: 0 } } as Parameters<typeof cliente.ponte.conectar>[0];
    await cliente.ponte.conectar(a);
    anuncio = setInterval(() => { void cliente.ponte.anunciarInventario(a).catch(() => undefined); }, 2_000);
    const ops: { op: string; ms: number }[] = [];
    const processos: { cmd: string; ms: number }[] = [];
    const motor = motorCronometrado(dados, ops, processos);
    laco = iniciarNavegadorDaMaquina({ canal: cliente.navegador, motor: async () => motor });

    const turno: PlanoTurno = await srv.app.dentro(srv.pessoa, async (d) => {
      await d.tx(async (trx) => { await trx`update agentes set confirmado = true, modo_aprovacao = 'total' where id = ${bot.agente.id}`; });
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", agenteId: bot.agente.id, conversaId: bot.conversa.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pesquisa na wikipedia", entradaConfianca: "confiavel", modelo: "auto", harness: "auto" });
      return (await emitirPlanoTurno(d, { turnoId: t!.id, machineId: randomUUID(), executor: "catcher" })).data;
    });
    await srv.esperar(async () => (await (await srv.chamar("GET", `agentes/${bot.agente.id}/navegador/lugar`)).json() as unknown) !== null, { nome: "painel" });

    const passos: { passo: string; ms: number; msMotor: number; operacoes: string[]; processos: number; tokens?: number; erro?: unknown }[] = [];
    async function ferramenta(passo: string, nome: string, argumentos: Record<string, unknown>): Promise<Record<string, unknown>> {
      const o0 = ops.length; const p0 = processos.length;
      const t = agora();
      const r = await fetch(`${srv.url}/api/interno/ferramentas/${nome}`, { method: "POST", headers: { authorization: `Bearer ${turno.tokenDeTurno}`, "content-type": "application/json" }, body: JSON.stringify({ argumentos }) });
      expect(r.status).toBe(200);
      const res = await r.json() as ResultadoChamada;
      const ms = agora() - t;
      const corpo = "conteudo" in res && typeof res.conteudo === "string" ? JSON.parse(res.conteudo) as Record<string, unknown> : {};
      const feitas = ops.slice(o0);
      passos.push({ passo, ms: Math.round(ms), msMotor: Math.round(feitas.reduce((s, x) => s + x.ms, 0)), operacoes: feitas.map((x) => x.op), processos: processos.length - p0, ...("conteudo" in res && typeof res.conteudo === "string" ? { tokens: Math.round(res.conteudo.length / 3.5) } : {}), ...(corpo.erro ? { erro: corpo.erro } : {}) });
      return corpo;
    }
    const ref = (arvore: string, re: RegExp) => arvore.split("\n").find((l) => re.test(l))?.match(/ref=(e\d+)/)?.[1] ?? null;

    await ferramenta("abrir wikipedia (Chrome a frio)", "navegador_abrir", { url: "https://pt.wikipedia.org/wiki/Wikip%C3%A9dia:P%C3%A1gina_principal" });
    let l = await ferramenta("ler wikipedia", "navegador_ler", {});
    const busca = ref(String(l.arvore), /(searchbox|combobox) "(Pesquisar|Busca)/i) ?? ref(String(l.arvore), /searchbox|combobox/);
    expect(busca).toBeTruthy();
    await ferramenta("preencher busca", "navegador_preencher", { alvo: `@${busca}`, texto: "Machado de Assis" });
    await ferramenta("tecla Enter", "navegador_tecla", { tecla: "Enter" });
    l = await ferramenta("ler resultado", "navegador_ler", {});
    const link = ref(String(l.arvore), /link "(Dom Casmurro|Memórias Póstumas de Brás Cubas)"/) ?? ref(String(l.arvore), /link "[^"]{8,}"/);
    expect(link).toBeTruthy();
    await ferramenta("clicar resultado", "navegador_clicar", { alvo: `@${link}` });
    await ferramenta("texto do artigo", "navegador_usar", { ferramenta: "navegador_texto", argumentos: {} });
    await ferramenta("abrir g1", "navegador_abrir", { url: "https://g1.globo.com/" });
    await ferramenta("ler g1", "navegador_ler", {});
    await ferramenta("ver g1 (print)", "navegador_ver", {});

    const total = passos.reduce((s, p) => s + p.ms, 0);
    const motorTotal = passos.reduce((s, p) => s + p.msMotor, 0);
    for (const p of passos) process.stdout.write(`${p.passo.padEnd(32)} ${String(p.ms).padStart(6)} ms  motor ${String(p.msMotor).padStart(6)}  canal+portão ${String(p.ms - p.msMotor).padStart(5)}  ${p.operacoes.length} ops/${p.processos} proc  ${p.tokens ?? ""} tok  [${p.operacoes.join(",")}]${p.erro ? ` ERRO ${String(p.erro)}` : ""}\n`);
    process.stdout.write(`TOTAL ${total} ms; motor ${motorTotal} ms; canal+portão ${total - motorTotal} ms; ${passos.reduce((s, p) => s + p.operacoes.length, 0)} operações; ${processos.length} processos\n`);
    if (process.env.NOD_MEDIR_SAIDA) await writeFile(process.env.NOD_MEDIR_SAIDA, JSON.stringify({ quando: new Date().toISOString(), passos, total, motorTotal, processos: processos.map((p) => ({ ...p, ms: Math.round(p.ms) })) }, null, 2));
    await motor.fechar({ agenteId: bot.agente.id }).catch(() => undefined);
    expect(passos.every((p) => !p.erro)).toBe(true);
  }, 300_000);
});
