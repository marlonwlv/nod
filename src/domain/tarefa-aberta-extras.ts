/**
 * O que a tarefa aberta mostra a partir do que o nod já sabe (definido em 2026-12-04, ADR-203; Paper "Tarefa aberta · a
 * partir do Multica"). Puro.
 *
 * - Despertadores (regra 1): a volta marcada de um run (me_chame_as na hora, ou quando a CI do PR terminar) é o
 *   despertador da tarefa: quem acorda, quando, e "Acordar agora". Os despertadores criados à parte (intervalo, teto,
 *   pausa por laço) ficam para a fase 2 da ADR-203.
 * - Ações rápidas (regra 5): o catálogo padrão; o clique manda o pedido como comentário a quem a tarefa aciona.
 */
import type { RunDaTarefa } from "../contracts/quadro-comentarios.ts";
import type { GrupoColuna } from "../contracts/quadro.ts";
import type { AcaoRapidaDto, DespertadorDto, EstadoDaSubtarefa, EtapaDto, OpDeEtapa, OpcoesDaPergunta } from "../contracts/tarefa-aberta-extras.ts";
import { MAX_CARACTERES_OPCAO, MAX_OPCOES } from "../contracts/pedido.ts";

const maiuscula = (s: string): string => (s ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s);

/** Os runs que dormem até a hora ou a CI viram despertadores (um por run, do que acorda primeiro ao último). */
export function despertadoresDosRuns(runs: readonly RunDaTarefa[]): DespertadorDto[] {
  const out: DespertadorDto[] = [];
  for (const r of runs) {
    const e = r.espera;
    if (!r.esperando || !e || (e.tipo !== "ci" && e.tipo !== "hora")) continue;
    const nome = r.agenteNome ?? "O bot";
    out.push({
      id: r.turnoId,
      tipo: e.tipo === "ci" ? "condicao" : "horario",
      titulo: e.tipo === "ci" ? `Quando ${e.texto} terminar` : e.texto === "a hora marcada" ? "Na hora marcada" : maiuscula(e.texto),
      pedido: "volta à tarefa",
      agenteId: r.agenteId,
      agenteNome: nome,
      vale: "uma_vez",
      criadoPeloBot: true,
      disparos: 0,
      teto: null,
      proximoEm: e.em,
      pausado: null,
      turnoId: r.turnoId,
      podeAcordar: e.podeAcordar,
    });
  }
  return out.sort((a, b) => (a.proximoEm ?? Infinity) - (b.proximoEm ?? Infinity));
}

/** O catálogo padrão das ações rápidas (regra 5). "Revisar o PR" só com PR ligado; nada sem responsável (ninguém recebe). */
export const ACOES_RAPIDAS_PADRAO: readonly (AcaoRapidaDto & { soComPr?: true })[] = [
  { id: "revisar-pr", rotulo: "Revisar o PR", pedido: "Revise o PR desta tarefa e diga o que precisa mudar.", soComPr: true },
  { id: "escrever-testes", rotulo: "Escrever os testes", pedido: "Escreva os testes que faltam para esta tarefa." },
  { id: "resumir", rotulo: "Resumir para o time", pedido: "Resuma em poucas linhas o que já foi feito nesta tarefa e o que falta." },
];

export function acoesRapidasDaTarefa(t: { agenteId: string | null; temPr: boolean }): AcaoRapidaDto[] {
  if (!t.agenteId) return [];
  return ACOES_RAPIDAS_PADRAO.filter((a) => !a.soComPr || t.temPr).map(({ id, rotulo, pedido }) => ({ id, rotulo, pedido }));
}

/* ---------- Subtarefas em etapas e bloqueios (regras 2 e 3, 0196) ---------- */


