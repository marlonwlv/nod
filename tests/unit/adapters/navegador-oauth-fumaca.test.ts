import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { criarNavegadores } from "../../../src/adapters/fundo/navegadores.ts";
import { criarMotorAgentBrowser, FalhaNavegador, type MotorNavegador } from "../../../src/adapters/navegador/motor-agent-browser.ts";
import { FERRAMENTAS_NAVEGADOR_DIRETAS } from "../../../src/contracts/ferramentas-navegador.ts";
import { SEM_LIBERACOES } from "../../../src/domain/navegador-aprovacao.ts";
import { MARLON } from "../use-cases/deps-l5.ts";

/**
 * XUM-82 (P0-3): o caminho do incidente de 09/12 (site de assinatura → "Entrar com o Google") num Chromium de verdade, pelo portão
 * inteiro: o clique abre um popup que nasce em about:blank e só depois navega para OUTRA origem que manda
 * `Cross-Origin-Opener-Policy: same-origin` (como accounts.google.com), o popup tem de seguir como alvo por 15 s, a
 * máquina cai no meio (o canal responde "a máquina não está conectada") e volta, e o popup fecha devolvendo o alvo à aba
 * de origem. A queda é simulada no motor (o mesmo erro que o canal da máquina dá); o Chrome e as páginas são reais.
 * Pulado sem NOD_NAVEGADOR_FUMACA=1 (sobe Chrome); NOD_NAVEGADOR_CHROME aponta o binário.
 */
vi.setConfig({ testTimeout: 180_000 });

const LIGADO = process.env.NOD_NAVEGADOR_FUMACA === "1";
const A = "00000000-0000-4000-8000-00000000082a";
const servidores: Server[] = [];
let origem = "";
let google = "";
let dados: string | null = null;
let real: MotorNavegador | null = null;
let cortada = false;
const quedas: string[] = [];

function servir(handler: (url: string) => { html: string; coop?: boolean }): Promise<string> {
  const srv = createServer((req, res) => {
    const r = handler(req.url ?? "/");
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (r.coop) res.setHeader("cross-origin-opener-policy", "same-origin");
    res.end(r.html);
  });
  servidores.push(srv);
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(String((srv.address() as { port: number }).port))));
}

/** O motor real com a máquina que pode cair: cortada, toda operação falha como o canal falha. */
const motor: MotorNavegador = new Proxy({} as MotorNavegador, {
  get(_t, op: string) {
    if (op === "lugar") return { tipo: "mac", nome: "Mac" };
    const alvo = (real as unknown as Record<string, unknown>)[op];
    if (typeof alvo !== "function") return alvo;
    return async (...args: unknown[]) => {
      if (cortada) { quedas.push(op); throw new FalhaNavegador("indisponivel", "a máquina não está conectada"); }
      return (alvo as (...a: unknown[]) => unknown).apply(real, args);
    };
  },
});

const deps = () => ({
  escopo: MARLON,
  agora: () => Date.now(),
  repos: {
    trilha: { registrar: async () => {} },
    turnos: { buscar: async (id: string) => ({ id, estado: "executando", agenteId: A, ownerId: MARLON.pessoaId, conversaId: "conversa-1", pararSolicitadoEm: null, motivoInterrupcao: null }), pedirInterrupcao: async () => {} },
    agentes: { buscar: async (id: string) => (id === A ? { id, ownerId: MARLON.pessoaId, modoAprovacao: "total", soLeitura: false } : null), execucaoBloqueada: async () => false },
    navegadorPreferencias: { liberacoes: async () => SEM_LIBERACOES },
    cofreLogins: { listar: async () => [] },
    navegadorTarefas: { doAgente: async () => [] },
    paradas: { ativa: async () => false },
    decisoes: { buscar: async () => null },
    events: { gravarComOutbox: async () => {} },
  },
});

const portao = () => criarNavegadores({
  dentro: async <T>(_e: unknown, fn: (d: never) => Promise<T>) => fn(deps() as never),
  motor: () => motor, cifrar: (s) => `c:${s}`, decifrar: (s) => s.slice(2), agora: () => Date.now(), msDesafio: 0,
  lugarDe: async () => ({ tipo: "roda", lugar: { tipo: "mac", nome: "Mac" }, desvio: null }),
  // A máquina volta em ~1 s (o tropeço de rede do incidente).
  aguardarAparelho: async () => { await new Promise((r) => setTimeout(r, 1_000)); cortada = false; return true; },
});

const plano = (turnoId: string) => ({
  tenantId: MARLON.tenantId, turnoId, agenteId: A, conversaId: "conversa-1", expiraEm: Number.MAX_SAFE_INTEGER, confiancaEntrada: "confiavel",
  autoria: { conta_de_execucao: MARLON.pessoaId, sob_procuracao_de: null },
  catalogo: { ferramentas: Object.keys(FERRAMENTAS_NAVEGADOR_DIRETAS).map((nome) => ({ nome, origem: "navegador" })) },
}) as never;
const corpo = (r: unknown) => JSON.parse((r as { conteudo: string }).conteudo) as Record<string, unknown>;
/** A referência do elemento com este nome na árvore lida. */
const refDe = (l: Record<string, unknown>, nome: string) => /\[ref=(e\d+)\]/u.exec(String(l.arvore).split("\n").find((x) => x.includes(nome)) ?? "")?.[1];

