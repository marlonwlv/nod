/**
 * P5 do Paper (07/12, "Propriedades: seletores com busca, calendário e pílulas"): cada linha das propriedades da tarefa
 * aberta é um botão que abre o mesmo popover do nod (o do "Mover para outro quadro", P3). Busca com o foco, atual com ✓
 * à direita, teclado do começo ao fim (web/lib/seletores-na-tela.ts) e a escolha é o mesmo mudar_tarefa de antes (lote
 * com Desfazer). Status por grupo com "↳ quem recebe" na coluna com passagem; Responsável com os bots (e "Sem
 * responsável"); Prioridade sem busca; Labels marca várias sem fechar e cria pela busca, com a cor; Prazo com atalhos,
 * texto livre ("sexta", "15/12") e o calendário do nod. Só o computador: o celular segue com as folhas dele.
 * HTML puro; todo texto de fora passa por `esc`.
 */
import type { ColunaDto, TarefaDto } from "../../src/contracts/quadro.ts";
import type { CorLabel, LabelDto } from "../../src/contracts/quadro-labels.ts";
import type { Prioridade } from "../../src/contracts/quadro-opcoes.ts";
import { iconeDaColuna } from "../lib/colunas.ts";
import { atalhosDoPrazo, dataLonga, LETRAS_DA_SEMANA, nomeDoMes, prazoFalado, semanasDoMes } from "../lib/data-falada.ts";
import { esc } from "../lib/escape.ts";
import { NOME_DA_PRIORIDADE, PRIORIDADES, prioridadeDe } from "../lib/opcoes-do-quadro.ts";
import { NOME_DO_STATUS, type Status } from "../lib/quadro.ts";
import { textoDaBusca } from "./campos-da-tarefa.ts";
import { iconeDaPrioridade } from "./opcoes-quadro.ts";
import { ICONE_DO_STATUS, type Html } from "./quadro.ts";

/** As linhas que abrem um seletor (o Quadro tem o dele, campos-da-tarefa.ts › campoDoQuadro). */
export type SeletorDaTarefa = "status" | "agente" | "prioridade" | "labels" | "prazo";
/** O seletor aberto: qual, a busca digitada, o mês do calendário (AAAA-MM), a cor escolhida para a label nova e a ordem das labels de quando abriu. */
export type SeletorAberto = { qual: SeletorDaTarefa; busca: string; mes: string | null; cor: CorLabel | null; ordem: readonly string[] | null };

/** A paleta das labels (src/contracts/quadro-labels.ts › CORES_LABEL; a web só importa tipos de lá). */
export const CORES_DA_LABEL: readonly CorLabel[] = ["cinza", "azul", "verde", "ambar", "laranja", "vermelho", "rosa", "violeta", "turquesa"];

/**
 * A cor de partida da label nova: a mesma que o servidor dá à label criada sem cor (src/domain/quadro-labels.ts ›
 * corPadraoDaLabel; a web não importa o domínio, ADR-018). O teste confere que as duas não se separam.
 */
