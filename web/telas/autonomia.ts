/**
 * A Autonomia do quadro (definido em 2026-12-10, ADR-205, fase 1; Paper "nod · Workflows", página V12): a régua no topo
 * do quadro, o popover "Como funciona", o painel lateral e a tela cheia. Só desenho por string, sem estado: quem guarda
 * o que está aberto e busca os dados é web/lib/autonomia-do-quadro.ts. Classes `au-` em web/autonomia.css.
 */
import type { BalancoDeAutonomiaDto, PeriodoNaListaDto, AutonomiaDoQuadroDto, Cadencia, CasoDeAutonomiaDto, ResultadoDoCaso, TotaisDeAutonomia } from "../../src/contracts/autonomia.ts";
import { esc } from "../lib/escape.ts";
import { confiar, type Html } from "./quadro.ts";

type Ligada = Extract<AutonomiaDoQuadroDto, { ligada: true }>;
/** Uma tarefa que espera a pessoa agora (vem do quadro que já está na tela, não do servidor da Autonomia). */
export type EsperaNaAutonomia = { id: string; titulo: string; codigo: string };
export type AbertoNaAutonomia = null | "como" | "painel" | "cheia";
/** O menu "O balanço fecha" da tela cheia: fechado, na lista de opções ou no Personalizar. */
export type MenuDaCadencia = null | "lista" | "personalizar" | "periodos";