/** O parse dos campos de etapa do criar_tarefa e do mudar_tarefa (mae, etapa, bloquear, desbloquear). */
export function lerOpDeEtapa(v: Record<string, unknown>): OpDeEtapa | { erro: string } {
  const out: OpDeEtapa = {};
  if (v.mae !== undefined) {
    if (v.mae !== null && (typeof v.mae !== "string" || !v.mae.trim() || v.mae.length > 200)) return { erro: "mae é o código, o id ou o título da tarefa-mãe (ou null)" };
    out.mae = v.mae === null ? null : (v.mae as string).trim();
  }
  if (v.etapa !== undefined) {
    if (v.etapa !== null && (!Number.isInteger(v.etapa) || (v.etapa as number) < 1 || (v.etapa as number) > 20)) return { erro: "etapa é um inteiro de 1 a 20 (ou null)" };
    out.etapa = v.etapa as number | null;
  }
  for (const k of ["bloquear", "desbloquear"] as const) {
    const l = v[k];
    if (l === undefined) continue;
    if (!Array.isArray(l) || l.length > 20 || l.some((x) => typeof x !== "string" || !x.trim() || x.length > 200)) return { erro: `${k} é uma lista de até 20 tarefas (código, id ou título)` };
    out[k] = (l as string[]).map((x) => x.trim());
  }
  // P2b (04/12): as respostas prontas da pergunta (2 a 4, como o pedir_a_pessoa) e qual o bot recomenda.
  if (v.opcoes !== undefined) {
    const l = v.opcoes;
    if (!Array.isArray(l) || l.length < 2 || l.length > MAX_OPCOES || l.some((x) => typeof x !== "string" || !x.trim() || x.trim().length > MAX_CARACTERES_OPCAO)) return { erro: `opcoes são de 2 a ${MAX_OPCOES} respostas curtas (até ${MAX_CARACTERES_OPCAO} caracteres cada), escritas como a pessoa responderia` };
    const opcoes = (l as string[]).map((x) => x.trim());
    if (new Set(opcoes.map((x) => x.toLowerCase())).size !== opcoes.length) return { erro: "opcoes repetidas" };
    out.opcoes = opcoes;
  }
  if (v.recomendada !== undefined) {
    if (!out.opcoes) return { erro: "recomendada só com opcoes" };
    if (!Number.isInteger(v.recomendada) || (v.recomendada as number) < 0 || (v.recomendada as number) >= out.opcoes.length) return { erro: "recomendada é o índice (a partir de 0) de uma das opcoes" };
    out.recomendada = v.recomendada as number;
  }
  return out;
}

/** As opções como a tarefa guarda: a recomendada em primeiro (`recomendada: true`); sem opções, null. */
export function opcoesDaPergunta(op: Pick<OpDeEtapa, "opcoes" | "recomendada">): OpcoesDaPergunta | null {
  if (!op.opcoes?.length) return null;
  const r = op.recomendada;
  if (r === undefined) return { opcoes: [...op.opcoes], recomendada: false };
  return { opcoes: [op.opcoes[r]!, ...op.opcoes.filter((_, i) => i !== r)], recomendada: true };
}

/** O estado da subtarefa pelo grupo da coluna (o ícone da linha). */
export function estadoDaSubtarefa(grupo: GrupoColuna | undefined): EstadoDaSubtarefa {
  return grupo === "feito" ? "feita" : grupo === "fechado" ? "cancelada" : grupo === "iniciado" ? "andamento" : "esperando";
}

const terminada = (e: EstadoDaSubtarefa): boolean => e === "feita" || e === "cancelada";

/**
 * As subtarefas da mãe agrupadas por etapa (nula = 1), em ordem. A etapa concluída tem tudo terminado; a primeira não
 * concluída anda (em andamento); as depois dela esperam.
 */
export function etapasDaMae<S extends { etapa?: number | null; estado: EstadoDaSubtarefa }>(subs: readonly S[]): (Omit<EtapaDto, "subtarefas"> & { subtarefas: S[] })[] {
  const porEtapa = new Map<number, S[]>();
  for (const s of subs) porEtapa.set(s.etapa ?? 1, [...(porEtapa.get(s.etapa ?? 1) ?? []), s]);
  let andando = false;
  return [...porEtapa.entries()].sort(([a], [b]) => a - b).map(([n, l]) => {
    const concluida = l.every((s) => terminada(s.estado));
    const estado = concluida ? "concluida" as const : andando ? "esperando" as const : "andamento" as const;
    if (!concluida) andando = true;
    return { n, estado, subtarefas: l };
  });
}

/** Os bloqueios da etapa: as irmãs de etapa menor que ainda não terminaram (a etapa N espera as anteriores). */
export function bloqueiosDaEtapa<S extends { id: string; etapa?: number | null; estado: EstadoDaSubtarefa }>(t: { id: string; etapa?: number | null }, irmas: readonly S[]): S[] {
  const minha = t.etapa ?? 1;
  return irmas.filter((s) => s.id !== t.id && (s.etapa ?? 1) < minha && (s.etapa ?? 1) === Math.max(...irmas.filter((x) => (x.etapa ?? 1) < minha).map((x) => x.etapa ?? 1)));
}

/**
 * Regras 2 e 3 (fase 2 da ADR-203): quem acordar depois de um lote. A etapa da subtarefa que terminou fechou (todas as dela
 * terminaram): a mãe recebe "Etapa N concluída" e o responsável dela acorda. A tarefa cujos bloqueios (os da etapa e os
 * marcados) terminaram todos, com algum terminando neste lote, recebe "Os bloqueios terminaram". O status não muda.
 */
