import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DonoDto, EstadoDoDono } from "../../src/contracts/dono.ts";
import type { TrabalhoDto } from "../../src/contracts/trabalho.ts";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { estadoInicial, type Estado, type Tela } from "../../web/estado/reducer.ts";
import { renderTelaTarefas } from "../../web/telas/tela-tarefas.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";

/**
 * XUM-25 (print do Marlon, 2026-12-02): na lista de Tarefas (Por estado), a linha com "menos de 1 min" na última coluna
 * empurrava o bot, o selo "do Quadro" e o fim do título para a esquerda, e a linha saía da grade das de cima e de baixo.
 * Mede no Chromium, com o CSS real e a marcação da tela (a mesma do React, ver tarefas.test.tsx), linhas com "agora",
 * "7 min", "22 d", a hora de uma feita, sem origem e com nome de bot e título longos: o x de cada coluna é o mesmo.
 */
const chrome = (() => { try { return acharChrome(); } catch { return null; } })();
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("o CI precisa do Chromium para medir as colunas da tela Tarefas");
const descrever = chrome ? describe : describe.skip;

const MIN = 60_000;
const AGORA = new Date(2026, 11, 2, 13, 38).getTime();
const AGENTES = [
  { id: "ada", nome: "Ada", conversaId: "c-ada", cor: "c-red", forma: "shape-circle", ownerId: "p", titulo: "PM", descricao: "", confirmado: true },
  { id: "xum", nome: "Xumbrega", conversaId: "c-xum", cor: "c-teal", forma: "shape-square", ownerId: "p", titulo: "Eng", descricao: "", confirmado: true },
  { id: "longo", nome: "Orquestrador de Sites do Time", conversaId: "c-longo", cor: "c-black", forma: "shape-circle", ownerId: "p", titulo: "", descricao: "", confirmado: true },
];
const trabalho = (id: string, agenteId: string, extra: Partial<TrabalhoDto>): TrabalhoDto => ({
  id, agenteId, conversaId: `c-${agenteId}`, titulo: id, origem: "pessoa", pedidoPorAgenteId: null, rotinaId: null, trabalhoMaeId: null, depoisDeTrabalhoId: null, estado: "rodando",
  pasta: null, memoriaMb: null, custoUsd: null, criadoEm: AGORA - 8 * MIN, iniciadoEm: AGORA - 7 * MIN, terminadoEm: null, pedidoPorNome: null, rotinaNome: null, ultimoPasso: null, turnoVivoId: null, esperandoComputadorDe: null, ...extra,
});
/** As linhas do print: "agora" com o selo do Quadro, "7 min", "22 d", uma sem origem, uma de colega e uma feita. */
const TRABALHOS = [
  trabalho("t-7min", "ada", { titulo: "Revisar a copy do onboarding", origem: "quadro" }),
  trabalho("t-agora", "ada", { titulo: "Slack: revisão de UI contra o Paper e card do Slack em Atividade do bot", origem: "quadro", criadoEm: AGORA - 40_000, iniciadoEm: AGORA - 30_000 }),
  trabalho("t-sem-origem", "xum", { titulo: "Lançar XUM-19 a 24", criadoEm: AGORA - 3 * 60 * MIN, iniciadoEm: AGORA - 3 * 60 * MIN }),
  trabalho("t-22d", "longo", { titulo: "Um título bem comprido para ver as reticências no fim da coluna do meio sem empurrar nada", origem: "colega", pedidoPorNome: "Orquestrador de Sites", criadoEm: AGORA - 22 * 24 * 60 * MIN, iniciadoEm: AGORA - 22 * 24 * 60 * MIN }),
  trabalho("t-feita", "xum", { estado: "terminado", titulo: "Feita hoje", terminadoEm: AGORA - 25 * MIN }),
];
const estadoDono = (agenteId: string, extra: Partial<EstadoDoDono>): EstadoDoDono => ({ agenteId, principal: "trabalhando", frentes: 1, conversaTrabalhando: false, esperandoVoce: 0, esperando: 0, fila: 0, motivoEspera: null, desde: null, ...extra });
const DONOS: DonoDto[] = [
  { estado: estadoDono("ada", { frentes: 2, desde: AGORA - 30_000 }), esperas: [], fila: [] },
  { estado: estadoDono("xum", { desde: AGORA - 7 * MIN }), esperas: [], fila: [] },
  { estado: estadoDono("longo", { desde: AGORA - 3 * 60 * MIN }), esperas: [], fila: [] },
];
const estadoCom = (tela: Tela, botAberto: string | null = null): Estado => ({
  ...estadoInicial, agora: AGORA, sessao: { tenantId: "t", pessoaId: "p" }, frota: { agentes: AGENTES } as never, botAbertoEmTrabalhos: botAberto,
  trabalhos: { trabalhos: TRABALHOS, pressao: null, memoriaTotalMb: null, donos: DONOS }, tela,
  suaVez: { itens: [], incidentes: [], foraDoAr: [], vazio: true, ultimaDecisaoEm: null },
} as Estado);

