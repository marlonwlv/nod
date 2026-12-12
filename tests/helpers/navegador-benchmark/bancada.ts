/**
 * XUM-75: a bancada do benchmark contínuo do navegador remoto. O caminho inteiro de produção do navegador remoto, sem
 * nada falso no caminho do comando: servidor completo com NOD_NAVEGADOR_NA_MAQUINA=1 → ponte HTTP de verdade (chave
 * de máquina, long-poll `navegador/puxar`) → o laço do navegador da máquina (o mesmo do app do Mac e do motor do
 * Windows/Linux) → o motor agent-browser de verdade → o Chromium fixado da CI (NOD_CHROME). O bot chama as ferramentas
 * pelo HTTP interno com o token do turno, como o CLI.
 *
 * O que a bancada acrescenta para medir: o motor da máquina passa por um cronômetro (o tempo de cada operação no motor;
 * o resto da chamada é portão + ponte servidor→máquina), o long-poll da máquina pode ser cortado (a queda de rede) e o
 * Chrome do bot pode ser morto (a queda do Chrome). A contenção de rede é a real (XUM-56); só o resolvedor dela é
 * trocado, para os nomes `.nod-bench.test` darem 127.0.0.1, e só esse IP passa.
 *
 * Mesmo desenho do e2e das falhas críticas (XUM-69): quando os dois estiverem na main, a montagem comum vira um helper só.
 */
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Agente } from "../../../src/contracts/agente.ts";
import type { Conversa } from "../../../src/contracts/conversa.ts";
import type { PlanoTurno } from "../../../src/contracts/plano-turno.ts";
import type { ResultadoChamada } from "../../../src/use-cases/chamar-ferramenta.ts";
import { emitirPlanoTurno } from "../../../src/use-cases/emitir-plano-turno.ts";
import { iniciarNavegadorDaMaquina, type NavegadorDaMaquina } from "../../../src/adapters/executor/navegador.ts";
import { criarPonteHttp } from "../../../src/adapters/executor/ponte-http.ts";
import { criarContencaoRede, type ContencaoRede } from "../../../src/adapters/navegador/contencao-rede.ts";
import { criarMotorAgentBrowser, pastaDoBot, type MotorNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { servidorCompleto, type ServidorCompleto } from "../servidor-completo.ts";
import { limparPessoaE2E } from "../../concurrency/limpeza-e2e.ts";
import { DOMINIO_BENCH, subirSitesBench, type SitesBench } from "./sites.ts";

const exec = promisify(execFile);

export type BotBench = { agente: Agente; conversa: Conversa };

/** O cronômetro do motor: soma o tempo das operações de um bot desde o último `zerar`. */
export type Cronometro = { zerar(agenteId: string): void; total(agenteId: string): number };

/** O corte do long-poll da máquina (a queda de rede entre o servidor e a máquina). */
export type CorteDaPonte = { cortar(): void; religar(): void; readonly cortado: boolean };

export type Bancada = {
  srv: ServidorCompleto;
  sites: SitesBench;
  motor: MotorNavegador;
  cronometro: Cronometro;
  corte: CorteDaPonte;
  dados: string;
  /** Um bot novo, já confirmado e no modo total (perfil limpo: a pasta do Chrome é por bot). */
  novoBot(): Promise<BotBench>;
  turno(b: BotBench): Promise<PlanoTurno>;
  ferramenta(p: PlanoTurno, nome: string, argumentos?: Record<string, unknown>): Promise<ResultadoChamada>;
  /** Mata o Chrome do bot (SIGKILL no processo principal), como um crash ou o OOM killer. Devolve quantos morreram. */
  matarChrome(agenteId: string): Promise<number>;
  /** Fecha o Chrome do bot (as linhas do bot no banco saem todas no `fechar` da bancada). */
  descartarBot(b: BotBench): Promise<void>;
  fechar(): Promise<void>;
};

/** O long-poll da máquina, cortável: o em voo cai como socket fechado e os seguintes levam ECONNREFUSED até religar. */
function corteDoLongPoll(): { fetchImpl: typeof fetch; corte: CorteDaPonte } {
  let cortado = false;
  const emVoo = new Set<AbortController>();
  const fetchImpl: typeof fetch = async (url, init) => {
    if (!String(url).endsWith("/navegador/puxar")) return fetch(url, init);
    if (cortado) throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    const ctrl = new AbortController();
    emVoo.add(ctrl);
    init?.signal?.addEventListener("abort", () => ctrl.abort(init.signal?.reason));
    try { return await fetch(url, { ...init, signal: ctrl.signal }); } finally { emVoo.delete(ctrl); }
  };
  const caiu = () => Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
  return {
    fetchImpl,
    corte: {
      get cortado() { return cortado; },
      cortar() { cortado = true; for (const c of emVoo) c.abort(caiu()); },
      religar() { cortado = false; },
    },
  };
}

/** O motor com cronômetro: cada operação soma o tempo dela na conta do bot (a sessão é sempre o 1º argumento). */
function cronometrar(m: MotorNavegador): { motor: MotorNavegador; cronometro: Cronometro } {
  const somas = new Map<string, number>();
  const motor = new Proxy(m, {
    get(alvo, op, rec) {
      const v = Reflect.get(alvo, op, rec) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        const id = (args[0] as { agenteId?: unknown } | undefined)?.agenteId;
        const t0 = performance.now();
        try { return await (v as (...a: unknown[]) => Promise<unknown>).apply(alvo, args); } finally {
          if (typeof id === "string") somas.set(id, (somas.get(id) ?? 0) + (performance.now() - t0));
        }
      };
    },
  });
  return { motor, cronometro: { zerar: (id) => { somas.set(id, 0); }, total: (id) => somas.get(id) ?? 0 } };
}

