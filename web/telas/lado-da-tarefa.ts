/**
 * A lateral da tarefa aberta e o chip do topo, como a issue do Multica (definido em 2026-11-10). Uma fonte só para o
 * "está trabalhando" do topo e o Registro de execução: os runs da tarefa (RunDaTarefa, lidos com os comentários).
 * Custo e tokens só quando o nod registrou (os gastos do turno); sem eles, só a duração. HTML puro, texto de fora por `esc`.
 */
import type { ComentarioDto, TarefaDto } from "../../src/contracts/quadro.ts";
import type { RunDaTarefa } from "../../src/contracts/quadro-comentarios.ts";
import { NOME_DA_ORIGEM, palavraDoRun, rotuloCompletoDoRun, rotuloDaSituacao, situacaoDoRun, type MotivoDaFila } from "../lib/estado-do-trabalho.ts";
import { fraseDaEspera } from "../lib/quadro-dados.ts";
import { esc } from "../lib/escape.ts";
import { resumoRecolhivel } from "../lib/icones.ts";
import { duracao, entregasDe, gasto, tempoDoRun, tempoRelativo, trecho } from "./linha-do-tempo.ts";
import type { AgenteDoQuadro } from "./quadro-real.ts";
import { anel } from "./quadro.ts";
import type { AnexoDaTarefa } from "../../src/contracts/anexo.ts";
import { corpoDasEntregas } from "./entregas-da-tarefa.ts";
import { linhasDasEntregas, versoesDasEntregas } from "./tarefa-aberta-extras.ts";

const SINO = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3z"/><path d="M6.5 13.5a1.6 1.6 0 0 0 3 0"/></svg>';
const vivo = (r: RunDaTarefa): boolean => r.estado === "fila" || r.estado === "rodando";
const quem = (r: RunDaTarefa, agente: AgenteDoQuadro): NonNullable<ReturnType<AgenteDoQuadro>> => agente(r.agenteId) ?? { avatar: anel((r.agenteNome ?? "?").slice(0, 1), r.agenteNome ?? "Bot", false), nome: r.agenteNome ?? "Bot" };
const NOME_DO_ESTADO: Readonly<Record<RunDaTarefa["estado"], string>> = { fila: "na fila", rodando: "trabalhando", concluido: "concluído", falhou: "falhou", cancelado: "cancelado" };

/** O rótulo do run: o da fonte única enquanto vive; o nome do fim depois. */
export function rotuloDoRun(r: Pick<RunDaTarefa, "estado" | "esperando">, motivoFila: MotivoDaFila | null = null): string {
  const s = situacaoDoRun(r);
  return s ? rotuloDaSituacao(s, { motivoFila }) : NOME_DO_ESTADO[r.estado];
}

/**
 * O chip do topo, como o do Multica: "Ada está trabalhando" (com o pulso), "Ada está na fila", "Ada está esperando", ou "N
 * agentes ativos". O clique abre um popover com uma linha por run vivo: o estado, "ir até o run" e Parar (com confirmação).
 */