export function quemAcordar<T extends { id: string; maeId?: string | null; etapa?: number | null; bloqueadaPor?: string[]; terminada: boolean }>(tarefas: readonly T[], terminaramAgora: ReadonlySet<string>): { tarefaId: string; texto: string; chave: string }[] {
  const out = new Map<string, { tarefaId: string; texto: string; chave: string }>();
  const porId = new Map(tarefas.map((t) => [t.id, t]));
  const subsDe = (maeId: string) => tarefas.filter((x) => x.maeId === maeId);
  for (const id of terminaramAgora) {
    const t = porId.get(id);
    if (!t?.terminada || !t.maeId) continue;
    const subs = subsDe(t.maeId);
    const n = t.etapa ?? 1;
    const daEtapa = subs.filter((s) => (s.etapa ?? 1) === n);
    if (!daEtapa.every((s) => s.terminada)) continue;
    const proxima = Math.min(...subs.map((s) => s.etapa ?? 1).filter((e) => e > n));
    const tudo = subs.every((s) => s.terminada);
    const texto = `Etapa ${n} concluída (${daEtapa.length} de ${daEtapa.length}).${tudo ? " Todas as subtarefas terminaram." : Number.isFinite(proxima) ? ` A etapa ${proxima} pode começar.` : ""}`;
    out.set(t.maeId, { tarefaId: t.maeId, texto, chave: `Etapa ${n} concluída` });
  }
  for (const t of tarefas) {
    if (t.terminada || out.has(t.id)) continue;
    const irmas = t.maeId ? subsDe(t.maeId) : [];
    const daEtapa = t.maeId ? irmas.filter((s) => (s.etapa ?? 1) < (t.etapa ?? 1)) : [];
    const anterior = daEtapa.length ? Math.max(...daEtapa.map((s) => s.etapa ?? 1)) : null;
    const bloqueios = [...daEtapa.filter((s) => (s.etapa ?? 1) === anterior), ...(t.bloqueadaPor ?? []).flatMap((b) => (porId.get(b) ? [porId.get(b)!] : []))];
    if (!bloqueios.length || !bloqueios.some((b) => terminaramAgora.has(b.id)) || !bloqueios.every((b) => b.terminada)) continue;
    out.set(t.id, { tarefaId: t.id, texto: "Os bloqueios terminaram: pode começar.", chave: "Os bloqueios terminaram" });
  }
  return [...out.values()];
}

/* ---------- Despertadores próprios (regra 1, fase 2; 0199) ---------- */

/** Disparar demais pausa (o loop do Multica): 8 vezes em 20 minutos. */
export const LACO_DO_DESPERTADOR = { vezes: 8, janelaMs: 20 * 60_000 } as const;

/** O parse do despertar e do parar/retomar_despertador. */
type CamposDoDespertador = { pedido: string; em?: string; a_cada_min?: number; ate?: string; teto?: number; agente?: string; quando?: string; vale?: "uma_vez" | "sempre"; ao_vencer?: "acorda" | "encerra" };
export function lerOpDespertador(v: Record<string, unknown>): CamposDoDespertador | { erro: string } {
  if (typeof v.pedido !== "string" || !v.pedido.trim() || v.pedido.length > 500) return { erro: "pedido é o que o bot faz ao acordar (até 500 caracteres)" };
  const out: CamposDoDespertador = { pedido: v.pedido.trim() };
  for (const k of ["em", "ate"] as const) {
    const x = v[k];
    if (x === undefined || x === null) continue;
    if (typeof x !== "string" || Number.isNaN(Date.parse(x))) return { erro: `${k} é data e hora ISO (ex.: 2026-12-04T18:00:00-03:00)` };
    out[k] = x;
  }
  if (v.a_cada_min !== undefined && v.a_cada_min !== null) {
    if (!Number.isInteger(v.a_cada_min) || (v.a_cada_min as number) < 5 || (v.a_cada_min as number) > 10080) return { erro: "a_cada_min é de 5 a 10080 (uma semana)" };
    out.a_cada_min = v.a_cada_min as number;
  }
  if (v.teto !== undefined && v.teto !== null) {
    if (!Number.isInteger(v.teto) || (v.teto as number) < 1 || (v.teto as number) > 500) return { erro: "teto é de 1 a 500 vezes" };
    out.teto = v.teto as number;
  }
  if (v.agente !== undefined && v.agente !== null) {
    if (typeof v.agente !== "string" || !v.agente.trim()) return { erro: "agente é o nome do bot que acorda" };
    out.agente = v.agente.trim();
  }
  // 0200: o "Acontecer" (a condição), com o vale e o que fazer quando o prazo (ate) vence.
  if (v.quando !== undefined && v.quando !== null) {
    if (!ehCondicao(v.quando)) return { erro: "quando é pr_ci_ok, pr_mergeado, pr_conflito ou status:<coluna>" };
    if (out.a_cada_min !== undefined || out.em !== undefined) return { erro: "quando vai sozinho (sem em nem a_cada_min)" };
    out.quando = v.quando;
  }
  if (v.vale !== undefined && v.vale !== null) {
    if (v.vale !== "uma_vez" && v.vale !== "sempre") return { erro: "vale é uma_vez ou sempre" };
    out.vale = v.vale;
  }
  if (v.ao_vencer !== undefined && v.ao_vencer !== null) {
    if (v.ao_vencer !== "acorda" && v.ao_vencer !== "encerra") return { erro: "ao_vencer é acorda ou encerra" };
    out.ao_vencer = v.ao_vencer;
  }
  if (out.a_cada_min === undefined && out.em === undefined && out.quando === undefined) return { erro: "diga quando: em (uma vez), a_cada_min (repete) ou quando (uma condição)" };
  return out;
}