const svg = (d: string, lado = 14): string => `<svg class="au-ic" width="${lado}" height="${lado}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
/** A escada: o símbolo da Autonomia. */
const IC_ESCADA = "M2.5 13.5h3v-3h3v-3h3v-3h2.5";
const IC_SEGUIR = "M6.5 4.5L10 8l-3.5 3.5";
const IC_VOLTAR = "M9.5 4.5L6 8l3.5 3.5";
const IC_FECHAR = "M4 4l8 8M12 4l-8 8";
const IC_AMPLIAR = "M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9";
const IC_ABRIR = "M4.5 6.5L8 10l3.5-3.5";
const IC_CERTO = "M3.5 8.5l3 3 6-7";
const IC_RELOGIO = "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3l2 1.5";

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

/** "Esta semana", "Este mês"…: o período em curso, na frase. */
export function nomeDoPeriodo(c: Cadencia): string {
  if (c.tipo === "mes") return "Este mês";
  if (c.tipo === "semana") return "Esta semana";
  if (c.tipo === "dia") return "Hoje";
  if (c.tipo === "hora") return "Nesta hora";
  if (c.tipo === "casos") return `Neste bloco de ${c.n}`;
  return c.n % 60 === 0 ? `Nas últimas ${c.n / 60} h` : `Nos últimos ${c.n} min`;
}

/** "Na semana passada", "No mês passado"…: o período anterior, na frase de comparação. */
export function nomeDoPeriodoAnterior(c: Cadencia): string {
  if (c.tipo === "mes") return "No mês passado";
  if (c.tipo === "semana") return "Na semana passada";
  if (c.tipo === "dia") return "Ontem";
  if (c.tipo === "casos") return "No bloco anterior";
  return "No período anterior";
}

/** "toda semana, na sexta": quando o balanço fecha. */
export function fraseDaCadencia(c: Cadencia): string {
  if (c.tipo === "mes") return "todo mês, no último dia";
  if (c.tipo === "semana") return `toda semana, ${c.dia === 0 || c.dia === 6 ? "no" : "na"} ${DIAS[c.dia] ?? "sexta"}`;
  if (c.tipo === "dia") return `todo dia, às ${c.hora}h`;
  if (c.tipo === "hora") return "a cada hora";
  if (c.tipo === "casos") return `a cada ${c.n} tarefas`;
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
  if (!a.anterior) return a.passado ? "Não há conta no período antes deste." : "É o primeiro período com conta neste quadro.";
  const f = fraseDoPeriodo(a.anterior.totais);
  return `${a.passado ? "No período anterior" : nomeDoPeriodoAnterior(a.cadencia)}, ${f.destaque} ${f.resto}.`;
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

/** As opções prontas do menu (V12-e), na ordem do desenho. */
export const CADENCIAS_PRONTAS: readonly { id: string; cadencia: Cadencia }[] = [
  { id: "hora", cadencia: { tipo: "hora" } },
  { id: "dia", cadencia: { tipo: "dia", hora: 18 } },
  { id: "semana", cadencia: { tipo: "semana", dia: 5 } },
  { id: "mes", cadencia: { tipo: "mes" } },
];
const igual = (a: Cadencia, b: Cadencia): boolean => JSON.stringify(a) === JSON.stringify(b);
const maiuscula = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function itemDoMenu(rotulo: string, marcado: boolean, attrs: string): string {
  return `<button type="button" class="au-menu-item" role="menuitemradio" aria-checked="${marcado}" ${attrs}><span>${esc(rotulo)}</span>${marcado ? svg(IC_CERTO) : ""}</button>`;
}

/** O rodapé do menu: a sugestão pelo volume, quando há, e a dica dos processos curtos. */
function peDoMenu(a: Ligada): string {
  const dica = "Um processo de minutos pode fechar a cada hora.";
  if (!a.sugestao) return dica;
  const n = a.sugestao.casosEm30Dias;
  return `Sugestão: ${fraseDaCadencia(a.sugestao.cadencia)}. ${n} ${plural(n, "tarefa terminou", "tarefas terminaram")} nos últimos 30 dias. ${dica}`;
}

/* ---------- Personalizar o balanço (V12-f e V12-g do Paper) ---------- */

/** O que a pessoa escolhe no Personalizar antes de aplicar (fica na tela entre os redesenhos). */
export type RascunhoDaCadencia = { tipo: "minutos" | "dia" | "semana" | "mes"; n: string; unidade: "min" | "h" | "tarefas"; hora: number; dia: number };

/** O rascunho parte da cadência que vale; o que ela não diz fica no valor mais comum (30 min, 18h, sexta). */
export function rascunhoDe(c: Cadencia): RascunhoDaCadencia {
  const base: RascunhoDaCadencia = { tipo: "semana", n: "30", unidade: "min", hora: 18, dia: 5 };
  if (c.tipo === "hora") return { ...base, tipo: "minutos", n: "1", unidade: "h" };
  if (c.tipo === "casos") return { ...base, tipo: "minutos", n: String(c.n), unidade: "tarefas" };
  if (c.tipo === "minutos") return c.n % 60 === 0 ? { ...base, tipo: "minutos", n: String(c.n / 60), unidade: "h" } : { ...base, tipo: "minutos", n: String(c.n) };
  if (c.tipo === "dia") return { ...base, tipo: "dia", hora: c.hora };
  if (c.tipo === "semana") return { ...base, dia: c.dia };
  return { ...base, tipo: "mes" };
}

/** Os minutos que o rascunho pede (NaN = o campo não tem um número inteiro). */
const minutosDoRascunho = (r: RascunhoDaCadencia): number => {
  const n = /^\d+$/.test(r.n.trim()) ? Number(r.n.trim()) : Number.NaN;
  return r.unidade === "h" ? n * 60 : n;
};

/** O número inteiro do campo (NaN = não é um). */
const numeroDoRascunho = (r: RascunhoDaCadencia): number => (/^\d+$/.test(r.n.trim()) ? Number(r.n.trim()) : Number.NaN);

/** A cadência do rascunho; null = fora de 5 minutos a 7 dias, ou de 5 a 1000 tarefas (os limites do servidor, que confere de novo). */
export function cadenciaDoRascunho(r: RascunhoDaCadencia): Cadencia | null {
  if (r.tipo === "mes") return { tipo: "mes" };
  if (r.tipo === "semana") return { tipo: "semana", dia: r.dia };
  if (r.tipo === "dia") return { tipo: "dia", hora: r.hora };
  if (r.unidade === "tarefas") { const n = numeroDoRascunho(r); return Number.isInteger(n) && n >= 5 && n <= 1000 ? { tipo: "casos", n } : null; }
  const m = minutosDoRascunho(r);
  if (!Number.isInteger(m) || m < 5 || m > 10080) return null;
  return m === 60 ? { tipo: "hora" } : { tipo: "minutos", n: m };
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"] as const;
/** O fuso do balanço no servidor (src/use-cases/autonomia.ts): a prévia fala no mesmo relógio, não no do navegador. */
const FUSO_DO_BALANCO = "America/Sao_Paulo";

function hojeNoFuso(agora: number): { ano: number; mes: number; dia: number; hora: number; diaDaSemana: number } {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: FUSO_DO_BALANCO, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }).formatToParts(new Date(agora));
  const n = (t: string): number => Number(p.find((x) => x.type === t)?.value ?? 0);
  const ano = n("year"), mes = n("month"), dia = n("day");
  return { ano, mes, dia, hora: n("hour"), diaDaSemana: new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() };
}

/** A prévia do rascunho: a frase que vira o chip e quando o próximo balanço fecha. */
export function previaDoRascunho(r: RascunhoDaCadencia, agora: number): { titulo: string; detalhe: string; valida: boolean } {
  const c = cadenciaDoRascunho(r);
  if (!c && r.unidade === "tarefas") return { titulo: "Escolha de 5 a 1000 tarefas", detalhe: "O bloco precisa de tarefas bastantes para a conta dizer algo.", valida: false };
  if (!c) return { titulo: "Escolha um intervalo de 5 minutos a 7 dias", detalhe: r.unidade === "h" ? "Em horas, de 1 a 168." : "Em minutos, de 5 a 10080.", valida: false };
  const titulo = `Fecha ${fraseDaCadencia(c)}`;
  const h = hojeNoFuso(agora);
  if (c.tipo === "casos") return { titulo, detalhe: `O balanço fecha quando a ${c.n}ª tarefa do bloco termina, leve o tempo que levar. Bom para processo de volume irregular.`, valida: true };
  if (c.tipo === "minutos" || c.tipo === "hora") return { titulo, detalhe: `A régua passa a dizer “${nomeDoPeriodo(c)}”.${c.tipo === "minutos" && c.n < 60 ? " Bom para processos de minutos." : ""}`, valida: true };
  if (c.tipo === "dia") return { titulo, detalhe: `O próximo balanço fecha ${h.hora < c.hora ? "hoje" : "amanhã"}, às ${c.hora}h.`, valida: true };
  if (c.tipo === "semana") {
    const d = new Date(Date.UTC(h.ano, h.mes - 1, h.dia + ((c.dia - h.diaDaSemana + 7) % 7)));
    return { titulo, detalhe: `O próximo balanço fecha no fim de ${DIAS[c.dia]}, ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}.`, valida: true };
  }
  return { titulo, detalhe: `O próximo balanço fecha no fim de ${new Date(Date.UTC(h.ano, h.mes, 0)).getUTCDate()} de ${MESES[h.mes - 1]}.`, valida: true };
}

/** A caixa da prévia (redesenhada sozinha enquanto a pessoa digita o intervalo, para o campo não perder o foco). */
export function caixaDaPrevia(r: RascunhoDaCadencia, agora: number): string {
  const p = previaDoRascunho(r, agora);
  return `<div class="au-previa${p.valida ? "" : " au-previa-erro"}" aria-live="polite">${svg(IC_RELOGIO)}<div><p class="au-previa-tit">${esc(p.titulo)}</p><p class="au-previa-det">${esc(p.detalhe)}</p></div></div>`;
}

const TIPOS_DO_PERSONALIZAR = [["minutos", "A cada"], ["dia", "Todo dia"], ["semana", "Toda semana"], ["mes", "Todo mês"]] as const;
const ATALHOS_DE_INTERVALO = [[15, "15 min"], [30, "30 min"], [120, "2 h"], [240, "4 h"], [720, "12 h"]] as const;
const ATALHOS_DE_TAREFAS = [10, 20, 50, 100] as const;
const HORAS_A_VISTA = [8, 12, 18, 22] as const;
const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;
const radio = (classe: string, rotulo: string, marcado: boolean, attrs: string, nome = ""): string =>
  `<button type="button" class="${classe}" role="radio" aria-checked="${marcado}"${nome ? ` aria-label="${nome}"` : ""} ${attrs}>${esc(rotulo)}</button>`;

/** O popover "Personalizar o balanço": uma pergunta por linha, só o campo da escolha, a prévia e Cancelar/Aplicar. */
export function personalizarOBalanco(r: RascunhoDaCadencia, o: { agora: number; salvando?: boolean; erro?: string | null }): string {
  const trava = o.salvando ? " disabled" : "";
  const seg = `<div class="au-seg" role="radiogroup" aria-label="Fecha">${TIPOS_DO_PERSONALIZAR.map(([v, rot]) => radio("au-seg-op", rot, r.tipo === v, `data-act="au-p-tipo" data-v="${v}"${trava}`)).join("")}</div>`;
  const m = minutosDoRascunho(r);
  const porTarefas = r.unidade === "tarefas";
  const atalhos = porTarefas
    ? ATALHOS_DE_TAREFAS.map((v) => `<button type="button" class="au-atalho" aria-pressed="${numeroDoRascunho(r) === v}" data-act="au-p-atalho" data-v="${v}"${trava}>${v}</button>`).join("")
    : ATALHOS_DE_INTERVALO.map(([v, rot]) => `<button type="button" class="au-atalho" aria-pressed="${m === v}" data-act="au-p-atalho" data-v="${v}"${trava}>${rot}</button>`).join("");
  const escolha = r.tipo === "minutos"
    ? `<div class="au-bloco"><label class="au-rot" for="au-p-n">Intervalo</label><div class="au-p-intervalo"><input id="au-p-n" class="au-num" type="text" inputmode="numeric" autocomplete="off" maxlength="5" value="${esc(r.n)}"${trava}>` +
      `<div class="au-seg au-seg-unidade" role="radiogroup" aria-label="Unidade">${radio("au-seg-op", "minutos", r.unidade === "min", `data-act="au-p-unidade" data-v="min"${trava}`)}${radio("au-seg-op", "horas", r.unidade === "h", `data-act="au-p-unidade" data-v="h"${trava}`)}${radio("au-seg-op", "tarefas", porTarefas, `data-act="au-p-unidade" data-v="tarefas"${trava}`)}</div></div>` +
      `<div class="au-atalhos" role="group" aria-label="${porTarefas ? "Quantidades comuns" : "Intervalos comuns"}">${atalhos}</div></div>`
    : r.tipo === "dia"
      ? `<div class="au-bloco"><span class="au-rot" id="au-p-as">Às</span><div class="au-opcoes" role="radiogroup" aria-labelledby="au-p-as">${HORAS_A_VISTA.map((h) => radio("au-opcao", `${h}h`, r.hora === h, `data-act="au-p-hora" data-v="${h}"${trava}`)).join("")}` +
        `<select id="au-p-outra" class="au-opcao au-opcao-sel${(HORAS_A_VISTA as readonly number[]).includes(r.hora) ? "" : " au-opcao-on"}" aria-label="Outra hora"${trava}><option value=""${(HORAS_A_VISTA as readonly number[]).includes(r.hora) ? " selected" : ""}>outra</option>${Array.from({ length: 24 }, (_, h) => h).filter((h) => !(HORAS_A_VISTA as readonly number[]).includes(h)).map((h) => `<option value="${h}"${r.hora === h ? " selected" : ""}>${h}h</option>`).join("")}</select></div></div>`
      : r.tipo === "semana"
        ? `<div class="au-bloco"><span class="au-rot" id="au-p-fim">No fim de</span><div class="au-opcoes" role="radiogroup" aria-labelledby="au-p-fim">${DIAS_CURTOS.map((d, i) => radio("au-opcao", d, r.dia === i, `data-act="au-p-dia" data-v="${i}"${trava}`, DIAS[i])).join("")}</div></div>`
        : "";
  const erro = o.erro ? `<p class="au-menu-erro" role="alert">${esc(o.erro)}</p>` : "";
  return `<div class="au-menu au-pers" id="au-menu" role="dialog" aria-label="Personalizar o balanço">` +
    `<header class="au-pers-cab"><button type="button" class="au-pers-ic" data-act="au-cadencia-lista" aria-label="Voltar às opções">${svg(IC_VOLTAR)}</button><h3 class="au-pers-tit">Personalizar o balanço</h3><button type="button" class="au-pers-ic" data-act="au-cadencia" aria-label="Fechar">${svg(IC_FECHAR)}</button></header>` +
    `<div class="au-bloco"><span class="au-rot">Fecha</span>${seg}</div>${escolha}${caixaDaPrevia(r, o.agora)}` +
    `<footer class="au-pers-pe">${erro}<p class="au-pers-nota">Mudar o período não apaga nada: a conta é refeita com as tarefas que já terminaram.</p>` +
    `<div class="au-pers-bts"><button type="button" class="au-pers-cancelar" data-act="au-cadencia-lista"${trava}>Cancelar</button><button type="button" class="au-pers-aplicar" data-act="au-aplicar"${o.salvando || !cadenciaDoRascunho(r) ? " disabled" : ""}>${o.salvando ? "Aplicando…" : "Aplicar"}</button></div></footer></div>`;
}

/** O menu "O balanço fecha" (V12-e): as opções prontas, o Personalizar e o rodapé. */
export function menuDaCadencia(a: Ligada, o: { salvando?: boolean; erro?: string | null }): string {
  const erro = o.erro ? `<p class="au-menu-erro" role="alert">${esc(o.erro)}</p>` : "";
  const trava = o.salvando ? " disabled" : "";
  const pronta = CADENCIAS_PRONTAS.some((p) => igual(p.cadencia, a.cadencia));
  return `<div class="au-menu" id="au-menu" role="menu" aria-label="O balanço fecha"><p class="au-menu-tit">O balanço fecha</p>` +
    CADENCIAS_PRONTAS.map((p) => itemDoMenu(maiuscula(fraseDaCadencia(p.cadencia)), igual(p.cadencia, a.cadencia), `data-act="au-cad" data-cad="${p.id}"${trava}`)).join("") +
    (pronta ? "" : itemDoMenu(maiuscula(fraseDaCadencia(a.cadencia)), true, `data-act="au-personalizar"`)) +
    `<button type="button" class="au-menu-item" role="menuitem" data-act="au-por-tarefas"${trava}><span>A cada N tarefas…</span></button>` +
    `<button type="button" class="au-menu-item" role="menuitem" data-act="au-personalizar"${trava}><span>Personalizar…</span></button>` +
    `${erro}<p class="au-menu-pe">${esc(peDoMenu(a))}</p></div>`;
}

/* ---------- Ver o balanço de (V12-h do Paper) ---------- */

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;
function instanteNoFuso(ms: number): { ano: number; mes: number; dia: number; hora: number; minuto: number; diaDaSemana: number } {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: FUSO_DO_BALANCO, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms));
  const n = (t: string): number => Number(p.find((x) => x.type === t)?.value ?? 0);
  const ano = n("year"), mes = n("month"), dia = n("day");
  return { ano, mes, dia, hora: n("hour"), minuto: n("minute"), diaDaSemana: new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() };
}

/**
 * O nome de um período pelos limites dele, no relógio do balanço: "Novembro", "29 nov – 5 dez", "Ter, 8 dez",
 * "8 dez, 14:00–15:00". O ano entra só quando não é o de agora.
 */
export function nomeDeUmPeriodo(c: Cadencia, p: { inicio: number; fim: number }, agora: number): string {
  const i = instanteNoFuso(p.inicio), u = instanteNoFuso(p.fim - 1), f = instanteNoFuso(p.fim);
  const anoDeAgora = instanteNoFuso(agora).ano;
  const ano = (x: { ano: number }): string => (x.ano === anoDeAgora ? "" : ` de ${x.ano}`);
  const data = (x: { dia: number; mes: number }): string => `${x.dia} ${MESES_CURTOS[x.mes - 1] ?? ""}`;
  const relogio = (x: { hora: number; minuto: number }): string => `${String(x.hora).padStart(2, "0")}:${String(x.minuto).padStart(2, "0")}`;
  if (c.tipo === "mes") return `${maiuscula(MESES[i.mes - 1] ?? "")}${ano(i)}`;
  if (c.tipo === "semana") return `${data(i)} – ${data(u)}${ano(u)}`;
  // O dia leva o nome do dia em que fecha (com a hora 0, o próprio dia).
  if (c.tipo === "dia") return `${maiuscula(DIAS_CURTOS[u.diaDaSemana] ?? "")}, ${data(u)}${ano(u)}`;
  // O bloco de tarefas vai do primeiro ao último caso dele: num dia só, as horas; em vários, as datas.
  if (c.tipo === "casos") return i.dia === u.dia && i.mes === u.mes && i.ano === u.ano ? `${data(i)}${ano(i)}, ${relogio(i)}–${relogio(u)}` : `${data(i)} – ${data(u)}${ano(u)}`;
  return `${data(i)}${ano(i)}, ${relogio(i)}–${relogio(f)}`;
}

/** Num período que já fechou, a linha do caso diz o dia (a hora sozinha não situa). */
function diaDoCaso(ms: number): string {
  const x = instanteNoFuso(ms);
  return `${x.dia} ${MESES_CURTOS[x.mes - 1] ?? ""}`;
}

function detalheDoPeriodo(p: PeriodoNaListaDto, emCurso: boolean): string {
  if (p.total === 0) return emCurso ? "em curso · nada terminou ainda" : "nada terminou";
  const conta = `${p.total} ${plural(p.total, "tarefa", "tarefas")}`;
  return emCurso ? `em curso · ${conta}` : `${conta} · ${p.sozinhas === 0 ? "nenhuma" : p.sozinhas} sem você`;
}

/** O menu "Ver o balanço de" (V12-h): o período em curso e os anteriores, pela cadência que vale agora. */
export function menuDosPeriodos(a: Ligada, o: { periodos: readonly PeriodoNaListaDto[] | null; agora: number; carregando?: boolean; erro?: string | null }): string {
  const trava = o.carregando ? " disabled" : "";
  const itens = o.periodos === null
    ? (o.erro ? "" : `<p class="au-menu-vazio">Carregando…</p>`)
    : o.periodos.map((p, i) => {
      const marcado = p.inicio === a.atual.inicio;
      const vazio = i > 0 && p.total === 0 && !marcado;
      return `<button type="button" class="au-menu-item au-menu-item-2" role="menuitemradio" aria-checked="${marcado}" data-act="au-per" data-v="${p.inicio}"${vazio ? " disabled" : trava}>` +
        `<span><span class="au-menu-nome">${esc(i === 0 ? nomeDoPeriodo(a.cadencia) : nomeDeUmPeriodo(a.cadencia, p, o.agora))}</span><span class="au-menu-det">${esc(detalheDoPeriodo(p, i === 0))}</span></span>${marcado ? svg(IC_CERTO) : ""}</button>`;
    }).join("");
  const erro = o.erro ? `<p class="au-menu-erro" role="alert">${esc(o.erro)}</p>` : "";
  return `<div class="au-menu" id="au-menu-periodos" role="menu" aria-label="Ver o balanço de"><p class="au-menu-tit">Ver o balanço de</p>${itens}${erro}` +
    `<p class="au-menu-pe">Os períodos seguem a cadência de agora (${esc(fraseDaCadencia(a.cadencia).split(",")[0] ?? "")}). As tarefas são as mesmas, só o corte muda.</p></div>`;
}

/** A tela cheia (V12-e): o mesmo conteúdo, com o caminho de volta ao quadro, o período e a cadência à vista. */
export function telaDaAutonomia(a: Ligada, o: { quadro: string; esperas: readonly EsperaNaAutonomia[]; hora: (ms: number) => string; menu?: MenuDaCadencia; salvando?: boolean; erro?: string | null; rascunho?: RascunhoDaCadencia | null; agora?: number; periodos?: readonly PeriodoNaListaDto[] | null; comPeriodos?: boolean }): Html {
  const total = totalDe(a.atual.totais);
  const esperando = a.passado ? 0 : o.esperas.length;
  const agora = o.agora ?? Date.now();
  const nome = a.passado ? nomeDeUmPeriodo(a.cadencia, a.atual, agora) : nomeDoPeriodo(a.cadencia);
  const noPeriodo = o.menu === "periodos";
  const chipDoPeriodo = o.comPeriodos
    ? `<span class="au-cad"><button type="button" class="au-chip au-chip-bt" data-act="au-periodo" aria-haspopup="menu" aria-expanded="${noPeriodo ? "true" : "false"}"${noPeriodo ? ' aria-controls="au-menu-periodos"' : ""}><span>${esc(nome)}</span>${svg(IC_ABRIR, 12)}</button>` +
      `${noPeriodo ? menuDosPeriodos(a, { periodos: o.periodos ?? null, agora, carregando: o.salvando ?? false, erro: o.erro ?? null }) : ""}</span>`
    : `<span class="au-chip">${esc(nome)}</span>`;
  const titulo = total === 0
    ? (a.passado ? "Nenhuma tarefa terminou neste período." : "Nenhuma tarefa terminou neste período ainda.")
    : `${total} ${plural(total, "tarefa terminou", "tarefas terminaram")}. ${a.atual.totais.sozinha === 0 ? "Nenhuma saiu" : `${a.atual.totais.sozinha} ${plural(a.atual.totais.sozinha, "saiu", "saíram")}`} sem você.`;
  return confiar(`<section class="au-tela" aria-label="Autonomia">` +
    `<header class="au-tela-cab"><button type="button" class="au-caminho" data-act="au-voltar">${svg(IC_VOLTAR)}<span class="au-caminho-q">${esc(o.quadro)}</span><span class="au-caminho-sep" aria-hidden="true">/</span><span class="au-caminho-aqui">Autonomia</span></button></header>` +
    `<div class="au-tela-corpo"><div class="au-chips">${chipDoPeriodo}` +
    `<span class="au-cad"><button type="button" class="au-chip au-chip-linha au-chip-bt" data-act="au-cadencia" aria-haspopup="menu" aria-expanded="${o.menu && !noPeriodo ? "true" : "false"}"${o.menu && !noPeriodo ? ' aria-controls="au-menu"' : ""}>${svg(IC_RELOGIO, 13)}<span>Fecha ${esc(fraseDaCadencia(a.cadencia))}</span>${svg(IC_ABRIR, 12)}</button>` +
    `${o.menu === "personalizar" ? personalizarOBalanco(o.rascunho ?? rascunhoDe(a.cadencia), { agora: o.agora ?? Date.now(), salvando: o.salvando ?? false, erro: o.erro ?? null }) : o.menu === "lista" ? menuDaCadencia(a, { salvando: o.salvando ?? false, erro: o.erro ?? null }) : ""}</span></div>` +
    `<h2 class="au-tela-tit">${esc(titulo)}</h2><p class="au-tela-sub">${esc(comparacao(a))}</p>` +
    `${barra(a.atual.totais, esperando, "au-barra-tela")}${legenda(a.atual.totais, esperando, true)}` +
    (esperando ? `<section class="au-secao"><h3 class="au-secao-tit">Precisa de você</h3><ul class="au-casos">${o.esperas.map(linhaDaEspera).join("")}</ul></section>` : "") +
    `<section class="au-secao"><h3 class="au-secao-tit">O que terminou</h3>${listaDeCasos(a, a.passado ? diaDoCaso : o.hora)}</section></div></section>`);
}

/* ---------- O balanço fechou (V12-c do Paper): o cartão de Sua vez ---------- */

/**
 * O cartão "o balanço fechou" na fila Sua vez, no molde do cartão de pedido (`dec-cartao`): o quadro e o período no
 * cabeçalho, a conta em uma frase, a barra, e o caminho para a Autonomia daquele período. É leitura, não pedido: o × e
 * o "Abrir a Autonomia" o tiram da tela.
 */
export function cartaoDoBalanco(b: BalancoDeAutonomiaDto, agora: number): string {
  const f = fraseDoPeriodo(b.totais);
  const total = totalDe(b.totais);
  const conta = b.totais.sozinha === 0
    ? (total === 1 ? "1 tarefa terminou, e não foi sem você." : `Nenhuma das ${total} tarefas saiu sem você.`)
    : `${b.totais.sozinha} de ${total} ${plural(total, "tarefa", "tarefas")} ${f.resto}.`;
  const antes = b.anterior ? ` No período anterior, ${fraseDoPeriodo(b.anterior).destaque}.` : "";
  const dados = `data-id="${esc(b.id)}"`;
  return `<li class="decisao dec-cartao au-balanco" data-decisao="balanco:${esc(b.id)}">` +
    `<div class="aprov-cab"><span class="au-balanco-ic">${svg(IC_ESCADA, 16)}</span><span class="dec-quem-linha"><b class="dec-quem">${esc(b.quadro)}</b><span class="dec-tipo"> · ${esc(nomeDeUmPeriodo(b.cadencia, b, agora))} fechou</span></span>` +
    `<span class="dec-cab-fim"><button type="button" class="bt aprov-fechar dec-fechar" data-act="dispensar-balanco" ${dados} title="Tirar da tela" aria-label="Tirar o balanço da tela">×</button></span></div>` +
    `<p class="aprov-titulo dec-frase">${esc(conta + antes)}</p>` +
    `<div class="au-balanco-conta">${barra(b.totais, 0, "au-barra-painel")}${legenda(b.totais, 0, false)}</div>` +
    `<div class="acoes aprov-acoes"><button type="button" class="au-balanco-abrir" data-act="abrir-balanco" ${dados} data-agente="${esc(b.agenteId)}" data-quadro="${esc(b.quadroId)}" data-em="${b.inicio}">Abrir a Autonomia</button></div></li>`;
}