export function chipTrabalhando(runs: readonly RunDaTarefa[], agente: AgenteDoQuadro, o: { aberto?: boolean; parando?: string | null; agora?: number } = {}): string {
  const vivos = runs.filter(vivo);
  if (!vivos.length) return "";
  const agora = o.agora ?? Date.now();
  const ids = [...new Set(vivos.map((r) => r.agenteId))];
  const pessoas = ids.map((id) => quem(vivos.find((r) => r.agenteId === id)!, agente));
  const trabalhando = vivos.some((r) => situacaoDoRun(r) === "trabalhando");
  const so = (s: string) => vivos.every((r) => situacaoDoRun(r) === s);
  const estado = trabalhando ? "trabalhando" : so("fila") ? "na fila" : so("esperando") ? "esperando" : "ativo";
  // Rodada 4 (tela 18b do Paper): o mascote em órbita (o estado "trabalhando") quando há, não o de repouso.
  const pilha = pessoas.slice(0, 3).map((p) => `<span class="ta-pilha-av">${trabalhando ? p.trabalhando ?? p.avatar : p.avatar}</span>`).join("");
  const frase = pessoas.length === 1 ? `${pessoas[0]!.nome} está ${estado}` : `${pessoas.length} agentes ${trabalhando ? "trabalhando" : "ativos"}`;
  const linhas = vivos.map((r) => {
    const p = quem(r, agente);
    const parar = o.parando === r.turnoId
      ? `<button type="button" class="qd-link ta-com-ac-perigo" data-act="run-parar" data-turno="${esc(r.turnoId)}">Confirmar parar</button>`
      : `<button type="button" class="qd-link" data-act="run-parar" data-turno="${esc(r.turnoId)}">Parar</button>`;
    return `<li class="ta-pop-l"><span class="ta-reg-av" aria-hidden="true">${p.avatar}</span><span class="ta-pop-txt"><b>${esc(p.nome)}</b> <span class="ta-reg-meta">${esc(rotuloCompletoDoRun(r, agora))}</span></span>` +
      `<span class="ta-pop-ac"><button type="button" class="qd-link" data-act="run-ir" data-turno="${esc(r.turnoId)}">ir até o run</button><span aria-hidden="true"> · </span>${parar}</span></li>`;
  }).join("");
  const pop = o.aberto ? `<div class="ta-pop" role="dialog" aria-label="Runs ativos"><ul class="ta-pop-lista">${linhas}</ul><button type="button" class="qd-link ta-lado-mais" data-act="runs-abrir">Runs no tempo</button></div>` : "";
  return `<span class="ta-chip-topo"><button type="button" class="ta-trabalhando" data-estado="${trabalhando ? "trabalhando" : "parado"}" data-act="chip-runs" aria-expanded="${!!o.aberto}" aria-haspopup="dialog">` +
    `<span class="ta-pilha" aria-hidden="true">${pilha}</span><span class="ta-trabalhando-txt">${esc(frase)}</span>${trabalhando ? '<span class="ta-pulso" aria-hidden="true"></span>' : ""}</button>${pop}</span>`;
}

/**
 * Um chip único de espera no topo (definido em 2026-11-10, o wakeup do Multica): você ("Esperando você responder", leva à
 * pergunta), a CI ou a hora marcada (leva ao run que espera). A mesma frase do card (fraseDaEspera).
 */
export function chipDaEspera(t: Pick<TarefaDto, "esperaPessoa" | "decide" | "estadoLinha">, runs: readonly RunDaTarefa[], agora: number): string {
  const f = fraseDaEspera(t, agora);
  if (!f) return "";
  // 2026-12-04: o sino do DS (traço 1.4), não o emoji.
  if (f.voce) return `<button type="button" class="ta-espera" data-act="ir-pergunta">${SINO}<span>${esc(f.texto)}</span></button>`;
  const r = [...runs].reverse().find((x) => x.esperando);
  return `<button type="button" class="ta-espera ta-espera-bot"${r ? ` data-act="run-ir" data-turno="${esc(r.turnoId)}"` : ""}>${SINO}<span>${esc(f.texto)}</span></button>`;
}

/** O gatilho da linha do Registro: "pelo comentário “…”", "pelo Repetir", "por nova tentativa". */
function gatilhoDoRun(r: RunDaTarefa, comentarios: readonly ComentarioDto[]): string {
  if (r.origem === "comentario" || (!r.origem && r.comentarioId)) {
    const c = comentarios.find((x) => x.id === r.comentarioId);
    const n = r.comentariosJuntos?.length ?? 0;
    return c ? `“${trecho(c.texto, c.texto.length)}”${n >= 2 ? ` · inclui ${n} comentários` : ""}` : "comentário";
  }
  return r.origem ? NOME_DA_ORIGEM[r.origem] : "";
}