type Linha = { id: string; tempo: string; cols: Record<string, { l: number; r: number } | null>; cortado: Record<string, boolean> };
const MEDIR = (seletorLinha: string, colunas: Record<string, string>) => `(() => {
  const cols = ${JSON.stringify(colunas)};
  return [...document.querySelectorAll(${JSON.stringify(seletorLinha)})].map((linha) => {
    const out = { id: linha.getAttribute("data-id") ?? linha.getAttribute("data-agente") ?? "", tempo: linha.querySelector(".tf-tempo")?.textContent ?? "", cols: {}, cortado: {} };
    for (const [nome, sel] of Object.entries(cols)) {
      const el = linha.querySelector(sel);
      if (!el || getComputedStyle(el).display === "none") { out.cols[nome] = null; continue; }
      const b = el.getBoundingClientRect();
      out.cols[nome] = { l: b.left, r: b.right };
      out.cortado[nome] = el.scrollWidth > el.clientWidth + 0.5;
    }
    return out;
  });
})()`;

/** A fonte do sistema muda a largura dos textos; mede com a Geist do repositório para a medida ser a mesma na CI. */
const GEIST = readFileSync("web/public/fontes/geist-latin-wght-normal.woff2").toString("base64");
const FONTE_FIXA = `@font-face{font-family:GeistTeste;src:url(data:font/woff2;base64,${GEIST}) format("woff2");font-weight:100 900}:root{--font-sans:GeistTeste}body{font-family:GeistTeste}`;

