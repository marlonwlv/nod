/**
 * Labels e prazo na tarefa aberta (definido em 2026-11-10), no computador (o painel Propriedades) e no celular (logo
 * abaixo dos chips). Sutil: a label é um chip de contorno com um ponto da cor (nunca fundo chapado); o prazo é um campo
 * de data simples, com "Limpar". Adicionar label é um campo com a lista das do quadro (datalist): Enter aplica, e um nome
 * que não existe cria a label (como no Linear). Os toques voltam por data-act/data-form/data-campo para
 * web/lib/quadro-na-tela.ts, que manda o mesmo quadro.mudar_tarefa da conversa (labels, por_labels, tirar_labels, prazo_em).
 * Todo texto de fora passa por `esc`.
 */
import type { QuadroDto, TarefaDto } from "../../src/contracts/quadro.ts";
import type { CorLabel, LabelDto } from "../../src/contracts/quadro-labels.ts";
import { esc } from "../lib/escape.ts";
import { diaNoFuso, diasEntre, rotuloDoPrazo } from "../lib/filtros-de-campo.ts";

/** As nove cores da paleta (o ponto pega a tinta dos mascotes pelo CSS: `.qd-label-ponto[data-cor]`). */
const CORES: readonly CorLabel[] = ["cinza", "azul", "verde", "ambar", "laranja", "vermelho", "rosa", "violeta", "turquesa"];
const cor = (c: string): CorLabel => (CORES.includes(c as CorLabel) ? (c as CorLabel) : "cinza");

/** Um chip de label (só leitura): o ponto e o nome. O card e o filtro podem reusar. */
export function chipDeLabel(l: LabelDto, tirar?: { tarefaId: string }): string {
  const x = tirar ? `<button type="button" class="qd-label-x" data-act="label-tirar" data-id="${esc(tirar.tarefaId)}" data-label="${esc(l.id)}" aria-label="Tirar a label ${esc(l.nome)}">×</button>` : "";
  return `<li class="qd-label"><span class="qd-label-ponto" data-cor="${cor(l.cor)}" aria-hidden="true"></span><span class="qd-label-nome">${esc(l.nome)}</span>${x}</li>`;
}

/** As labels da tarefa (com ×) e o campo de adicionar (busca nas do quadro; nome novo cria). */
export function campoDeLabels(t: Pick<TarefaDto, "id" | "labels">, q: Pick<QuadroDto, "labels">, onde: "lado" | "cel"): string {
  const da = t.labels ?? [];
  const resto = (q.labels ?? []).filter((l) => !da.some((x) => x.id === l.id));
  const id = `qd-t-label-${onde}`;
  const chips = da.length ? `<ul class="qd-labels" aria-label="Labels">${da.map((l) => chipDeLabel(l, { tarefaId: t.id })).join("")}</ul>` : "";
  return `<div class="qd-labels-campo">${chips}` +
    `<form class="qd-label-form" data-form="label-por" data-id="${esc(t.id)}"><label class="qd-sr" for="${id}">Adicionar label</label>` +
    `<input id="${id}" class="qd-label-in" name="label" list="${id}-lista" maxlength="40" placeholder="${da.length ? "Mais uma label" : "Adicionar label"}" autocomplete="off" enterkeyhint="done">` +
    `<datalist id="${id}-lista">${resto.map((l) => `<option value="${esc(l.nome)}"></option>`).join("")}</datalist></form></div>`;
}

/**
 * Rodada 4 (tela 18b do Paper): o prazo na lateral é "14 nov  em 2 dias" (a data curta e quanto falta), não a data do
 * campo nativo. "hoje", "amanhã", "em N dias", "venceu ontem", "venceu há N dias"; o ano só fora do ano corrente.
 */