function linhaDoRun(r: RunDaTarefa, agente: AgenteDoQuadro, agora: number, motivoFila: MotivoDaFila | null = null, comentarios: readonly ComentarioDto[] = [], acoes = false): string {
  const p = quem(r, agente);
  const g = gasto(r);
  const s = situacaoDoRun(r);
  const t = r.estado === "fila" || s === "esperando" ? "" : s === "trabalhando" ? `<span class="ta-run-tempo" data-run-desde="${r.comecouEm ?? r.criadoEm}">${esc(duracao(agora - (r.comecouEm ?? r.criadoEm)))}</span>` : esc(duracao(tempoDoRun(r, agora)));
  const motivo = r.estado === "falhou" && r.motivo ? trecho(r.motivo, r.motivo.length) : "";
  const rot = r.motivoFila === undefined && motivoFila ? rotuloDoRun(r, motivoFila) : rotuloCompletoDoRun(r, agora);
  const gat = gatilhoDoRun(r, comentarios);
  const bts = acoes ? `<span class="ta-reg-ac">${vivo(r) ? `<button type="button" class="qd-link" data-act="run-parar" data-turno="${esc(r.turnoId)}">Parar</button>` : `<button type="button" class="qd-link" data-act="run-repetir" data-turno="${esc(r.turnoId)}">Repetir</button>`}</span>` : "";
  const detalhe = gat || motivo ? `<details class="ds-recolhivel ta-reg-detalhe" data-run="${esc(r.turnoId)}"><summary>${resumoRecolhivel("Detalhes da execução")}</summary><div>${gat ? `<p>${esc(gat)}</p>` : ""}${motivo ? `<p>${esc(motivo)}</p>` : ""}</div></details>` : "";
  return `<li class="ta-reg" data-estado="${r.estado}"><span class="ta-reg-av" aria-hidden="true">${r.estado === "rodando" ? p.trabalhando ?? p.avatar : p.avatar}</span><div class="ta-reg-txt"><span class="ta-reg-nome">${esc(p.nome)}</span>` +
    `<span class="ta-reg-meta">${[esc(rot), t, esc(g)].filter(Boolean).join(" · ")}</span>${detalhe}</div>` +
    `<time class="ta-reg-hora" datetime="${new Date(r.criadoEm).toISOString()}" title="${esc(new Date(r.criadoEm).toLocaleString("pt-BR"))}">${esc(tempoRelativo(r.criadoEm, agora))}</time>${bts}</li>`;
}

/**
 * O Registro de execução, o lugar único dos runs (o bloco antigo "Execuções" saiu daqui: Repetir, Parar e o "Volto
 * quando…" estão no bloco do run e no chip): o que roda agora e os 4 mais novos, com o gatilho de cada linha, a duração e,
 * se o nod registrou, custo e tokens; "Runs no tempo" abre o diálogo. `trabalho` fica só para quem ainda o passa.
 */
export function registroDeExecucao(o: { runs: readonly RunDaTarefa[]; agente: AgenteDoQuadro; agora: number; trabalho?: string; aberto: boolean; motivoFila?: MotivoDaFila | null; comentarios?: readonly ComentarioDto[]; /** 2026-12-04: o resumo do recolhido ("3 · rodando"). */ resumo?: string }): string {
  const vivos = o.runs.filter(vivo).reverse();
  const recentes = o.runs.filter((r) => !vivo(r)).reverse().slice(0, 4);
  const semCusto = o.runs.length > 0 && o.runs.every((r) => r.custoUsd === null && r.tokens === null);
  const lista = vivos.length || recentes.length
    ? `<ul class="ta-regs">${[...vivos, ...recentes].map((r, i) => linhaDoRun(r, o.agente, o.agora, o.motivoFila ?? null, o.comentarios ?? [], vivo(r) || i === vivos.length)).join("")}</ul>` : `<p class="qd-lado-vazio">Nenhum run ainda</p>`;
  const nota = semCusto ? `<p class="ta-lado-nota">Sem custo registrado nestes runs: só a duração.</p>` : "";
  const todos = o.runs.length ? `<button type="button" class="qd-link ta-lado-mais" data-act="runs-abrir" aria-haspopup="dialog">Ver todas as execuções (${o.runs.length})</button>` : "";
  return secao("Registro de execução", "reg", o.aberto, `${lista}${todos}${nota}${o.trabalho ? `<div class="ta-reg-trab">${o.trabalho}</div>` : ""}`, o.runs.length || null, o.aberto ? undefined : o.resumo);
}

/**
 * As Entregas: os arquivos que o bot entregou no card (guardados pelo nod: player, miniatura, prévia e download; XUM-40) e
 * os links que os comentários do agente deixaram (o PR). Sem `arquivos`/`url`, só os links (como antes).
 */
