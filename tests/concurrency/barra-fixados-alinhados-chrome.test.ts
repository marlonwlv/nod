import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acharChrome } from "../../src/adapters/tela/capturador-cdp.ts";
import { abrirChrome, avaliar, type Cdp } from "../../scripts/carga-tela/cdp.ts";

/**
 * XUM-12 (print do Marlon, 2026-11-28): na barra expandida, a grade de bots fixados ficava deslocada para a direita. As
 * colunas de 95 px eram centradas (sobrava ~11 px de cada lado) e o avatar centrado no bloco caía em x = 40,5, com o
 * ícone de Cards/Tarefas/Não lidos em x = 22 e o avatar das linhas em x = 21. Mede no Chromium, com os estilos reais e a
 * marcação que o main.ts desenha (copiada da barra do app), de 1 a 6 fixados, nas larguras de 240, 340 e 400.
 * Revisão do Marlon no mesmo dia: alinhar como a grade de fixados do Grok, pela caixa. Os blocos são flexíveis (mínimo 80,
 * 4 entre eles), o fundo do 1º começa na borda das linhas de Cards/Tarefas, o do último da fileira termina na direita
 * delas, e o avatar fica centrado no bloco.
 */
const chrome = (() => { try { return acharChrome(); } catch { return null; } })();
if (process.env.NOD_QA_EXIGE_CHROME === "1" && !chrome) throw new Error("o CI precisa do Chromium para medir a barra lateral");
const descrever = chrome ? describe : describe.skip;

const NOMES = ["Nod · Ajudante", "Clarice", "Cecilia", "Disney", "Ada", "Gil"];
const FORMAS = ["shape-square", "shape-square", "shape-circle", "shape-pebble", "shape-capsule", "shape-square"];
const svg = (cls: string) => `<svg class="${cls}" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"></svg>`;
const fixado = (nome: string, i: number, atual: boolean) =>
  `<div class="fixado"><button class="fixado-bt"${atual ? ' aria-current="true"' : ""} data-etiqueta="${nome}" title="${nome}"><nod-mascote class="icon mascote c-pink ${FORMAS[i]} lg" role="img"></nod-mascote><b>${nome}</b></button><button type="button" class="bot-mais bot-mais-fixado" aria-label="Ações de ${nome}">⋯</button></div>`;
const linhaFixa = (cls: string, nome: string) =>
  `<div class="linha-fixa ${cls}"><button type="button" class="linha-fixa-bt" aria-current="false">${svg("linha-fixa-ic")}<span class="linha-fixa-nome">${nome}</span></button></div>`;
const linhaBot = (nome: string) =>
  `<div class="bot-row"><button class="row" aria-current="false"><nod-mascote class="icon mascote c-teal shape-capsule" role="img"></nod-mascote><span class="txt"><span class="nome-linha"><b>${nome}</b></span><span>Product manager do time</span></span></button></div>`;

/** `n` fixados (o 2º selecionado, como a Clarice do print) e, abaixo, Cards, Tarefas, Não lidos e a seção Time Nod. */
const barra = (n: number) => `<div class="app"><aside class="sidebar" id="sidebar" aria-label="Bots e salas"><div class="search-wrap"><div class="sh">
  <button class="icone-topo icone-flutua" aria-label="Buscar">${svg("")}</button><span class="create-actions"><button class="create-trigger icone-flutua" aria-label="Novo bot">${svg("")}</button></span></div></div>
  <div class="list"><section class="fixados" aria-label="Fixados" data-grupo="fixados">${NOMES.slice(0, n).map((nome, i) => fixado(nome, i, i === 1)).join("")}</section>
  ${linhaFixa("linha-tarefas", "Cards")}${linhaFixa("linha-trabalhos", "Tarefas")}${linhaFixa("linha-nao-lidos", "Não lidos")}
  <section class="section" data-secao="Time Nod"><h3 class="secao-cab">Time Nod</h3>${["Ada", "Gil", "Xumbrega"].map(linhaBot).join("")}</section></div></aside><main class="main"></main></div>`;