export function prazoDaLateral(prazoEm: string, agora: number, fuso: string): { data: string; falta: string; tom: "vencida" | "hoje" | "normal" } {
  const hoje = diaNoFuso(agora, fuso);
  const d = diasEntre(hoje, prazoEm);
  const mesmoAno = prazoEm.slice(0, 4) === hoje.slice(0, 4);
  const data = new Date(`${prazoEm}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "numeric", month: "short", ...(mesmoAno ? {} : { year: "numeric" }), timeZone: "UTC" }).replace(/\./g, "").replace(/ de /g, " ");
  const falta = d < -1 ? `venceu há ${-d} dias` : d === -1 ? "venceu ontem" : d === 0 ? "hoje" : d === 1 ? "amanhã" : `em ${d} dias`;
  return { data, falta, tom: d < 0 ? "vencida" : d === 0 ? "hoje" : "normal" };
}

/** O prazo da tarefa: o campo de data, como ele fica ("Hoje", "Vencida há 2 dias") e o Limpar. */
export function campoDePrazo(t: Pick<TarefaDto, "id" | "prazoEm">, o: { agora: number; fuso: string; onde: "lado" | "cel" }): string {
  const id = `qd-t-prazo-em-${o.onde}`;
  if (o.onde === "lado") {
    // Na lateral o texto é o do Paper; o campo de data fica por cima, transparente, e abre o calendário no clique (o
    // ícone do calendário do Chrome cobre o campo inteiro pelo CSS). O Limpar aparece no hover e no foco.
    const p = t.prazoEm ? prazoDaLateral(t.prazoEm, o.agora, o.fuso) : null;
    return `<div class="qd-prazo-t ta-prazo"><span class="ta-prazo-vista" aria-hidden="true">${p ? `<span class="ta-prazo-data">${esc(p.data)}</span><span class="qd-prazo-tom" data-tom="${p.tom}">${esc(p.falta)}</span>` : `<span class="ta-prazo-sem">Definir prazo</span>`}</span>` +
      `<label class="qd-sr" for="${id}">Prazo do card${p ? `: ${esc(p.data)}, ${esc(p.falta)}` : ""}</label>` +
      `<input type="date" id="${id}" class="qd-data ta-prazo-in" data-campo="prazo-tarefa" data-id="${esc(t.id)}" value="${esc(t.prazoEm ?? "")}">` +
      (p ? `<button type="button" class="qd-link qd-prazo-limpar" data-act="prazo-tarefa-limpar" data-id="${esc(t.id)}">Limpar</button>` : "") + `</div>`;
  }
  const r = t.prazoEm ? rotuloDoPrazo(t.prazoEm, o.agora, o.fuso) : null;
  return `<div class="qd-prazo-t"><label class="qd-sr" for="${id}">Prazo do card</label>` +
    `<input type="date" id="${id}" class="qd-data" data-campo="prazo-tarefa" data-id="${esc(t.id)}" value="${esc(t.prazoEm ?? "")}">` +
    (r ? `<span class="qd-prazo-tom" data-tom="${r.tom}">${esc(r.texto)}</span><button type="button" class="qd-link qd-prazo-limpar" data-act="prazo-tarefa-limpar" data-id="${esc(t.id)}">Limpar</button>` : "") +
    `</div>`;
}

/** As duas linhas no painel Propriedades do computador (dt/dd). */
export function propriedadesDeLabelEPrazo(t: TarefaDto, q: QuadroDto, o: { agora: number; fuso: string }): string {
  // P3 do Paper (04/12): a vazia fica na linha, apagada (a classe ta-vazia), e um clique edita.
  const vazia = (p: PropriedadeOpcional): string => (propriedadeVazia(t, p) ? ' class="ta-vazia"' : "");
  return `<dt>Labels</dt><dd${vazia("labels")}>${campoDeLabels(t, q, "lado")}</dd>` +
    `<dt><label for="qd-t-prazo-em-lado">Prazo</label></dt><dd${vazia("prazo")}>${campoDePrazo(t, { agora: o.agora, fuso: o.fuso, onde: "lado" })}</dd>`;
}

/* ---------- P3 do Paper (04/12): a propriedade vazia fica na linha, apagada; o Quadro é o seletor que move ---------- */

/** As propriedades que podem estar vazias (a linha fica, apagada: "Sem prioridade", "Adicionar label", "Definir prazo"). */
export type PropriedadeOpcional = "prioridade" | "labels" | "prazo";

/** A propriedade está vazia na tarefa (Prioridade "sem", nenhuma label, sem prazo). */
export function propriedadeVazia(t: Pick<TarefaDto, "prioridade" | "labels" | "prazoEm">, p: PropriedadeOpcional): boolean {
  if (p === "prioridade") return !t.prioridade || t.prioridade === "sem";
  if (p === "labels") return !(t.labels ?? []).length;
  return !t.prazoEm;
}

/** Um quadro para onde a tarefa pode ir (web/lib/quadro-dados.ts › destinosDaTarefa). */
export type DestinoDoSeletor = { id: string; quadro: string; bot: string; projeto: string | null };

const CHEVRON = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>';
const LUPA = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 13.5 13.5"/></svg>';
const CHECK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.3l3 3 6-6.6"/></svg>';

/** O texto que a busca do seletor compara (sem acento, minúsculo): o quadro, o bot e o projeto. */
export const textoDaBusca = (...partes: readonly (string | null | undefined)[]): string =>
  partes.filter(Boolean).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * P3 do Paper (04/12): a linha Quadro é o seletor ("Produto / Quadro NOD ⌄"); o clique abre a lista dos quadros da pessoa
 * agrupados por projeto, com o atual marcado e uma busca. Escolher um quadro é o mover (um clique numa lista que a pessoa
 * abriu: a ação é explícita, não uma troca de valor de select). Sem outro quadro, a linha é só o nome. Substitui o
 * "Mover para / Outro quadro… / Mover".
 */
export function campoDoQuadro(o: { tarefaId: string; atual: { quadro: string; bot: string; projeto: string | null; meta?: string | null }; destinos: readonly DestinoDoSeletor[]; aberto: boolean }): string {
  const rotulo = `${o.atual.projeto ? `${o.atual.projeto} / ` : ""}${o.atual.quadro}`;
  const meta = o.atual.meta ? ` · ${esc(o.atual.meta)}` : "";
  if (!o.destinos.length) return `<span class="ta-quadro-nome">${esc(rotulo)}${meta}</span>`;
  const bt = `<button type="button" class="ta-quadro-bt" id="ta-quadro-bt" data-act="quadro-mover" aria-haspopup="dialog" aria-expanded="${o.aberto}"${o.aberto ? ' aria-controls="ta-mover-pop"' : ""} aria-label="Quadro: ${esc(rotulo)}. Mover para outro quadro">` +
    `<span class="ta-quadro-txt">${esc(rotulo)}</span>${CHEVRON}</button>`;
  if (!o.aberto) return `<div class="ta-quadro-campo">${bt}</div>`;
  type Linha = DestinoDoSeletor & { atual?: boolean };
  const todos: Linha[] = [{ id: "", quadro: o.atual.quadro, bot: o.atual.bot, projeto: o.atual.projeto, atual: true }, ...o.destinos];
  const grupos = [...new Set(todos.map((d) => d.projeto ?? ""))].sort((a, b) => (a === "") === (b === "") ? a.localeCompare(b, "pt-BR") : a === "" ? 1 : -1);
  const linha = (d: Linha): string => d.atual
    ? `<div class="ta-mover-op ta-mover-atual" aria-current="true" data-busca="${esc(textoDaBusca(d.quadro, d.bot, d.projeto))}"><span class="ta-mover-q">${esc(d.quadro)}</span><span class="ta-mover-bot">${esc(d.bot)}</span><span class="ta-mover-ok">${CHECK}<span class="qd-sr">, quadro atual</span></span></div>`
    : `<button type="button" class="ta-mover-op" data-act="mover-quadro" data-id="${esc(o.tarefaId)}" data-destino="${esc(d.id)}" data-busca="${esc(textoDaBusca(d.quadro, d.bot, d.projeto))}"><span class="ta-mover-q">${esc(d.quadro)}</span><span class="ta-mover-bot">${esc(d.bot)}</span><span class="ta-mover-ok"></span></button>`;
  const lista = grupos.map((g) => `<div class="ta-mover-grupo" role="group" aria-label="${esc(g || "Sem projeto")}"><p class="ta-mover-g" aria-hidden="true">${esc(g || "Sem projeto")}</p>${todos.filter((d) => (d.projeto ?? "") === g).sort((a, b) => a.quadro.localeCompare(b.quadro, "pt-BR")).map(linha).join("")}</div>`).join("");
  return `<div class="ta-quadro-campo">${bt}<div class="ta-mover-pop" id="ta-mover-pop" role="dialog" aria-label="Mover para outro quadro">` +
    `<label class="ta-mover-busca">${LUPA}<span class="qd-sr">Buscar quadro</span><input type="search" class="ta-mover-in" data-campo="mover-busca" placeholder="Mover para outro quadro…" autocomplete="off" spellcheck="false"></label>` +
    `<div class="ta-mover-lista">${lista}<p class="ta-mover-nada" hidden>Nenhum quadro com esse nome</p></div>` +
    `<p class="ta-mover-nota">Muda só de lugar: ninguém é acionado e o código antigo continua abrindo.</p></div></div>`;
}

/** No celular: uma seção curta abaixo dos chips (os alvos têm 44 px pelo CSS do celular). */
export function secaoDeLabelEPrazoCelular(t: TarefaDto, q: QuadroDto, o: { agora: number; fuso: string }): string {
  return `<section class="qd-t-campos" aria-label="Labels e prazo">${campoDeLabels(t, q, "cel")}${campoDePrazo(t, { ...o, onde: "cel" })}</section>`;
}