export function entregas(o: { comentarios: readonly ComentarioDto[]; todas: boolean; aberto: boolean; arquivos?: readonly AnexoDaTarefa[]; url?: (id: string) => string; tarefaId?: string; /** T6 do Paper: o arquivo com a lista de versões aberta. */ versoesDe?: string | null; /** XUM-85: o vídeo que toca na lateral. */ tocando?: string | null }): string {
  const links = entregasDe(o.comentarios);
  const arquivos = o.url ? o.arquivos ?? [] : [];
  // 2026-12-04 (T1 do Paper, regra 9): os arquivos em linhas, um por nome, com a versão (v3) e a hora; o mesmo nome
  // entregue de novo é a versão nova. O player e a miniatura ficam no comentário que entregou.
  // A versão se apresenta pelo comentário que a entregou ("com a coluna Prazo"); sem ele, por quem entregou.
  const rotulo = (a: AnexoDaTarefa): string => { const c = a.comentarioId ? o.comentarios.find((x) => x.id === a.comentarioId) : undefined; return c ? trecho(c.texto, 40) : ""; };
  const linhas = o.url ? linhasDasEntregas(arquivos, o.url, `ent-${o.tarefaId ?? ""}`, { versoesDe: o.versoesDe ?? null, rotulo, tocando: o.tocando ?? null }) : "";
  const { html, n } = corpoDasEntregas({ arquivos: [], links: links.filter((l) => !arquivos.some((a) => a.nome === l.rotulo && /github(?:usercontent)?\.com\//.test(l.url))), todas: o.todas, url: o.url ?? ((id) => id), tarefaId: o.tarefaId ?? "" });
  const total = versoesDasEntregas(arquivos).length + n;
  // T1 do Paper: o título das Entregas não leva contagem (as versões já dizem quanto veio).
  void total;
  return secao("Entregas", "ent", o.aberto, linhas && !n ? linhas : `${linhas}${html}`, null);
}

/** Uma seção recolhível da lateral (o estado de cada uma fica na tela, por chave). */
export function secao(titulo: string, chave: string, aberto: boolean, corpo: string, n: number | null = null, resumo?: string): string {
  return `<section class="qd-lado-sec ta-lado-sec" data-sec="${esc(chave)}"><h2 class="qd-rotulo"><button type="button" class="ta-sec-tg" data-act="lado-sec" data-sec="${esc(chave)}" aria-expanded="${aberto}">` +
    `<svg class="ta-sec-seta${aberto ? "" : " ta-sec-fechada"}" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>${esc(titulo)}${resumo ? ` <span class="qd-n">${esc(resumo)}</span>` : n ? ` <span class="qd-n">${n}</span>` : ""}</button></h2>${aberto ? corpo : ""}</section>`;
}

/** O diálogo "Runs no tempo": uma barra por run na janela do primeiro ao último (ou agora) e a lista embaixo. */
export function dialogoDosRuns(o: { runs: readonly RunDaTarefa[]; agente: AgenteDoQuadro; agora: number }): string {
  if (!o.runs.length) return "";
  const inicio = Math.min(...o.runs.map((r) => r.criadoEm));
  const fim = Math.max(...o.runs.map((r) => r.terminouEm ?? o.agora), inicio + 60_000);
  const pct = (em: number) => ((em - inicio) / (fim - inicio)) * 100;
  const barras = o.runs.map((r) => {
    const p = quem(r, o.agente);
    const fila = Math.max(0, pct(r.comecouEm ?? r.terminouEm ?? o.agora) - pct(r.criadoEm));
    const de = pct(r.comecouEm ?? r.criadoEm);
    const larg = Math.max(0.8, pct(r.terminouEm ?? o.agora) - de);
    return `<li class="ta-bar-l" data-estado="${r.estado}"><span class="ta-bar-nome">${esc(p.nome)}</span><span class="ta-bar-trilho">` +
      (r.comecouEm ? `<span class="ta-bar-fila" style="left:${pct(r.criadoEm).toFixed(2)}%;width:${fila.toFixed(2)}%"></span>` : "") +
      `<span class="ta-bar" style="left:${de.toFixed(2)}%;width:${larg.toFixed(2)}%" title="${esc(`${p.nome} · ${palavraDoRun(r)} · ${duracao(tempoDoRun(r, o.agora))}`)}"></span></span></li>`;
  }).join("");
  const lista = [...o.runs].reverse().map((r) => linhaDoRun(r, o.agente, o.agora)).join("");
  const de = new Date(inicio).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return `<dialog class="ta-dialogo" id="ta-runs" aria-labelledby="ta-runs-tit"><div class="ta-dialogo-cab"><h2 id="ta-runs-tit">Runs no tempo</h2><button type="button" class="qd-link" data-act="runs-fechar">Fechar</button></div>` +
    `<p class="ta-lado-nota">De ${esc(de)} até ${esc(o.runs.some(vivo) ? "agora" : new Date(fim).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }))} · a parte clara é a fila</p>` +
    `<ol class="ta-barras">${barras}</ol><ul class="ta-regs">${lista}</ul></dialog>`;
}