/** Os PIDs do Chrome principal de um bot (o processo com o perfil dele e sem `--type=`, que é o dos filhos). */
async function pidsDoChrome(dados: string, agenteId: string): Promise<number[]> {
  const { stdout } = await exec("ps", ["-eo", "pid=,args="], { maxBuffer: 16 * 1024 * 1024 }).catch(() => ({ stdout: "" }));
  const marca = pastaDoBot(agenteId);
  return stdout.split("\n").flatMap((l) => {
    const m = /^\s*(\d+)\s+(.*)$/.exec(l);
    if (!m) return [];
    const args = m[2]!;
    return args.includes("--user-data-dir=") && args.includes(dados) && args.includes(marca) && !args.includes("--type=") ? [Number(m[1])] : [];
  });
}

/**
 * Desfaz na ordem inversa tudo o que a bancada subiu, sem parar no primeiro erro: um passo que falha (o servidor que não
 * fecha) não deixa o Chrome, o proxy, os sites, as linhas da pessoa no banco nem a pasta temporária para trás.
 */
async function desfazer(passos: (() => unknown)[]): Promise<void> {
  const erros: unknown[] = [];
  for (const p of passos.splice(0).reverse()) {
    try { await p(); } catch (e) { erros.push(e); }
  }
  if (erros.length) throw new AggregateError(erros, "a bancada não fechou inteira");
}

export async function subirBancada(chrome: string): Promise<Bancada> {
  // Cada recurso entra aqui logo depois de subir: se a subida cai no meio (o servidor, a chave, o anúncio), o que já
  // subiu é desfeito antes do erro voltar, porque o afterAll não recebe a bancada pela metade.
  const passos: (() => unknown)[] = [];
  try {
    return await montarBancada(chrome, passos);
  } catch (e) {
    await desfazer(passos).catch(() => undefined);
    throw e;
  }
}