descrever("tela Tarefas: as colunas não andam com o texto do tempo (Chrome real)", () => {
  let cdp: Cdp;
  let processoChrome: ChildProcess;
  let perfil: string;
  let css: string;

  beforeAll(async () => {
    perfil = mkdtempSync(join(tmpdir(), "nod-tarefas-colunas-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp, chrome: processoChrome } = await abrirChrome(9910 + (process.pid % 40), perfil));
    await cdp.enviar("Page.enable");
    const estilos = [...readFileSync("web/index.html", "utf8").matchAll(/href="\/([^"]+\.css)"/g)].map((m) => `web/${m[1]}`).filter(existsSync);
    css = estilos.map((p) => readFileSync(p, "utf8")).join("\n");
    expect(css).toContain(".tf-tarefa");
  }, 30_000);

  afterAll(async () => {
    const saiu = processoChrome?.exitCode === null && processoChrome.signalCode === null
      ? new Promise<void>((ok) => processoChrome.once("exit", () => ok()))
      : Promise.resolve();
    cdp?.fechar();
    await saiu;
    if (perfil) rmSync(perfil, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
  });

  const montar = async (estado: Estado, largura: number, tema: "claro" | "escuro" = "claro"): Promise<void> => {
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: largura, height: 900, deviceScaleFactor: 1, mobile: largura < 760 });
    const html = `<!doctype html><html lang="pt-BR" data-tema="${tema}"><meta name="viewport" content="width=device-width"><style>${css}${FONTE_FIXA}</style><body style="margin:0">${renderTelaTarefas(estado, estado.tela as never)}</body></html>`;
    await avaliar(cdp, `document.open();document.write(${JSON.stringify(html)});document.close()`);
    await avaliar(cdp, "document.fonts.ready.then(() => document.fonts.check('12px GeistTeste'))");
  };
  const porEstado = estadoCom({ tipo: "trabalhos", filtro: "todos", mostrar: "todas" });
  const COLUNAS_POR_ESTADO = { meio: ".tf-meio", quem: ".tf-quem", origem: ".tf-origem", tempo: ".tf-tempo" };
  const mesmoX = (linhas: Linha[], col: string, lado: "l" | "r") => {
    const xs = linhas.map((l) => l.cols[col]?.[lado]).filter((x): x is number => x !== undefined);
    expect(xs.length, `coluna ${col} sem medida`).toBe(linhas.length);
    for (const [i, x] of xs.entries()) expect(Math.abs(x - xs[0]!), `${col}.${lado} da linha "${linhas[i]!.tempo}" (${linhas[i]!.id}) em ${x}, a 1ª em ${xs[0]}`).toBeLessThanOrEqual(0.5);
  };

  for (const largura of [1440, 900]) {
    it(`Por estado: bot, origem, tempo e o fim do título no mesmo x em todas as linhas (${largura} px)`, async () => {
      await montar(porEstado, largura);
      const linhas = await avaliar<Linha[]>(cdp, MEDIR(".tela-tarefas .tf-tarefa", COLUNAS_POR_ESTADO));
      expect(linhas).toHaveLength(5);
      for (const col of ["quem", "origem", "tempo"]) { mesmoX(linhas, col, "l"); mesmoX(linhas, col, "r"); }
      mesmoX(linhas, "meio", "r");
      expect(linhas.map((l) => l.tempo).sort()).toEqual(["13:13", "22 d", "3h", "7 min", "agora"]);
      // O tempo inteiro, sem reticências: a coluna de 60 px cabe todos os formatos curtos.
      for (const l of linhas) expect(l.cortado["tempo"], `"${l.tempo}" cortou`).toBe(false);
      // O nome longo do bot e o título longo cortam com reticências, sem mexer nas colunas.
      expect(linhas.find((l) => l.id === "t-22d")?.cols["quem"]).toBeTruthy();
    });
  }

  it("Por estado no celular: o bot e o tempo no mesmo x (a origem some)", async () => {
    await montar(porEstado, 390);
    const linhas = await avaliar<Linha[]>(cdp, MEDIR(".tela-tarefas .tf-tarefa", COLUNAS_POR_ESTADO));
    expect(linhas.every((l) => l.cols["origem"] === null)).toBe(true);
    for (const col of ["quem", "tempo"]) { mesmoX(linhas, col, "l"); mesmoX(linhas, col, "r"); }
    mesmoX(linhas, "meio", "r");
  });

  it("o tema escuro não muda a geometria", async () => {
    await montar(porEstado, 1440, "claro");
    const claro = await avaliar<Linha[]>(cdp, MEDIR(".tela-tarefas .tf-tarefa", COLUNAS_POR_ESTADO));
    await montar(porEstado, 1440, "escuro");
    const escuro = await avaliar<Linha[]>(cdp, MEDIR(".tela-tarefas .tf-tarefa", COLUNAS_POR_ESTADO));
    expect(escuro.map((l) => l.cols)).toEqual(claro.map((l) => l.cols));
  });

  for (const largura of [1440, 390]) {
    it(`Por bot: o título de cada bot começa no mesmo x e as tarefas do bot aberto alinham o tempo (${largura} px)`, async () => {
      await montar(estadoCom({ tipo: "trabalhos", porBot: true }, "ada"), largura);
      const bots = await avaliar<Linha[]>(cdp, MEDIR(".tela-tarefas .tf-linha-bot", { nome: ".tf-nome", titulo: ".tf-titulo", tempo: ".tf-tempo" }));
      expect(bots.length).toBeGreaterThanOrEqual(3);
      mesmoX(bots, "nome", "l");
      mesmoX(bots, "titulo", "l");
      const tarefas = await avaliar<Linha[]>(cdp, MEDIR(".tela-tarefas .tf-tarefa-bot[data-id]", { titulo: ".tf-t-titulo", tempo: ".tf-tempo" }));
      expect(tarefas).toHaveLength(2);
      for (const col of ["titulo", "tempo"]) { mesmoX(tarefas, col, "l"); mesmoX(tarefas, col, "r"); }
      expect(bots.find((b) => b.id === "ada")?.tempo).toBe("agora");
      expect(tarefas.map((t) => t.tempo).sort()).toEqual(["7 min", "agora"]);
    });
  }
});
