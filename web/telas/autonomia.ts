/**
 * A Autonomia do quadro (definido em 2026-12-10, ADR-205, fase 1; Paper "nod · Workflows", página V12): a régua no topo
 * do quadro, o popover "Como funciona", o painel lateral e a tela cheia. Só desenho por string, sem estado: quem guarda
 * o que está aberto e busca os dados é web/lib/autonomia-do-quadro.ts. Classes `au-` em web/autonomia.css.
 */
import type { AutonomiaDoQuadroDto, Cadencia, CasoDeAutonomiaDto, ResultadoDoCaso, TotaisDeAutonomia } from "../../src/contracts/autonomia.ts";
import { esc } from "../lib/escape.ts";
import { confiar, type Html } from "./quadro.ts";

type Ligada = Extract<AutonomiaDoQuadroDto, { ligada: true }>;
/** Uma tarefa que espera a pessoa agora (vem do quadro que já está na tela, não do servidor da Autonomia). */
export type EsperaNaAutonomia = { id: string; titulo: string; codigo: string };
export type AbertoNaAutonomia = null | "como" | "painel" | "cheia";

const svg = (d: string, lado = 14): string => `<svg class="au-ic" width="${lado}" height="${lado}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
/** A escada: o símbolo da Autonomia. */
const IC_ESCADA = "M2.5 13.5h3v-3h3v-3h3v-3h2.5";
const IC_SEGUIR = "M6.5 4.5L10 8l-3.5 3.5";
const IC_VOLTAR = "M9.5 4.5L6 8l3.5 3.5";
const IC_FECHAR = "M4 4l8 8M12 4l-8 8";
const IC_AMPLIAR = "M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9";
const IC_RELOGIO = "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3l2 1.5";

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

/** "Esta semana", "Este mês"…: o período em curso, na frase. */
export function nomeDoPeriodo(c: Cadencia): string {
  if (c.tipo === "mes") return "Este mês";
  if (c.tipo === "semana") return "Esta semana";
  if (c.tipo === "dia") return "Hoje";
  if (c.tipo === "hora") return "Nesta hora";
  return c.n % 60 === 0 ? `Nas últimas ${c.n / 60} h` : `Nos últimos ${c.n} min`;
}

/** "Na semana passada", "No mês passado"…: o período anterior, na frase de comparação. */
export function nomeDoPeriodoAnterior(c: Cadencia): string {
  if (c.tipo === "mes") return "No mês passado";
  if (c.tipo === "semana") return "Na semana passada";
  if (c.tipo === "dia") return "Ontem";
  return "No período anterior";
}

/** "toda semana, na sexta": quando o balanço fecha. */
export function fraseDaCadencia(c: Cadencia): string {
  if (c.tipo === "mes") return "todo mês, no último dia";
  if (c.tipo === "semana") return `toda semana, ${c.dia === 0 || c.dia === 6 ? "no" : "na"} ${DIAS[c.dia] ?? "sexta"}`;
  if (c.tipo === "dia") return `todo dia, às ${c.hora}h`;
  if (c.tipo === "hora") return "a cada hora";
  return c.n % 60 === 0 ? `a cada ${c.n / 60} h` : `a cada ${c.n} min`;
}

const totalDe = (t: TotaisDeAutonomia): number => t.sozinha + t.conferida + t.corrigida + t.falhou;
const plural = (n: number, um: string, varios: string): string => (n === 1 ? um : varios);

/** "21 de 40 saíram sem você" em pedaços: o número em destaque e o resto da frase. */
export function fraseDoPeriodo(t: TotaisDeAutonomia): { destaque: string; resto: string } {
  const total = totalDe(t);
  if (total === 0) return { destaque: "nenhuma", resto: "terminou ainda" };
  if (t.sozinha === 0) return { destaque: "nenhuma", resto: `das ${total} saiu sem você` };
  return { destaque: `${t.sozinha} de ${total}`, resto: `${plural(t.sozinha, "saiu", "saíram")} sem você` };
}

/** A barra de proporções: um trecho por resultado que tem caso, mais o que espera a pessoa agora. Vazia = trilho só. */
function barra(t: TotaisDeAutonomia, esperando: number, classe: string): string {
  const trechos: [string, number][] = [["sozinha", t.sozinha], ["conferida", t.conferida], ["corrigida", t.corrigida], ["falhou", t.falhou], ["esperando", esperando]];
  const vivos = trechos.filter(([, n]) => n > 0);
  const dentro = vivos.map(([k, n]) => `<span class="au-trecho au-${k}" style="flex-grow:${n}"></span>`).join("");
  return `<span class="au-barra ${classe}${vivos.length ? "" : " au-barra-vazia"}" aria-hidden="true">${dentro}</span>`;
}

const ROTULO: Readonly<Record<ResultadoDoCaso, string>> = { sozinha: "saiu sem você", conferida: "você conferiu", corrigida: "você corrigiu", falhou: "falhou" };

/** A legenda da barra: só o que tem número. */
function legenda(t: TotaisDeAutonomia, esperando: number, comPonto: boolean): string {
  const itens: [string, number, string][] = [
    ["sozinha", t.sozinha, plural(t.sozinha, "saiu sem você", "saíram sem você")],
    ["conferida", t.conferida, "você conferiu"],
    ["corrigida", t.corrigida, "você devolveu, cancelou ou reabriu"],
    ["falhou", t.falhou, plural(t.falhou, "falhou", "falharam")],
    ["esperando", esperando, "esperando você"],
  ];
  const vivos = itens.filter(([, n]) => n > 0);
  if (!vivos.length) return "";
  return `<p class="au-legenda${comPonto ? " au-legenda-pontos" : ""}">${vivos.map(([k, n, r]) => `<span class="au-leg">${comPonto ? `<span class="au-ponto au-${k}"></span>` : ""}<b>${n}</b> ${esc(r)}</span>`).join(comPonto ? "" : `<span class="au-sep" aria-hidden="true">·</span>`)}</p>`;
}

function comparacao(a: Ligada): string {
  if (!a.anterior) return "É o primeiro período com conta neste quadro.";
  const f = fraseDoPeriodo(a.anterior.totais);
  return `${nomeDoPeriodoAnterior(a.cadencia)}, ${f.destaque} ${f.resto}.`;
}

/** O popover "Como funciona" (V12-d): ensina a conta enquanto a régua está vazia. */
function popoverComo(a: Ligada): string {
  const passo = (n: number, texto: string): string => `<li class="au-passo"><span class="au-num" aria-hidden="true">${n}</span><span>${esc(texto)}</span></li>`;
  return `<div class="au-pop" id="au-como" role="dialog" aria-label="Como a Autonomia funciona">` +
    `<p class="au-pop-tit">Como a Autonomia conta</p><ol class="au-passos">` +
    passo(1, "Cada tarefa que termina entra na conta: saiu sem você, ou você precisou entrar.") +
    passo(2, "Devolver uma etapa, cancelar ou reabrir uma tarefa pronta conta como correção.") +
    passo(3, "Com esse histórico dá para soltar aos poucos o que sempre sai certo. Quem decide é você.") +
    `</ol><p class="au-pop-pe">O balanço fecha ${esc(fraseDaCadencia(a.cadencia))}.</p></div>`;
}

/**
 * A régua no topo do quadro (V12-a com conta, V12-d vazia). Vazia, o botão é "Como funciona" e abre o popover; com
 * conta, "Abrir a Autonomia" abre o painel.
 */
export function reguaDaAutonomia(a: Ligada, o: { esperando: number; aberto: AbertoNaAutonomia }): Html {
  const total = totalDe(a.atual.totais);
  const f = fraseDoPeriodo(a.atual.totais);
  const vazia = total === 0 && o.esperando === 0;
  const frase = vazia
    ? `${esc(nomeDoPeriodo(a.cadencia))}, <b>nenhuma</b> saiu sem você ainda`
    : `${esc(nomeDoPeriodo(a.cadencia))}, <b>${esc(f.destaque)}</b> ${esc(f.resto)}`;
  const espera = o.esperando > 0 ? `<span class="au-sep" aria-hidden="true">·</span><span class="au-regua-espera">${o.esperando} esperando você</span>` : "";
  const botao = vazia
    ? `<button type="button" class="au-bt" data-act="au-como" aria-expanded="${o.aberto === "como"}" aria-controls="au-como"><span>Como funciona</span>${svg(IC_SEGUIR)}</button>`
    : `<button type="button" class="au-bt" data-act="au-abrir" aria-expanded="${o.aberto === "painel"}"><span>Abrir a Autonomia</span>${svg(IC_SEGUIR)}</button>`;
  return confiar(`<div class="au-regua-l"><section class="au-regua${vazia ? " au-regua-vazia" : ""}" aria-label="Autonomia do quadro">` +
    `<button type="button" class="au-regua-nome" data-act="au-abrir">${svg(IC_ESCADA)}<span>Autonomia</span></button>` +
    barra(a.atual.totais, o.esperando, "au-barra-regua") +
    `<p class="au-regua-frase">${frase}</p>${espera}<span class="au-mola"></span>${botao}` +
    `</section>${o.aberto === "como" ? popoverComo(a) : ""}</div>`);
}

function linhaDoCaso(c: CasoDeAutonomiaDto, hora: (ms: number) => string): string {
  const nome = `${c.codigo ? `<span class="au-caso-cod">${esc(c.codigo)}</span>` : ""}<span class="au-caso-tit">${esc(c.titulo ?? "Tarefa apagada")}</span>`;
  const dentro = `<span class="au-caso-hora">${esc(hora(c.terminadoEm))}</span><span class="au-ponto au-${c.resultado}" aria-hidden="true"></span>${nome}<span class="au-caso-res">${esc(ROTULO[c.resultado])}</span>`;
  return c.titulo === null ? `<li class="au-caso au-caso-apagado">${dentro}</li>` : `<li class="au-caso"><button type="button" class="au-caso-bt" data-act="abrir-tarefa" data-id="${esc(c.tarefaId)}">${dentro}</button></li>`;
}

function linhaDaEspera(e: EsperaNaAutonomia): string {
  return `<li class="au-caso"><button type="button" class="au-caso-bt" data-act="abrir-tarefa" data-id="${esc(e.id)}">` +
    `<span class="au-caso-hora"></span><span class="au-caso-ic au-esperando-tinta">${svg(IC_RELOGIO)}</span><span class="au-caso-cod">${esc(e.codigo)}</span><span class="au-caso-tit">${esc(e.titulo)}</span><span class="au-caso-res au-esperando-tinta">esperando você</span></button></li>`;
}

function listaDeCasos(a: Ligada, hora: (ms: number) => string): string {
  if (!a.casos.length) return `<p class="au-vazio">Nenhuma tarefa terminou neste período ainda. Quando terminar, aparece aqui com o resultado.</p>`;
  return `<ul class="au-casos">${a.casos.map((c) => linhaDoCaso(c, hora)).join("")}</ul>`;
}

/** O painel lateral (V12-b): o resumo do período e os casos, sem sair do quadro. */
export function painelDaAutonomia(a: Ligada, o: { esperas: readonly EsperaNaAutonomia[]; hora: (ms: number) => string }): Html {
  const f = fraseDoPeriodo(a.atual.totais);
  const esperando = o.esperas.length;
  return confiar(`<aside class="au-painel" id="au-painel" role="dialog" aria-label="Autonomia">` +
    `<header class="au-painel-cab"><span class="au-painel-nome">${svg(IC_ESCADA, 16)}<span>Autonomia</span></span><span class="au-chip">${esc(nomeDoPeriodo(a.cadencia))}</span><span class="au-mola"></span>` +
    `<button type="button" class="au-ic-bt" data-act="au-cheia" aria-label="Abrir em tela cheia" title="Abrir em tela cheia">${svg(IC_AMPLIAR)}</button>` +
    `<button type="button" class="au-ic-bt" data-act="au-fechar" aria-label="Fechar a Autonomia" title="Fechar">${svg(IC_FECHAR)}</button></header>` +
    `<div class="au-resumo"><p class="au-manchete">${esc(f.destaque.charAt(0).toUpperCase() + f.destaque.slice(1))} ${esc(f.resto)}.</p>` +
    `<p class="au-sub">${esc(comparacao(a))}</p>${barra(a.atual.totais, esperando, "au-barra-painel")}${legenda(a.atual.totais, esperando, false)}</div>` +
    (esperando ? `<section class="au-secao"><h3 class="au-secao-tit">Precisa de você</h3><ul class="au-casos">${o.esperas.map(linhaDaEspera).join("")}</ul></section>` : "") +
    `<section class="au-secao"><h3 class="au-secao-tit">O que terminou</h3>${listaDeCasos(a, o.hora)}</section>` +
    `<p class="au-pe">O balanço fecha ${esc(fraseDaCadencia(a.cadencia))}.</p></aside>`);
}

/** A tela cheia (V12-e): o mesmo conteúdo, com o caminho de volta ao quadro e a cadência à vista. */
export function telaDaAutonomia(a: Ligada, o: { quadro: string; esperas: readonly EsperaNaAutonomia[]; hora: (ms: number) => string }): Html {
  const total = totalDe(a.atual.totais);
  const esperando = o.esperas.length;
  const titulo = total === 0
    ? "Nenhuma tarefa terminou neste período ainda."
    : `${total} ${plural(total, "tarefa terminou", "tarefas terminaram")}. ${a.atual.totais.sozinha === 0 ? "Nenhuma saiu" : `${a.atual.totais.sozinha} ${plural(a.atual.totais.sozinha, "saiu", "saíram")}`} sem você.`;
  return confiar(`<section class="au-tela" aria-label="Autonomia">` +
    `<header class="au-tela-cab"><button type="button" class="au-caminho" data-act="au-voltar">${svg(IC_VOLTAR)}<span class="au-caminho-q">${esc(o.quadro)}</span><span class="au-caminho-sep" aria-hidden="true">/</span><span class="au-caminho-aqui">Autonomia</span></button></header>` +
    `<div class="au-tela-corpo"><div class="au-chips"><span class="au-chip">${esc(nomeDoPeriodo(a.cadencia))}</span>` +
    `<span class="au-chip au-chip-linha">${svg(IC_RELOGIO, 13)}<span>Fecha ${esc(fraseDaCadencia(a.cadencia))}</span></span></div>` +
    `<h2 class="au-tela-tit">${esc(titulo)}</h2><p class="au-tela-sub">${esc(comparacao(a))}</p>` +
    `${barra(a.atual.totais, esperando, "au-barra-tela")}${legenda(a.atual.totais, esperando, true)}` +
    (esperando ? `<section class="au-secao"><h3 class="au-secao-tit">Precisa de você</h3><ul class="au-casos">${o.esperas.map(linhaDaEspera).join("")}</ul></section>` : "") +
    `<section class="au-secao"><h3 class="au-secao-tit">O que terminou</h3>${listaDeCasos(a, o.hora)}</section></div></section>`);
}