beforeAll(async () => {
  if (!LIGADO) return;
  // O portão recusa loopback (endereco.ts): as duas origens têm nomes públicos que o Chrome do teste resolve para o
  // 127.0.0.1 (`--host-resolver-rules`), sem a contenção de rede, como no teste da quietude.
  google = `http://accounts.exemplo-oauth.com:${await servir(() => ({ coop: true, html: `<!doctype html><meta charset="utf-8"><title>Google falso</title><h1>Escolha uma conta</h1><button onclick="setTimeout(()=>window.close(),50)">pessoa@exemplo.com</button>` }))}`;
  origem = `http://app.exemplo-assinatura.com:${await servir(() => ({ html: `<!doctype html><meta charset="utf-8"><title>Site de assinatura falso</title><h1>Entrar</h1>
<button onclick="const w=window.open('about:blank','oauth','width=480,height=600'); setTimeout(()=>{w.location='${google}/v3/signin/identifier?state=abc'},2500)">Entrar com o Google</button>` }))}`;
  dados = await mkdtemp(join(tmpdir(), "nod-xum82-oauth-"));
  real = criarMotorAgentBrowser({ dados, segredo: Buffer.alloc(32, 8), chrome: process.env.NOD_NAVEGADOR_CHROME ?? null, ociosoMs: 120_000,
    rede: async () => ({ argsChrome: ["--host-resolver-rules=MAP accounts.exemplo-oauth.com 127.0.0.1, MAP app.exemplo-assinatura.com 127.0.0.1"] }) });
});

afterAll(async () => {
  await real?.fechar({ agenteId: A }).catch(() => undefined);
  if (dados) await rm(dados, { recursive: true, force: true });
  for (const s of servidores) s.close();
});

it.skipIf(!LIGADO)("popup em about:blank → origem com COOP: segue como alvo por 15 s, sobrevive à queda da máquina e devolve o alvo ao fechar", async () => {
  const n = portao();
  const chamar = async (turno: string, nome: string, args: unknown) => corpo(await n.chamar(MARLON, plano(turno), nome, args));
  await chamar("t1", "navegador_abrir", { url: `${origem}/` });
  const l0 = await chamar("t1", "navegador_ler", {});
  const botao = refDe(l0, "Entrar com o Google");
  expect(botao).toBeTruthy();

  // 1. O clique abre o popup em about:blank: ele é o alvo (não volta para a origem) e o bot ouve que está carregando.
  const c = await chamar("t1", "navegador_clicar", { alvo: `@${botao}` });
  expect(c.janela_nova).toMatchObject({ aba: 2, aberta_por: 1, atual: true });

  // 2. Troca de alvo: o popup sai do branco para a origem com COOP; a leitura é a dele, nunca about:blank.
  let l: Record<string, unknown> = {};
  for (let i = 0; i < 10; i++) {
    l = await chamar("t1", "navegador_ler", {});
    if (String(l.url).startsWith(google)) break;
    await chamar("t1", "navegador_esperar", { ms: 1_000 });
  }
  expect(String(l.url)).toContain(`${google}/v3/signin/identifier`);
  expect(String(l.arvore)).toContain("pessoa@exemplo.com");

  // 3. Estabilidade por 15 s: o alvo segue no popup (sem voltar à origem nem cair em branco).
  const fim = Date.now() + 15_000;
  while (Date.now() < fim) {
    await new Promise((r) => setTimeout(r, 3_000));
    const v = await chamar("t1", "navegador_ler", {});
    expect(String(v.url)).toContain(google);
    expect(Number(v.referencias)).toBeGreaterThan(0);
  }

  // 4. A máquina cai no clique e volta: o bot ouve "reconectou", nada é repetido e o popup continua lá.
  const conta = refDe(await chamar("t2", "navegador_ler", {}), "pessoa@exemplo.com");
  cortada = true;
  const caiu = await chamar("t2", "navegador_clicar", { alvo: `@${conta}` });
  expect(quedas.length).toBeGreaterThan(0);
  expect(caiu).toMatchObject({ erro: "reconectou" });
  const depois = await chamar("t2", "navegador_ler", {});
  expect(String(depois.url)).toContain(google);
  expect(String(depois.arvore)).toContain("pessoa@exemplo.com");
  expect(n.vista(MARLON, A)?.estado).toBe("ao_vivo");

  // 5. O popup fecha (a conta escolhida): o alvo volta à aba de origem.
  const conta2 = refDe(depois, "pessoa@exemplo.com");
  await chamar("t2", "navegador_clicar", { alvo: `@${conta2}` });
  let volta: Record<string, unknown> = {};
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 500));
    volta = await chamar("t2", "navegador_ler", {});
    if (String(volta.url).startsWith(origem)) break;
  }
  expect(String(volta.url)).toBe(`${origem}/`);
  expect(String(volta.arvore)).toContain("Entrar com o Google");
});