async function montarBancada(chrome: string, passos: (() => unknown)[]): Promise<Bancada> {
  const sites = await subirSitesBench();
  passos.push(() => sites.fechar());
  const dados = mkdtempSync(join(tmpdir(), "nod-bench-nav-"));
  passos.push(() => rmSync(dados, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const rede: ContencaoRede = await criarContencaoRede({
    resolver: async (host) => (host.toLowerCase().endsWith(`.${DOMINIO_BENCH}`) ? [{ address: "127.0.0.1", family: 4 }] : []),
    permitir: (ip) => ip === "127.0.0.1",
  });
  passos.push(() => rede.fechar());
  // ubuntu 24.04 (CI): o AppArmor trava o sandbox do Chrome; o job marca NOD_CAPTURA_SEM_SANDBOX=1 só nesse caso.
  const semSandbox = process.env.NOD_CAPTURA_SEM_SANDBOX === "1" ? ["--no-sandbox"] : [];
  const real = criarMotorAgentBrowser({
    dados,
    raizBots: join(dados, "bots"),
    segredo: randomBytes(32),
    chrome,
    dirSocket: join(dados, "s"),
    rede: async () => ({ argsChrome: [...rede.argsChrome, ...semSandbox] }),
  });
  const { motor, cronometro } = cronometrar(real);
  const bots: BotBench[] = [];
  // O Chrome de cada bot fecha antes da contenção de rede (passo de cima, desfeito depois deste).
  passos.push(async () => { for (const b of bots) await motor.fechar({ agenteId: b.agente.id }).catch(() => undefined); });
  const srv = await servidorCompleto({
    env: { NOD_MODO: "compartilhado", NOD_NAVEGADOR_NA_MAQUINA: "1" },
    intervalos: { orquestradorMs: 3_600_000, schedulerMs: 3_600_000, expiracaoMs: 3_600_000, leaseMs: 3_600_000 },
  });
  // Ordem do servidor completo: fechar → limpeza do chamador (as linhas da pessoa) → desligar os pools.
  passos.push(() => srv.desligar());
  passos.push(() => limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: bots.map((b) => b.agente.id), conversas: bots.map((b) => b.conversa.id) }));
  passos.push(() => srv.fechar());

  const { chave, dados: maq } = await srv.json<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: "Linux benchmark" });
  const { fetchImpl, corte } = corteDoLongPoll();
  const cliente = criarPonteHttp({ url: srv.url, chave, versao: "1.0.0-rc.17", fetchImpl });
  const anuncio = { machineId: maq.id, nome: "Linux benchmark", versaoContrato: 1, plataforma: "linux", inventario: { estado: "pronto", versao: "bench", em: 0 } } as Parameters<typeof cliente.ponte.conectar>[0];
  await cliente.ponte.conectar(anuncio);
  const anunciar = setInterval(() => { void cliente.ponte.anunciarInventario(anuncio).catch(() => undefined); }, 2_000);
  passos.push(() => clearInterval(anunciar));
  const laco: NavegadorDaMaquina = iniciarNavegadorDaMaquina({ canal: cliente.navegador, motor: async () => motor, aleatorio: () => 0 });
  passos.push(() => laco.parar());

  async function novoBot(): Promise<BotBench> {
    const b = await srv.json<BotBench>("POST", "agentes", { dono: "pessoa", interativo: true });
    await srv.app.dentro(srv.pessoa, async (d) => {
      await d.tx(async (trx) => { await trx`update agentes set confirmado = true, modo_aprovacao = 'total' where id = ${b.agente.id}`; });
    });
    bots.push(b);
    return b;
  }

  async function turno(b: BotBench): Promise<PlanoTurno> {
    return srv.app.dentro(srv.pessoa, async (d) => {
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", agenteId: b.agente.id, conversaId: b.conversa.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "usa o navegador", entradaConfianca: "confiavel", modelo: "auto", harness: "auto" });
      return (await emitirPlanoTurno(d, { turnoId: t!.id, machineId: randomUUID(), executor: "catcher" })).data;
    });
  }

  async function ferramenta(p: PlanoTurno, nome: string, argumentos: Record<string, unknown> = {}): Promise<ResultadoChamada> {
    const r = await fetch(`${srv.url}/api/interno/ferramentas/${nome}`, { method: "POST", headers: { authorization: `Bearer ${p.tokenDeTurno}`, "content-type": "application/json" }, body: JSON.stringify({ argumentos }) });
    if (r.status !== 200) throw new Error(`a rota interna respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return await r.json() as ResultadoChamada;
  }

  async function matarChrome(agenteId: string): Promise<number> {
    const pids = await pidsDoChrome(dados, agenteId);
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* já morreu */ } }
    return pids.length;
  }

  async function descartarBot(b: BotBench): Promise<void> {
    await motor.fechar({ agenteId: b.agente.id }).catch(() => undefined);
  }

  return {
    srv, sites, motor, cronometro, corte, dados, novoBot, turno, ferramenta, matarChrome, descartarBot,
    fechar: () => desfazer(passos),
  };
}
