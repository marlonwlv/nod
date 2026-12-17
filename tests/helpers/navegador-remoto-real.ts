/**
 * XUM-69 (épico P1 do benchmark XUM-51): o navegador remoto do bot de ponta a ponta, sem nada falso no caminho do
 * comando. Servidor completo com NOD_NAVEGADOR_NA_MAQUINA=1 → ponte HTTP de verdade (chave de máquina, long-poll
 * `navegador/puxar`) → o laço do navegador da máquina (o mesmo do app do Mac e do motor do Windows) → o motor
 * agent-browser 0.43 de verdade → o Chromium fixado da CI (NOD_CHROME). O bot chama as ferramentas pelo HTTP interno
 * com o token do turno, como o CLI.
 *
 * Os sites de teste moram num servidor HTTP em 127.0.0.1, servidos por NOME (`loja.nod-e2e.test`,
 * `pagamento.nod-e2e.test`): duas origens de verdade para o Chrome (iframe de outra origem, cookie, file chooser). O
 * Chrome do bot sai pela contenção de rede real (XUM-56); só o resolvedor dela é trocado, para os nomes `.nod-e2e.test`
 * darem 127.0.0.1, e só esse IP passa. O resto da internet continua barrado.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import type { ResultadoChamada } from "../../src/use-cases/chamar-ferramenta.ts";
import { emitirPlanoTurno } from "../../src/use-cases/emitir-plano-turno.ts";
import { iniciarNavegadorDaMaquina, type NavegadorDaMaquina } from "../../src/adapters/executor/navegador.ts";
import { criarPonteHttp } from "../../src/adapters/executor/ponte-http.ts";
import { criarContencaoRede, type ContencaoRede } from "../../src/adapters/navegador/contencao-rede.ts";
import { criarMotorAgentBrowser, type MotorNavegador } from "../../src/adapters/navegador/motor-agent-browser.ts";
import { servidorCompleto, type ServidorCompleto } from "./servidor-completo.ts";
import { limparPessoaE2E } from "../concurrency/limpeza-e2e.ts";

/** O domínio dos sites de teste: `.test` é reservado (RFC 2606), nunca resolve na internet. */
export const DOMINIO_E2E = "nod-e2e.test";

/**
 * O Chromium do teste. Na CI (o job `navegador` exporta NOD_CHROME e NOD_QA_EXIGE_CHROME=1) a falta dele REPROVA: este
 * arquivo é a prova obrigatória das falhas críticas e não pode virar verde pulando. Fora da CI, sem Chrome, pula.
 */
export function chromeDoTeste(): string | null {
  const chrome = process.env.NOD_CHROME?.trim() || null;
  if (!chrome && (process.env.NOD_QA_EXIGE_CHROME === "1")) throw new Error("NOD_CHROME ausente: o e2e remoto das falhas críticas é obrigatório neste job");
  return chrome;
}

export type Rota = (req: IncomingMessage, res: ServerResponse, url: URL) => void | Promise<void>;

/** Os sites de teste: uma rota por `host + caminho` (o host sem a porta). */
export type Sites = {
  readonly porta: number;
  url(host: string, caminho?: string): string;
  rota(host: string, caminho: string, r: Rota): void;
  /** Pedidos recebidos (host + caminho + método), para provar o que o Chrome fez de verdade. */
  readonly pedidos: { host: string; caminho: string; metodo: string; corpo: string }[];
  fechar(): Promise<void>;
};