type Caixa = { l: number; r: number };
type Medida = {
  lista: Caixa; grade: Caixa; tiles: Caixa[]; avatares: Caixa[]; rotulos: { caixa: Caixa; cortado: boolean; texto: string; elipse: string; title: string }[];
  icones: Caixa[]; linhas: Caixa[]; avataresDaLista: Caixa[]; colunas: number; transborda: boolean;
};
const MEDIR = `(() => {
  const c = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right }; };
  const todos = (s) => [...document.querySelectorAll(s)].map(c);
  const lista = document.querySelector("#sidebar .list");
  const tops = new Set([...document.querySelectorAll("#sidebar .fixado-bt")].map((e) => Math.round(e.getBoundingClientRect().top)));
  const tiles = [...document.querySelectorAll("#sidebar .fixado-bt")];
  return {
    lista: { l: lista.getBoundingClientRect().left + lista.clientLeft, r: lista.getBoundingClientRect().left + lista.clientLeft + lista.clientWidth },
    grade: c(document.querySelector("#sidebar .fixados")),
    tiles: tiles.map(c), avatares: todos("#sidebar .fixado-bt .icon"),
    rotulos: [...document.querySelectorAll("#sidebar .fixado-bt b")].map((b) => ({ caixa: c(b), cortado: b.scrollWidth > b.clientWidth + 0.5, texto: b.textContent, elipse: getComputedStyle(b).textOverflow, title: b.closest("button").title })),
    icones: todos("#sidebar .linha-fixa-ic"), linhas: todos("#sidebar .linha-fixa-bt, #sidebar .bot-row"),
    avataresDaLista: todos("#sidebar .bot-row .row .icon"),
    colunas: tiles.filter((e) => Math.round(e.getBoundingClientRect().top) === Math.min(...tops)).length,
    transborda: lista.scrollWidth > lista.clientWidth + 0.5,
  };
})()`;

/** A fonte do sistema muda a largura dos rótulos; mede com a Geist do repositório para a medida ser a mesma na CI. */
const GEIST = readFileSync("web/public/fontes/geist-latin-wght-normal.woff2").toString("base64");
const FONTE_FIXA = `@font-face{font-family:GeistTeste;src:url(data:font/woff2;base64,${GEIST}) format("woff2");font-weight:100 900}:root{--font-sans:GeistTeste}`;