export function corPadraoDaLabel(nome: string): CorLabel {
  const cores = CORES_DA_LABEL.filter((c) => c !== "cinza");
  let h = 0;
  for (const ch of nome.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR")) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return cores[h % cores.length]!;
}
const NOME_DA_COR: Readonly<Record<CorLabel, string>> = { cinza: "cinza", azul: "azul", verde: "verde", ambar: "âmbar", laranja: "laranja", vermelho: "vermelho", rosa: "rosa", violeta: "violeta", turquesa: "turquesa" };

const LUPA = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 13.5 13.5"/></svg>';
const CHECK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.3l3 3 6-6.6"/></svg>';
const MAIS = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
const XIS = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5"/></svg>';
const CALENDARIO = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/></svg>';
const ETIQUETA = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5v4l6 6 5-5-6-6h-4a1 1 0 0 0-1 1z"/><circle cx="5.5" cy="5.5" r=".8" fill="currentColor"/></svg>';
const NINGUEM = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2 2" aria-hidden="true"><circle cx="8" cy="8" r="6.5"/></svg>';
const SETA_ESQ = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4L6 8l4 4"/></svg>';
const SETA_DIR = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';

/** O ícone da coluna (a forma diz o grupo; a coluna da pessoa em cinza), como no quadro. */
export function iconeDoStatus(c: Pick<ColunaDto, "id" | "grupo" | "daPessoa">): Html {
  const ic = ICONE_DO_STATUS[iconeDaColuna(c)];
  return (c.daPessoa ? ic.replace('class="qd-ic qd-st ', 'class="qd-ic qd-st qd-st-pessoa ') : ic) as Html;
}

const NOME_DO_GRUPO: Readonly<Record<string, string>> = { nao_iniciado: "Não iniciado", iniciado: "Andamento", feito: "Feito", fechado: "Fechado" };

/** O id do popover e o rótulo de cada seletor. */
const ROTULO: Readonly<Record<SeletorDaTarefa, string>> = { status: "Status", agente: "Responsável", prioridade: "Prioridade", labels: "Labels", prazo: "Prazo" };
const BUSCA: Readonly<Record<SeletorDaTarefa, string>> = { status: "Mudar status…", agente: "Passar para…", prioridade: "", labels: "Buscar ou criar label…", prazo: "Digite: sexta, 15/12, em 3 dias…" };

/** O botão da linha (o valor é o botão: sem seta, o fundo suave no hover). */
function gatilho(qual: SeletorDaTarefa, aberto: boolean, conteudo: string, rotulo: string, vazio = false): string {
  return `<button type="button" class="ta-sel-bt${vazio ? " ta-sel-vazio" : ""}" id="ta-sel-${qual}" data-act="sel-abrir" data-sel="${qual}" aria-haspopup="dialog" aria-expanded="${aberto}"${aberto ? ' aria-controls="ta-sel-pop"' : ""} aria-label="${esc(rotulo)}">${conteudo}</button>`;
}

/** A busca do topo do popover (o combobox: o destaque é o aria-activedescendant, seletores-na-tela.ts). */
function busca(qual: SeletorDaTarefa, valor: string, extra = ""): string {
  return `<label class="ta-sel-busca">${qual === "prazo" ? CALENDARIO : LUPA}<span class="qd-sr">${esc(BUSCA[qual])}</span>` +
    `<input type="text" class="ta-sel-in" id="ta-sel-busca" data-campo="sel-busca" data-sel="${qual}" role="combobox" aria-expanded="true" aria-controls="ta-sel-lista" aria-autocomplete="list" placeholder="${esc(BUSCA[qual])}" value="${esc(valor)}" autocomplete="off" spellcheck="false"${extra}></label>`;
}

type Op = { valor: string; nome: string; icone?: string; dir?: string; atual: boolean; busca?: string; classe?: string; titulo?: string };

/** Uma opção (role=option num botão: o clique escolhe; o ✓ à direita no atual). */
function opcao(qual: SeletorDaTarefa, tarefaId: string, o: Op): string {
  return `<button type="button" role="option" class="ta-sel-op${o.classe ? ` ${o.classe}` : ""}" id="ta-sel-op-${qual}-${esc(o.valor || "nada")}" data-act="sel-escolher" data-sel="${qual}" data-id="${esc(tarefaId)}" data-valor="${esc(o.valor)}" data-busca="${esc(o.busca ?? textoDaBusca(o.nome))}" aria-selected="${o.atual}"${o.titulo ? ` title="${esc(o.titulo)}"` : ""}>` +
    `${o.icone ? `<span class="ta-sel-ic">${o.icone}</span>` : ""}<span class="ta-sel-nome">${esc(o.nome)}</span>${o.dir ? `<span class="ta-sel-dir">${o.dir}</span>` : ""}<span class="ta-sel-ok">${o.atual ? CHECK : ""}</span></button>`;
}

function grupo(nome: string, ops: string): string {
  return `<div class="ta-sel-grupo" role="group" aria-label="${esc(nome)}"><p class="ta-sel-g" aria-hidden="true">${esc(nome)}</p>${ops}</div>`;
}

/** O popover: a busca (menos na Prioridade), a lista, o "nada" e a nota do pé. */
function popover(qual: SeletorDaTarefa, o: { busca: string; lista: string; nota?: string; multi?: boolean; extra?: string; antes?: string; depois?: string; dataHoje?: string }): string {
  const temBusca = qual !== "prioridade";
  return `<div class="ta-sel-pop ta-sel-pop-${qual}" id="ta-sel-pop" role="dialog" aria-label="${esc(ROTULO[qual])}" data-sel="${qual}"${o.dataHoje ? ` data-hoje="${o.dataHoje}"` : ""}>` +
    `${temBusca ? busca(qual, o.busca, o.extra ?? "") : ""}${o.antes ?? ""}` +
    `<div class="ta-sel-lista" id="ta-sel-lista" role="listbox" aria-label="${esc(ROTULO[qual])}"${o.multi ? ' aria-multiselectable="true"' : ""}>${o.lista}</div>` +
    `<p class="ta-sel-nada" role="status" hidden></p>${o.depois ?? ""}${o.nota ? `<p class="ta-sel-nota">${o.nota}</p>` : ""}</div>`;
}

/* ---------- Status ---------- */

export function seletorDeStatus(t: Pick<TarefaDto, "id" | "status">, colunas: readonly ColunaDto[], aberto: SeletorAberto | null): string {
  const cs = colunas;
  const atual = cs.find((c) => c.id === t.status);
  const nome = atual?.nome ?? NOME_DO_STATUS[t.status as Status] ?? t.status;
  const ic = atual ? iconeDoStatus(atual) : ICONE_DO_STATUS[(t.status as Status) in ICONE_DO_STATUS ? (t.status as Status) : "afazer"];
  const bt = gatilho("status", !!aberto, `<span class="ta-sel-ic">${ic}</span><span class="ta-sel-txt">${esc(nome)}</span>`, `Status: ${nome}`);
  if (!aberto) return `<div class="ta-sel">${bt}</div>`;
  const grupos = ["nao_iniciado", "iniciado", "feito", "fechado"].map((g) => {
    const ops = cs.filter((c) => c.grupo === g).map((c) => opcao("status", t.id, {
      valor: c.id, nome: c.nome, icone: iconeDoStatus(c), atual: c.id === t.status,
      // ADR-142: a coluna com passagem diz quem recebe a tarefa ao entrar ("↳ Gil").
      ...(c.responsavelNome ? { dir: `<span class="ta-sel-passa" title="${esc(`${c.responsavelNome} recebe a tarefa ao entrar em ${c.nome}`)}">↳ ${esc(c.responsavelNome)}</span>` } : {}),
    })).join("");
    return ops ? grupo(NOME_DO_GRUPO[g] ?? g, ops) : "";
  }).join("");
  const passa = cs.some((c) => c.responsavelNome);
  return `<div class="ta-sel">${bt}${popover("status", { busca: aberto.busca, lista: grupos, ...(passa ? { nota: "↳ quem recebe a tarefa ao entrar na coluna." } : {}) })}</div>`;
}

/* ---------- Responsável ---------- */

export type BotDoSeletor = { id: string; nome: string; avatar: Html | null; trabalhando: boolean };

export function seletorDeResponsavel(t: Pick<TarefaDto, "id" | "agenteId" | "agenteNome">, bots: readonly BotDoSeletor[], aberto: SeletorAberto | null): string {
  const resp = t.agenteId ? bots.find((b) => b.id === t.agenteId) ?? { id: t.agenteId, nome: t.agenteNome ?? "Outro bot", avatar: null, trabalhando: false } : null;
  const bt = resp
    ? gatilho("agente", !!aberto, `${resp.avatar ? `<span class="ta-sel-ic ta-sel-av" aria-hidden="true">${resp.avatar}</span>` : ""}<span class="ta-sel-txt">${esc(resp.nome)}</span>`, `Responsável: ${resp.nome}`)
    : gatilho("agente", !!aberto, `<span class="ta-sel-ic">${NINGUEM}</span><span class="ta-sel-txt">Sem responsável</span>`, "Responsável: sem responsável", true);
  if (!aberto) return `<div class="ta-sel">${bt}</div>`;
  const lista = [...bots, ...(resp && !bots.some((b) => b.id === resp.id) ? [resp] : [])];
  const ops = opcao("agente", t.id, { valor: "", nome: "Sem responsável", icone: NINGUEM, atual: !t.agenteId, busca: "sem responsavel ninguem", classe: "ta-sel-ninguem" }) +
    grupo("Bots", lista.map((b) => opcao("agente", t.id, {
      valor: b.id, nome: b.nome, ...(b.avatar ? { icone: `<span class="ta-sel-av" aria-hidden="true">${b.avatar}</span>` } : {}), atual: b.id === t.agenteId,
      ...(b.trabalhando ? { dir: `<span class="ta-sel-trab" title="Trabalhando numa tarefa deste quadro"><i aria-hidden="true"></i>trabalhando</span>` } : {}),
    })).join(""));
  return `<div class="ta-sel">${bt}${popover("agente", { busca: aberto.busca, lista: ops })}</div>`;
}

/* ---------- Prioridade ---------- */

export function seletorDePrioridade(t: Pick<TarefaDto, "id" | "prioridade">, aberto: SeletorAberto | null): string {
  const p = prioridadeDe(t);
  const nome = NOME_DA_PRIORIDADE[p];
  const bt = gatilho("prioridade", !!aberto, `<span class="ta-sel-ic">${iconeDaPrioridade(p, false)}</span><span class="ta-sel-txt">${esc(nome)}</span>`, `Prioridade: ${nome}`, p === "sem");
  if (!aberto) return `<div class="ta-sel">${bt}</div>`;
  const ops = PRIORIDADES.map((x: Prioridade) => opcao("prioridade", t.id, { valor: x, nome: NOME_DA_PRIORIDADE[x], icone: iconeDaPrioridade(x, false), atual: x === p, ...(x === "sem" ? { classe: "ta-sel-ninguem" } : {}) })).join("");
  return `<div class="ta-sel">${bt}${popover("prioridade", { busca: "", lista: ops })}</div>`;
}

/* ---------- Labels ---------- */

/** A pílula da label na linha: o ponto, o nome e o × que tira sem abrir nada. */
function pilula(l: LabelDto, tarefaId: string): string {
  return `<li class="ta-pil"><span class="qd-label-ponto" data-cor="${esc(l.cor)}" aria-hidden="true"></span><span class="ta-pil-nome">${esc(l.nome)}</span>` +
    `<button type="button" class="ta-pil-x" data-act="label-tirar" data-id="${esc(tarefaId)}" data-label="${esc(l.id)}" aria-label="Tirar a label ${esc(l.nome)}">${XIS}</button></li>`;
}

/** A ordem das labels quando o seletor abre: as marcadas primeiro (e não pulam de lugar enquanto ele fica aberto). */
export function ordemDasLabels(t: Pick<TarefaDto, "labels">, catalogo: readonly LabelDto[]): string[] {
  const marcadas = new Set((t.labels ?? []).map((l) => l.id));
  const porNome = (a: LabelDto, b: LabelDto): number => a.nome.localeCompare(b.nome, "pt-BR");
  return [...catalogo.filter((l) => marcadas.has(l.id)).sort(porNome), ...catalogo.filter((l) => !marcadas.has(l.id)).sort(porNome)].map((l) => l.id);
}

export function seletorDeLabels(t: Pick<TarefaDto, "id" | "labels">, catalogo: readonly LabelDto[], aberto: SeletorAberto | null): string {
  const da = t.labels ?? [];
  const nomes = da.map((l) => l.nome).join(", ");
  // A linha: as pílulas (o × tira) e o + (ou "Adicionar label" vazio), que abre o seletor; o clique no resto da linha também.
  // A área das pílulas tem o data-act (o clique fora do × abre); o popover fica fora dela (o clique nele não fecha).
  const linha = da.length
    ? `<div class="ta-sel ta-sel-com-pils"><div class="ta-sel-labels${aberto ? " ta-sel-aberta" : ""}" data-act="sel-abrir" data-sel="labels"><ul class="ta-pils" aria-label="Labels">${da.map((l) => pilula(l, t.id)).join("")}</ul>` +
      gatilho("labels", !!aberto, MAIS, `Labels: ${nomes}. Mudar labels`).replace('class="ta-sel-bt"', 'class="ta-sel-bt ta-sel-mais"') + `</div>`
    : `<div class="ta-sel">${gatilho("labels", !!aberto, `<span class="ta-sel-ic">${ETIQUETA}</span><span class="ta-sel-txt">Adicionar label</span>`, "Labels: nenhuma. Adicionar label", true)}`;
  if (!aberto) return `${linha}</div>`;
  const marcadas = new Set(da.map((l) => l.id));
  const ordem = aberto.ordem ?? ordemDasLabels(t, catalogo);
  const porId = new Map(catalogo.map((l) => [l.id, l]));
  const lista = [...ordem.flatMap((id) => (porId.has(id) ? [porId.get(id)!] : [])), ...catalogo.filter((l) => !ordem.includes(l.id))];
  const ops = lista.map((l) => opcao("labels", t.id, { valor: l.id, nome: l.nome, icone: `<span class="qd-label-ponto" data-cor="${esc(l.cor)}" aria-hidden="true"></span>`, atual: marcadas.has(l.id) })).join("");
  // Criar pela busca: a linha "+ Criar label "x"" e as 9 cores (a cor de partida é a fixa pelo nome, a mesma do servidor).
  const nome = aberto.busca.trim();
  const existe = catalogo.some((l) => textoDaBusca(l.nome) === textoDaBusca(nome));
  const cor = aberto.cor ?? (nome ? corPadraoDaLabel(nome) : "azul");
  const mostrar = !!nome && !existe;
  const criar = `<button type="button" class="ta-sel-op ta-sel-criar" id="ta-sel-op-labels-criar" data-act="sel-criar-label" data-id="${esc(t.id)}" data-nome="${esc(nome)}" data-cor="${cor}" data-escolhida="${aberto.cor ? "1" : ""}"${mostrar ? "" : " hidden"}>` +
    `<span class="ta-sel-ic">${MAIS}</span><span class="ta-sel-nome">Criar label <b class="ta-sel-criar-nome">“${esc(nome)}”</b></span><span class="ta-sel-ok"></span></button>` +
    `<div class="ta-sel-cores" role="radiogroup" aria-label="Cor da label nova"${mostrar ? "" : " hidden"}>${CORES_DA_LABEL.map((c) => `<button type="button" role="radio" class="ta-sel-cor" data-act="sel-cor" data-cor="${c}" aria-checked="${c === cor}" aria-label="${NOME_DA_COR[c]}" title="${NOME_DA_COR[c]}"><span class="qd-label-ponto" data-cor="${c}" aria-hidden="true"></span></button>`).join("")}</div>`;
  return `${linha}${popover("labels", { busca: aberto.busca, lista: ops + criar, multi: true, nota: "Clique marca e desmarca sem fechar." })}</div>`;
}

/* ---------- Prazo ---------- */

export function seletorDePrazo(t: Pick<TarefaDto, "id" | "prazoEm">, hoje: string, aberto: SeletorAberto | null): string {
  const p = t.prazoEm ? prazoFalado(t.prazoEm, hoje) : null;
  const bt = p
    ? gatilho("prazo", !!aberto, `<span class="ta-sel-ic">${CALENDARIO}</span><span class="ta-sel-txt">${esc(p.texto)}</span>`, `Prazo: ${p.texto}${p.tom === "vencida" ? ", vencido" : ""}`).replace('class="ta-sel-bt"', `class="ta-sel-bt ta-prazo-${p.tom}"`)
    : gatilho("prazo", !!aberto, `<span class="ta-sel-ic">${CALENDARIO}</span><span class="ta-sel-txt">Definir prazo</span>`, "Prazo: sem prazo. Definir prazo", true);
  if (!aberto) return `<div class="ta-sel">${bt}</div>`;
  // O texto digitado vira uma data ao vivo no primeiro item (seletores-na-tela.ts); os atalhos, embaixo.
  const falada = `<button type="button" role="option" class="ta-sel-op ta-sel-falada" id="ta-sel-op-prazo-falada" data-act="sel-escolher" data-sel="prazo" data-id="${esc(t.id)}" data-valor="" aria-selected="false" hidden><span class="ta-sel-nome"></span><span class="ta-sel-dir"></span><span class="ta-sel-ok"></span></button>`;
  const atalhos = atalhosDoPrazo(hoje).map((a) => opcao("prazo", t.id, { valor: a.data, nome: a.nome, dir: esc(a.dica), atual: a.data === t.prazoEm, busca: textoDaBusca(a.nome), titulo: dataLonga(a.data) })).join("");
  const mes = aberto.mes ?? (t.prazoEm ?? hoje).slice(0, 7);
  const cab = `<div class="ta-cal-cab"><p class="ta-cal-mes" id="ta-cal-mes" aria-live="polite">${esc(nomeDoMes(mes))}</p>` +
    `<button type="button" class="ta-cal-nav" data-act="sel-mes" data-delta="-1" aria-label="Mês anterior">${SETA_ESQ}</button><button type="button" class="ta-cal-nav" data-act="sel-mes" data-delta="1" aria-label="Próximo mês">${SETA_DIR}</button></div>`;
  const letras = `<div class="ta-cal-sem" aria-hidden="true">${LETRAS_DA_SEMANA.map((l) => `<span>${l.letra}</span>`).join("")}</div>`;
  const dias = semanasDoMes(mes).map((s) => `<div class="ta-cal-linha" role="row">${s.map((d) => {
    const cl = ["ta-cal-dia", d.doMes ? "" : "ta-cal-fora", d.data === hoje ? "ta-cal-hoje" : "", d.data === t.prazoEm ? "ta-cal-escolhido" : ""].filter(Boolean).join(" ");
    return `<button type="button" role="gridcell" class="${cl}" data-act="sel-escolher" data-sel="prazo" data-id="${esc(t.id)}" data-valor="${d.data}" aria-label="${esc(dataLonga(d.data))}${d.data === hoje ? ", hoje" : ""}" aria-pressed="${d.data === t.prazoEm}">${Number(d.data.slice(8))}</button>`;
  }).join("")}</div>`).join("");
  const cal = `<div class="ta-cal" role="group" aria-labelledby="ta-cal-mes">${cab}${letras}<div role="grid" aria-labelledby="ta-cal-mes">${dias}</div></div>`;
  const tirar = t.prazoEm ? `<button type="button" class="ta-sel-op ta-sel-tirar" data-act="sel-escolher" data-sel="prazo" data-id="${esc(t.id)}" data-valor=""><span class="ta-sel-ic">${XIS}</span><span class="ta-sel-nome">Tirar prazo</span><span class="ta-sel-ok"></span></button>` : "";
  return `<div class="ta-sel">${bt}${popover("prazo", { busca: aberto.busca, lista: falada + atalhos, depois: cal + tirar, dataHoje: hoje })}</div>`;
}
