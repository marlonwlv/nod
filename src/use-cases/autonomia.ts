import type { AutonomiaDoQuadroDto, PeriodoDeAutonomiaDto } from "../contracts/autonomia.ts";
import type { MudancaTarefa } from "../contracts/quadro.ts";
import { classificarCaso, passosDaVolta, reabriu, terminouAgora, TOTAIS_ZERADOS, type PassoDoCaso } from "../domain/autonomia/caso.ts";
import { cadenciaOuPadrao, periodoAnterior, periodoDe } from "../domain/autonomia/periodo.ts";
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

/** A leitura da faixa e do painel: o período em curso, o anterior e os últimos casos. Duas linhas e uma página. */
export async function lerAutonomiaDoQuadro(deps: Deps, q: { id: string; prefixo: string | null }): Promise<AutonomiaDoQuadroDto> {
  if (!autonomiaLigada(deps.escopo)) return { ligada: false };
  const repo = deps.repos.autonomia;
  const fuso = deps.fusoPadrao ?? FUSO_PADRAO;
  const cadencia = cadenciaOuPadrao(await repo.cadencia(q.id));
  const atual = periodoDe(cadencia, deps.agora(), fuso);
  const antes = periodoAnterior(cadencia, atual, fuso);
  const [linhaAtual, linhaAntes, casos] = [await repo.periodo(q.id, atual.inicio), await repo.periodo(q.id, antes.inicio), await repo.casos(q.id, atual.inicio)];
  const dto = (p: { inicio: number; fim: number }, l: { totais: PeriodoDeAutonomiaDto["totais"] } | null): PeriodoDeAutonomiaDto => ({ inicio: p.inicio, fim: p.fim, totais: l?.totais ?? { ...TOTAIS_ZERADOS } });
  return {
    ligada: true,
    cadencia,
    atual: dto(atual, linhaAtual),
    anterior: linhaAntes ? dto(antes, linhaAntes) : null,
    casos: casos.map((c) => ({ id: c.id, tarefaId: c.tarefaId, codigo: c.numero !== null && q.prefixo ? formatarCodigo(q.prefixo, c.numero) : null, titulo: c.titulo, resultado: c.resultado, terminadoEm: c.terminadoEm })),
  };
}
