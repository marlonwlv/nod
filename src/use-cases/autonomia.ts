import { PERIODOS_NA_LISTA, type AutonomiaDoQuadroDto, type Cadencia, type PeriodoDeAutonomiaDto, type PeriodoNaListaDto } from "../contracts/autonomia.ts";
import type { MudancaTarefa, OpQuadro } from "../contracts/quadro.ts";
import { classificarCaso, passosDaVolta, reabriu, terminouAgora, TOTAIS_ZERADOS, type PassoDoCaso } from "../domain/autonomia/caso.ts";
import { cadenciaOuPadrao, lerCadencia, mesmaCadencia, periodoAnterior, periodoDe, sugerirCadencia, type Periodo } from "../domain/autonomia/periodo.ts";
import { colunasDe } from "../domain/colunas.ts";
import { formatarCodigo } from "../domain/codigo-tarefa.ts";
import { autonomiaLigada } from "../shared/autonomia-ligada.ts";
import type { Deps } from "./tipos.ts";

/**
 * A Autonomia do quadro (definido em 2026-12-10, ADR-205, fase 1): medir e mostrar. Nada aqui muda o que o bot pode
 * fazer; só conta o que terminou e se a pessoa precisou entrar.
 */

const FUSO_PADRAO = "America/Sao_Paulo";
const passo = (m: Pick<MudancaTarefa, "de" | "para" | "autor">): PassoDoCaso => ({ de: m.de, para: m.para, autor: m.autor.tipo });

/**
 * Chamado na transação que grava o histórico do quadro (registrarHistoricoComTrilha), depois da gravação: para cada
 * tarefa que terminou agora, registra o caso e soma no período; para cada tarefa que a pessoa reabriu, o caso anterior
 * vira `corrigida`. Custo: nada quando nenhuma mudança é de coluna; uma leitura do quadro quando é; e as leituras da
 * tarefa só quando ela termina ou reabre (raro perto do resto do quadro).
 */
export async function registrarCasosDeAutonomia(deps: Deps, quadroId: string, historico: readonly MudancaTarefa[]): Promise<void> {
  if (!autonomiaLigada(deps.escopo)) return;
  const movidas = historico.filter((m) => m.campo === "status" && m.de !== m.para);
  if (movidas.length === 0) return;
  const q = await deps.repos.quadros.buscar(quadroId);
  if (!q) return;
  const colunas = colunasDe(q);
  const terminaram = movidas.filter((m) => terminouAgora(passo(m), colunas));
  const reabertas = movidas.filter((m) => m.autor.tipo === "pessoa" && reabriu(passo(m), colunas));
  if (terminaram.length === 0 && reabertas.length === 0) return;
  const repo = deps.repos.autonomia;
  const agora = deps.agora();

  for (const m of reabertas) {
    const caso = await repo.ultimoDaTarefa(m.tarefaId);
    if (!caso || caso.resultado === "corrigida") continue;
    if (!(await repo.corrigir(caso.id, agora))) continue;
    const p = await repo.periodoQueComecaEm(caso.quadroId, caso.periodoInicio);
    if (!p) continue;
    await repo.somar(caso.quadroId, p, caso.resultado, -1);
    await repo.somar(caso.quadroId, p, "corrigida", 1);
  }

  if (terminaram.length === 0) return;
  const periodo = periodoDe(cadenciaOuPadrao(await repo.cadencia(quadroId)), agora, deps.fusoPadrao ?? FUSO_PADRAO);
  // A mesma tarefa pode terminar duas vezes no mesmo lote (vai, volta, vai): vale a última.
  const ultimas = new Map(terminaram.map((m) => [m.tarefaId, m]));
  for (const m of ultimas.values()) {
    const anterior = await repo.ultimoDaTarefa(m.tarefaId);
    const tarefa = await deps.repos.quadros.tarefa(m.tarefaId);
    const passos = (await deps.repos.quadros.historico(m.tarefaId)).filter((h) => h.campo === "status" && h.de !== h.para && h.quadroId === quadroId).map((h): PassoDoCaso => ({ de: h.de, para: h.para, autor: h.autor }));
    // O histórico já tem o lote de agora (gravado antes desta função); sem ele (repositório de memória), vale o passo.
    const volta = passosDaVolta(passos.length > 0 ? passos : [passo(m)], colunas);
    const resultado = classificarCaso({
      passos: volta, colunas,
      respondeu: !!tarefa?.resposta,
      decidiu: await repo.decidiuNaTarefa(m.tarefaId, anterior?.terminadoEm ?? 0),
    });
    if (!resultado) continue;
    const gravado = await repo.registrar({ quadroId, tarefaId: m.tarefaId, sequencia: (anterior?.sequencia ?? 0) + 1, resultado, agenteId: tarefa?.agenteId ?? null, periodoInicio: periodo.inicio, terminadoEm: agora });
    if (gravado) await repo.somar(quadroId, periodo, resultado, 1);
  }
}

/** O que a leitura pode pedir além do período em curso. */
export type PedidoDeAutonomia = {
  /** Um instante dentro do período que a pessoa quer ver; ausente, futuro ou dentro do em curso = o em curso. */
  em?: number;
  /** Devolve também a lista dos últimos períodos (o menu "Ver o balanço de"). */
  comPeriodos?: boolean;
};