export async function subirSites(): Promise<Sites> {
  const rotas = new Map<string, Rota>();
  const pedidos: Sites["pedidos"] = [];
  const servidor: Server = createServer((req, res) => {
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    const url = new URL(req.url ?? "/", `http://${host}`);
    const partes: Buffer[] = [];
    req.on("data", (p: Buffer) => partes.push(p));
    req.on("end", () => {
      pedidos.push({ host, caminho: url.pathname, metodo: req.method ?? "GET", corpo: Buffer.concat(partes).toString("latin1") });
      const r = rotas.get(`${host}${url.pathname}`);
      if (!r) { res.writeHead(404, { "content-type": "text/plain" }); res.end("sem rota"); return; }
      Promise.resolve(r(req, res, url)).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const a = servidor.address();
  const porta = typeof a === "object" && a ? a.port : 0;
  return {
    porta,
    pedidos,
    url: (host, caminho = "/") => `http://${host}:${porta}${caminho}`,
    rota: (host, caminho, r) => { rotas.set(`${host}${caminho}`, r); },
    fechar: () => new Promise<void>((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }),
  };
}

/** Uma página HTML simples (utf-8). */
export function html(corpo: string, cabecalhos: Record<string, string> = {}): Rota {
  return (_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...cabecalhos });
    res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">${corpo}`);
  };
}

type Bot = { agente: Agente; conversa: Conversa };

export type NavegadorRemotoReal = {
  srv: ServidorCompleto;
  sites: Sites;
  motor: MotorNavegador;
  rede: ContencaoRede;
  bot: Bot;
  /** A pasta de dados do motor (perfis e arquivos de cada bot). */
  dados: string;
  /** Um turno novo do bot (token do HTTP interno); com `trabalhoId`, um turno dessa tarefa (XUM-89). */
  turno(o?: { trabalhoId?: string }): Promise<PlanoTurno>;
  /** XUM-89: uma tarefa do bot (outro contexto do navegador), pelo título. */
  tarefa(titulo: string): Promise<string>;
  ferramenta(p: PlanoTurno, nome: string, argumentos?: Record<string, unknown>): Promise<ResultadoChamada>;
  /** O corpo JSON do resultado (o que o modelo lê). */
  corpo(r: ResultadoChamada): Record<string, unknown>;
  /** A operação da pessoa no painel (ligar, retomar, assumir…). */
  operar(operacao: string, extra?: Record<string, unknown>): Promise<Response>;
  sessao: { agenteId: string };
  fechar(): Promise<void>;
};

/** Sobe tudo: sites, contenção, motor real, servidor completo, a máquina com a ponte HTTP e um bot confirmado. */
export async function subirNavegadorRemotoReal(chrome: string): Promise<NavegadorRemotoReal> {
  const sites = await subirSites();
  const dados = mkdtempSync(join(tmpdir(), "nod-e2e-nav-"));
  const rede = await criarContencaoRede({
    resolver: async (host) => (host.toLowerCase().endsWith(`.${DOMINIO_E2E}`) ? [{ address: "127.0.0.1", family: 4 }] : []),
    permitir: (ip) => ip === "127.0.0.1",
  });
  // ubuntu 24.04 (CI): o AppArmor trava o sandbox do Chrome; o job marca NOD_CAPTURA_SEM_SANDBOX=1 só nesse caso.
  const semSandbox = process.env.NOD_CAPTURA_SEM_SANDBOX === "1" ? ["--no-sandbox"] : [];
  const motor = criarMotorAgentBrowser({
    dados,
    raizBots: join(dados, "bots"),
    segredo: randomBytes(32),
    chrome,
    dirSocket: join(dados, "s"),
    rede: async () => ({ argsChrome: [...rede.argsChrome, ...semSandbox] }),
  });
  const srv = await servidorCompleto({
    env: { NOD_MODO: "compartilhado", NOD_NAVEGADOR_NA_MAQUINA: "1" },
    intervalos: { orquestradorMs: 3_600_000, schedulerMs: 3_600_000, expiracaoMs: 3_600_000, leaseMs: 3_600_000 },
  });
  const bot = await srv.json<Bot>("POST", "agentes", { dono: "pessoa", interativo: true });
  await srv.app.dentro(srv.pessoa, async (d) => {
    await d.tx(async (trx) => { await trx`update agentes set confirmado = true where id = ${bot.agente.id}`; });
  });

  const { chave, dados: maq } = await srv.json<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: "Linux e2e" });
  const cliente = criarPonteHttp({ url: srv.url, chave, versao: "1.0.0-rc.17" });
  const anuncio = { machineId: maq.id, nome: "Linux e2e", versaoContrato: 1, plataforma: "linux", inventario: { estado: "pronto", versao: "e2e", em: 0 } } as Parameters<typeof cliente.ponte.conectar>[0];
  await cliente.ponte.conectar(anuncio);
  const anunciar = setInterval(() => { void cliente.ponte.anunciarInventario(anuncio).catch(() => undefined); }, 2_000);
  const laco: NavegadorDaMaquina = iniciarNavegadorDaMaquina({ canal: cliente.navegador, motor: async () => motor, aleatorio: () => 0 });
  const sessao = { agenteId: bot.agente.id };

  async function turno(o: { trabalhoId?: string } = {}): Promise<PlanoTurno> {
    return srv.app.dentro(srv.pessoa, async (d) => {
      const t = await d.repos.turnos.enfileirar({ executor: "catcher", agenteId: bot.agente.id, conversaId: bot.conversa.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "usa o navegador", entradaConfianca: "confiavel", modelo: "auto", harness: "auto", ...(o.trabalhoId ? { trabalhoId: o.trabalhoId } : {}) });
      return (await emitirPlanoTurno(d, { turnoId: t!.id, machineId: randomUUID(), executor: "catcher" })).data;
    });
  }
  async function tarefa(titulo: string): Promise<string> {
    return srv.app.dentro(srv.pessoa, async (d) => (await d.repos.trabalhos.criar({ agenteId: bot.agente.id, conversaId: bot.conversa.id, titulo, origem: "pessoa" }))!.id);
  }
  async function ferramenta(p: PlanoTurno, nome: string, argumentos: Record<string, unknown> = {}): Promise<ResultadoChamada> {
    const r = await fetch(`${srv.url}/api/interno/ferramentas/${nome}`, { method: "POST", headers: { authorization: `Bearer ${p.tokenDeTurno}`, "content-type": "application/json" }, body: JSON.stringify({ argumentos }) });
    expect(r.status).toBe(200);
    return await r.json() as ResultadoChamada;
  }
  const corpo = (r: ResultadoChamada): Record<string, unknown> => {
    if (!("conteudo" in r)) return {};
    try { return JSON.parse(r.conteudo) as Record<string, unknown>; } catch { return { texto: r.conteudo }; }
  };
  const operar = (operacao: string, extra: Record<string, unknown> = {}) => srv.chamar("POST", `agentes/${bot.agente.id}/navegador`, { operacao, ...extra });

  return {
    srv, sites, motor, rede, bot, dados, turno, tarefa, ferramenta, corpo, operar, sessao,
    async fechar() {
      laco.parar();
      clearInterval(anunciar);
      await motor.fechar(sessao).catch(() => undefined);
      await rede.fechar().catch(() => undefined);
      await sites.fechar().catch(() => undefined);
      await srv.fechar();
      await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes: [bot.agente.id], conversas: [bot.conversa.id] });
      await srv.desligar();
      rmSync(dados, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    },
  };
}