/** "A cada 1 h", "A cada 30 min", "A cada 1 dia"; a hora do "até" e do "às" a tela põe no fuso de quem lê. */
export function intervaloLegivel(min: number): string {
  if (min % 1440 === 0) return min === 1440 ? "1 dia" : `${min / 1440} dias`;
  if (min % 60 === 0) return `${min / 60} h`;
  return min > 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

/**
 * Depois de um disparo: a próxima vez (null = acabou: o "uma vez", o teto ou o "até" passaram), os disparos, os recentes da
 * janela do laço e a pausa por laço.
 */
export function depoisDoDisparo(d: { tipo: "horario" | "repeticao"; aCadaMin: number | null; ate: number | null; teto: number | null; disparos: number; recentes: readonly number[] }, agora: number): { proximoEm: number | null; disparos: number; recentes: number[]; pausado: string | null } {
  const disparos = d.disparos + 1;
  const recentes = [...d.recentes.filter((r) => agora - r < LACO_DO_DESPERTADOR.janelaMs), agora];
  if (d.tipo === "horario" || !d.aCadaMin) return { proximoEm: null, disparos, recentes, pausado: null };
  const proximo = agora + d.aCadaMin * 60_000;
  if ((d.teto !== null && disparos >= d.teto) || (d.ate !== null && proximo > d.ate)) return { proximoEm: null, disparos, recentes, pausado: null };
  const pausado = recentes.length >= LACO_DO_DESPERTADOR.vezes ? `${recentes.length} vezes em 20 min` : null;
  return { proximoEm: proximo, disparos, recentes, pausado };
}

/* ---------- Despertador por condição (o "Acontecer" do T3; 0200) ---------- */

export const CONDICOES_DE_PR = ["pr_ci_ok", "pr_mergeado", "pr_conflito"] as const;
export const ehCondicao = (c: unknown): c is string => typeof c === "string" && ((CONDICOES_DE_PR as readonly string[]).includes(c) || /^status:[a-z0-9_-]{1,60}$/.test(c));

/** O título do despertador por condição ("Quando o PR passar nos testes"). `coluna`: o nome da coluna do status:<id>. */
export function tituloDaCondicao(c: string, coluna?: string | null): string {
  if (c === "pr_ci_ok") return "Quando o PR passar nos testes";
  if (c === "pr_mergeado") return "Quando o PR for mergeado";
  if (c === "pr_conflito") return "Quando o PR tiver conflito";
  return `Quando a tarefa for para ${coluna ?? c.slice("status:".length)}`;
}

/** A condição vale agora? Os PRs ligados à tarefa (o laço do NOD-421) e a coluna dela. */
export function condicaoVale(c: string, t: { status: string; prs: readonly { estado: string; ci: string | null; conflito: boolean }[] }): boolean {
  if (c === "pr_ci_ok") return t.prs.some((p) => p.estado !== "fechado" && p.ci === "ok");
  if (c === "pr_mergeado") return t.prs.some((p) => p.estado === "mergeado");
  if (c === "pr_conflito") return t.prs.some((p) => p.estado === "aberto" && p.conflito);
  return t.status === c.slice("status:".length);
}

/**
 * Uma volta do despertador por condição: dispara na passagem de falso a verdadeiro — a não ser que quem fez a condição
 * valer foi o próprio bot (`peloProprioBot`: ele não é acordado pelo que ele mesmo fez). O prazo vencido acorda (com o
 * aviso) ou encerra. `fim`: apaga (o "uma vez" que disparou, o prazo).
 */
export function voltaDaCondicao(d: { vale: "uma_vez" | "sempre"; ate: number | null; aoVencer: "acorda" | "encerra"; ultimo: boolean }, valor: boolean, agora: number, peloProprioBot = false): { dispara: boolean; prazo: boolean; fim: boolean; ultimo: boolean } {
  if (d.ate !== null && agora > d.ate) return { dispara: d.aoVencer === "acorda", prazo: true, fim: true, ultimo: valor };
  const dispara = valor && !d.ultimo && !peloProprioBot;
  return { dispara, prazo: false, fim: dispara && d.vale === "uma_vez", ultimo: valor };
}