const somaDe = (t: PeriodoDeAutonomiaDto["totais"]): number => t.sozinha + t.conferida + t.corrigida + t.falhou;

/**
 * A leitura da faixa e do painel: o período mostrado, o anterior e os últimos casos. No período em curso são duas
 * linhas de `autonomia_periodos` e uma página de casos. Um período passado (e a lista deles) é contado direto dos
 * casos, numa consulta só: os limites saem da cadência de agora, não da que valia quando o caso terminou.
 */
export async function lerAutonomiaDoQuadro(deps: Deps, q: { id: string; prefixo: string | null }, pedido: PedidoDeAutonomia = {}): Promise<AutonomiaDoQuadroDto> {
  if (!autonomiaLigada(deps.escopo)) return { ligada: false };
  const repo = deps.repos.autonomia;
  const fuso = deps.fusoPadrao ?? FUSO_PADRAO;
  const agora = deps.agora();
  const cadencia = cadenciaOuPadrao(await repo.cadencia(q.id));
  const emCurso = periodoDe(cadencia, agora, fuso);
  const passado = pedido.em !== undefined && Number.isFinite(pedido.em) && pedido.em >= 0 && pedido.em < emCurso.inicio;
  const atual = passado ? periodoDe(cadencia, pedido.em as number, fuso) : emCurso;
  const antes = periodoAnterior(cadencia, atual, fuso);
  const dto = (p: Periodo, totais: PeriodoDeAutonomiaDto["totais"] | null | undefined): PeriodoDeAutonomiaDto => ({ inicio: p.inicio, fim: p.fim, totais: totais ?? { ...TOTAIS_ZERADOS } });

  let doAtual: PeriodoDeAutonomiaDto["totais"] | null, doAntes: PeriodoDeAutonomiaDto["totais"] | null;
  if (passado) {
    const [a, b] = await repo.totaisEntre(q.id, [atual, antes]);
    doAtual = a ?? null;
    doAntes = b && somaDe(b) > 0 ? b : null;
  } else {
    doAtual = (await repo.periodo(q.id, atual.inicio))?.totais ?? null;
    doAntes = (await repo.periodo(q.id, antes.inicio))?.totais ?? null;
  }
  const casos = await repo.casos(q.id, atual.inicio, 50, passado ? atual.fim : null);
  const em30Dias = await repo.contarDesde(q.id, agora - 30 * 24 * 60 * 60_000);
  const sugerida = sugerirCadencia(em30Dias);

  let periodos: PeriodoNaListaDto[] | undefined;
  if (pedido.comPeriodos) {
    const lista: Periodo[] = [emCurso];
    while (lista.length < PERIODOS_NA_LISTA) lista.push(periodoAnterior(cadencia, lista[lista.length - 1] as Periodo, fuso));
    const totais = await repo.totaisEntre(q.id, lista);
    periodos = lista.map((p, i) => ({ inicio: p.inicio, fim: p.fim, total: totais[i] ? somaDe(totais[i]) : 0, sozinhas: totais[i]?.sozinha ?? 0 }));
  }
  return {
    ligada: true,
    cadencia,
    atual: dto(atual, doAtual),
    ...(passado ? { passado: true } : {}),
    anterior: doAntes ? dto(antes, doAntes) : null,
    casos: casos.map((c) => ({ id: c.id, tarefaId: c.tarefaId, codigo: c.numero !== null && q.prefixo ? formatarCodigo(q.prefixo, c.numero) : null, titulo: c.titulo, resultado: c.resultado, terminadoEm: c.terminadoEm })),
    sugestao: sugerida && sugerida.tipo !== cadencia.tipo ? { cadencia: sugerida, casosEm30Dias: em30Dias } : null,
    ...(periodos ? { periodos } : {}),
  };
}

/** A cadência que os `editar_quadro` do lote pedem (a última vale); undefined = o lote não mexe nela. */
export function cadenciaDoLote(ops: readonly OpQuadro[]): Cadencia | undefined {
  let c: Cadencia | undefined;
  for (const op of ops) if (op.tipo === "editar_quadro" && op.cadencia !== undefined) c = op.cadencia;
  return c;
}

/**
 * Troca a cadência do quadro (ADR-205) e refaz as linhas do período em curso e do anterior a partir dos casos: os
 * limites mudaram, e a régua não pode zerar por isso. Devolve a cadência de antes (null = era o padrão) quando mudou,
 * ou undefined quando o pedido é igual ao que já vale (nada a desfazer). `nova` null volta ao padrão.
 */
export async function trocarCadenciaDoQuadro(deps: Deps, quadroId: string, nova: Cadencia | null): Promise<Cadencia | null | undefined> {
  const repo = deps.repos.autonomia;
  const guardada = lerCadencia(await repo.cadencia(quadroId));
  const valendo = cadenciaOuPadrao(nova);
  if (mesmaCadencia(cadenciaOuPadrao(guardada), valendo)) return undefined;
  await repo.definirCadencia(quadroId, nova);
  const fuso = deps.fusoPadrao ?? FUSO_PADRAO;
  const atual = periodoDe(valendo, deps.agora(), fuso);
  await repo.recontar(quadroId, periodoAnterior(valendo, atual, fuso));
  await repo.recontar(quadroId, atual);
  return guardada;
}