descrever("Fixados da barra lateral alinhados à coluna (Chrome real)", () => {
  let cdp: Cdp;
  let processoChrome: ChildProcess;
  let perfil: string;
  let css: string;

  beforeAll(async () => {
    perfil = mkdtempSync(join(tmpdir(), "nod-fixados-"));
    process.env.CARGA_CHROME = chrome!;
    ({ cdp, chrome: processoChrome } = await abrirChrome(9950 + (process.pid % 40), perfil));
    await cdp.enviar("Page.enable");
    await cdp.enviar("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const estilos = [...readFileSync("web/index.html", "utf8").matchAll(/href="\/([^"]+\.css)"/g)].map((m) => `web/${m[1]}`).filter(existsSync);
    css = estilos.map((p) => readFileSync(p, "utf8")).join("\n");
    expect(css).toContain(".fixados");
  }, 30_000);

  afterAll(async () => {
    const saiu = processoChrome?.exitCode === null && processoChrome.signalCode === null
      ? new Promise<void>((ok) => processoChrome.once("exit", () => ok()))
      : Promise.resolve();
    cdp?.fechar();
    await saiu;
    if (perfil) rmSync(perfil, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
  });

  const medir = async (n: number, largura: number, tema: "claro" | "escuro" = "claro"): Promise<Medida> => {
    const html = `<!doctype html><html lang="pt-BR" data-barra="expandida" data-tema="${tema}" style="--largura-barra: ${largura}px"><meta name="viewport" content="width=device-width"><style>${css}${FONTE_FIXA}</style><body>${barra(n)}</body></html>`;
    await avaliar(cdp, `document.open();document.write(${JSON.stringify(html)});document.close()`);
    await avaliar(cdp, "document.fonts.ready.then(() => document.fonts.check('12px GeistTeste'))");
    return avaliar<Medida>(cdp, MEDIR);
  };

  const COLUNAS: Record<number, number> = { 240: 2, 340: 3, 400: 4 };
  for (const largura of [240, 340, 400]) {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      it(`os blocos fixados ocupam a largura das linhas de Cards/Tarefas, 4 px entre eles (${n} fixado${n > 1 ? "s" : ""}, barra de ${largura})`, async () => {
        const m = await medir(n, largura);
        expect(m.tiles).toHaveLength(n);
        expect(m.icones).toHaveLength(3);
        const icone = m.icones[0]!.l;
        // Os três ícones da coluna (Cards, Tarefas, Não lidos) já estão na mesma x; os avatares da lista também.
        for (const i of m.icones) expect(Math.abs(i.l - icone)).toBeLessThanOrEqual(0.5);
        for (const a of m.avataresDaLista) expect(Math.abs(a.l - icone)).toBeLessThanOrEqual(1);
        // Critério 1 (como o Grok): o fundo do 1º bloco (hover e selecionado) começa na borda esquerda das linhas de
        // Cards/Tarefas, também com 1 ou 2 fixados (auto-fill: eles ficam à esquerda, não centrados).
        expect(Math.abs(m.tiles[0]!.l - m.linhas[0]!.l), `bloco em ${m.tiles[0]!.l}, linhas em ${m.linhas[0]!.l}`).toBeLessThanOrEqual(0.5);
        // A sobra da largura vai para o bloco, não para o espaço entre eles: blocos iguais, de no mínimo 80, a 4 px um do outro.
        const largBloco = m.tiles[0]!.r - m.tiles[0]!.l;
        expect(largBloco).toBeGreaterThanOrEqual(80);
        for (const t of m.tiles) expect(Math.abs(t.r - t.l - largBloco)).toBeLessThanOrEqual(0.5);
        const fileira = Math.min(COLUNAS[largura]!, n);
        for (let i = 1; i < fileira; i++) expect(m.tiles[i]!.l - m.tiles[i - 1]!.r, "espaço entre blocos").toBeCloseTo(4, 1);
        // O avatar fica centrado no bloco.
        m.avatares.forEach((a, i) => expect(Math.abs((a.l + a.r) / 2 - (m.tiles[i]!.l + m.tiles[i]!.r) / 2)).toBeLessThanOrEqual(0.5));
        // Critério 2: nada cortado — todo bloco dentro da área visível da lista, sem rolagem lateral.
        for (const t of m.tiles) {
          expect(t.l, "bloco sai pela esquerda da lista").toBeGreaterThanOrEqual(m.lista.l - 0.5);
          expect(t.r, "bloco sai pela direita da lista").toBeLessThanOrEqual(m.lista.r + 0.5);
          expect(t.r, "bloco passa da borda direita das linhas").toBeLessThanOrEqual(m.linhas[0]!.r + 0.5);
        }
        expect(m.transborda).toBe(false);
        // Rótulos dentro do bloco; os curtos inteiros e o longo truncado com reticências, ainda legível.
        m.rotulos.forEach((r, i) => {
          expect(r.caixa.l).toBeGreaterThanOrEqual(m.tiles[i]!.l - 0.5);
          expect(r.caixa.r).toBeLessThanOrEqual(m.tiles[i]!.r + 0.5);
          if (r.texto.length <= 8) expect(r.cortado, `${r.texto} cortou`).toBe(false);
          if (r.cortado) expect(r.caixa.r - r.caixa.l, `${r.texto} truncou estreito demais`).toBeGreaterThanOrEqual(64);
          // Gil (XUM-12): o rótulo trunca com reticências e o nome inteiro aparece no hover (title do botão).
          expect(r.elipse).toBe("ellipsis");
          expect(r.title).toBe(r.texto);
        });
        // A grade continua com as colunas de antes (2 em 240, 3 em 340, 4 em 400): com a 1ª fileira cheia, o fundo do
        // último bloco termina na borda direita das linhas.
        expect(m.colunas).toBe(fileira);
        if (n >= COLUNAS[largura]!) expect(Math.abs(m.tiles[COLUNAS[largura]! - 1]!.r - m.linhas[0]!.r)).toBeLessThanOrEqual(0.5);
      });
    }
  }

  it("o tema escuro não muda a geometria", async () => {
    const claro = await medir(4, 340, "claro");
    const escuro = await medir(4, 340, "escuro");
    expect(escuro.avatares.map((a) => a.l)).toEqual(claro.avatares.map((a) => a.l));
    expect(escuro.tiles).toEqual(claro.tiles);
  });

  it("as linhas abaixo dos fixados não mudam de lugar (sem regressão nas outras seções)", async () => {
    const m = await medir(4, 340);
    // Cards/Tarefas/Não lidos de 12 a 327 com o ícone em 22; os avatares da lista em 21 (medidas da main antes do XUM-12).
    expect(m.linhas.slice(0, 3).map((l) => [l.l, l.r])).toEqual([[12, 327], [12, 327], [12, 327]]);
    expect(m.icones.map((i) => i.l)).toEqual([22, 22, 22]);
    for (const a of m.avataresDaLista) expect(a.l).toBeCloseTo(21, 0);
  });
});
