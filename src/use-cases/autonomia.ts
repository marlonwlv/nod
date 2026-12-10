import { PERIODOS_NA_LISTA, type AutonomiaDoQuadroDto, type BalancoDeAutonomiaDto, type Cadencia, type PeriodoDeAutonomiaDto, type PeriodoNaListaDto } from "../contracts/autonomia.ts";
import type { MudancaTarefa, OpQuadro } from "../contracts/quadro.ts";
import { classificarCaso, passosDaVolta, reabriu, terminouAgora, TOTAIS_ZERADOS, type PassoDoCaso } from "../domain/autonomia/caso.ts";
import { blocosDeCasos, cadenciaOuPadrao, lerCadencia, mesmaCadencia, periodoAnterior, periodoDe, sugerirCadencia, type BlocoDeCasos, type CadenciaDeRelogio, type Periodo } from "../domain/autonomia/periodo.ts";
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
  // Na cadência por contagem não há linha de período: os blocos saem dos casos na leitura (o caso guarda só quando terminou).
  const cadencia = cadenciaOuPadrao(await repo.cadencia(quadroId));
  const periodo = cadencia.tipo === "casos" ? null : periodoDe(cadencia, agora, deps.fusoPadrao ?? FUSO_PADRAO);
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
    const gravado = await repo.registrar({ quadroId, tarefaId: m.tarefaId, sequencia: (anterior?.sequencia ?? 0) + 1, resultado, agenteId: tarefa?.agenteId ?? null, periodoInicio: periodo?.inicio ?? agora, terminadoEm: agora });
    if (gravado && periodo) await repo.somar(quadroId, periodo, resultado, 1);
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
  if (cadencia.tipo === "casos") return lerPorContagem(deps, q, cadencia, pedido);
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

/**
 * A leitura na cadência por contagem (ADR-205, emenda 4): os blocos de `n` casos saem dos casos mais recentes, numa
 * contagem e numa página limitada (no máximo o bloco em curso e mais um; cinco com a lista ou com um período pedido).
 */
async function lerPorContagem(deps: Deps, q: { id: string; prefixo: string | null }, cadencia: Extract<Cadencia, { tipo: "casos" }>, pedido: PedidoDeAutonomia): Promise<AutonomiaDoQuadroDto> {
  const repo = deps.repos.autonomia;
  const agora = deps.agora();
  const total = await repo.contarDesde(q.id, 0);
  const blocosAntes = pedido.comPeriodos || pedido.em !== undefined ? PERIODOS_NA_LISTA - 1 : 1;
  const { atual, passados } = blocosDeCasos(await repo.ultimosResultados(q.id, (total % cadencia.n) + cadencia.n * blocosAntes), total, cadencia.n, agora);
  const em = pedido.em;
  const visto = em === undefined ? -1 : passados.findIndex((b) => em >= b.inicio && em < b.fim);
  const mostrado: BlocoDeCasos = visto >= 0 ? (passados[visto] as BlocoDeCasos) : atual;
  const anterior = passados[visto + 1] ?? null;
  const temCaso = somaDe(mostrado.totais) > 0;
  // A lista sai pela posição do bloco (o em curso tem os `total % n` mais novos; cada passado, `n` depois deles), não pelo
  // horário: casos do mesmo lote têm o mesmo instante e cairiam nos dois blocos (QA-493).
  const resto = total % cadencia.n;
  const casos = temCaso ? await repo.casosNaPosicao(q.id, visto >= 0 ? resto + visto * cadencia.n : 0, Math.min(50, visto >= 0 ? cadencia.n : resto)) : [];
  const dto = (b: BlocoDeCasos): PeriodoDeAutonomiaDto => ({ inicio: b.inicio, fim: b.fim, totais: b.totais });
  return {
    ligada: true,
    cadencia,
    atual: dto(mostrado),
    ...(visto >= 0 ? { passado: true } : {}),
    anterior: anterior ? dto(anterior) : null,
    casos: casos.map((c) => ({ id: c.id, tarefaId: c.tarefaId, codigo: c.numero !== null && q.prefixo ? formatarCodigo(q.prefixo, c.numero) : null, titulo: c.titulo, resultado: c.resultado, terminadoEm: c.terminadoEm })),
    sugestao: null,
    ...(pedido.comPeriodos ? { periodos: [atual, ...passados].map((b) => ({ inicio: b.inicio, fim: b.fim, total: somaDe(b.totais), sozinhas: b.totais.sozinha })) } : {}),
  };
}

/** Até quanto tempo atrás um período pode ter fechado e ainda ser "o anterior" (o mês mais longo, com folga). */
const JANELA_DO_BALANCO_MS = 32 * 24 * 60 * 60_000;

/**
 * Os cartões "o balanço fechou" de Sua vez (ADR-205, emenda 3): para cada quadro da pessoa, o período ANTERIOR ao em
 * curso, se teve caso e ela ainda não o tirou da tela. Derivado na leitura: nada varre os quadros para "fechar" um
 * período. Com a flag desligada, ou sem período fechado à vista, é uma consulta (ou nenhuma) e a lista vazia.
 */
export async function balancosFechados(deps: Pick<Deps, "repos" | "escopo" | "agora" | "fusoPadrao">): Promise<BalancoDeAutonomiaDto[]> {
  if (!autonomiaLigada(deps.escopo)) return [];
  const repo = deps.repos.autonomia;
  const agora = deps.agora();
  const fuso = deps.fusoPadrao ?? FUSO_PADRAO;
  const candidatos = await repo.fechadosAVista(agora, agora - JANELA_DO_BALANCO_MS);
  // Por quadro: o período anterior de AGORA (a cadência pode ter mudado depois que uma linha fechou), lido uma vez.
  const porQuadro = new Map<string, { cadencia: CadenciaDeRelogio; anterior: Periodo; nome: string; agenteId: string } | null>();
  const cartoes: BalancoDeAutonomiaDto[] = [];
  for (const c of candidatos) {
    let q = porQuadro.get(c.quadroId);
    if (q === undefined) {
      const quadro = await deps.repos.quadros.buscar(c.quadroId);
      const cadencia = cadenciaOuPadrao(await repo.cadencia(c.quadroId));
      // Na cadência por contagem não há linha de período nem cartão (emenda 4): o bloco não fecha numa data.
      q = quadro && cadencia.tipo !== "casos" ? { cadencia, anterior: periodoAnterior(cadencia, periodoDe(cadencia, agora, fuso), fuso), nome: quadro.nome ?? "Tarefas", agenteId: quadro.agenteId } : null;
      porQuadro.set(c.quadroId, q);
    }
    // Só a linha que é exatamente o período anterior vira cartão; as de outro corte (cadência antiga) ficam de fora.
    if (!q || c.inicio !== q.anterior.inicio || c.fim !== q.anterior.fim) continue;
    const antes = await repo.periodo(c.quadroId, periodoAnterior(q.cadencia, q.anterior, fuso).inicio);
    cartoes.push({ id: c.id, quadroId: c.quadroId, quadro: q.nome, agenteId: q.agenteId, cadencia: q.cadencia, inicio: c.inicio, fim: c.fim, totais: c.totais, anterior: antes?.totais ?? null });
  }
  return cartoes;
}

/** A pessoa tirou o cartão de balanço da tela (o × e o "Abrir a Autonomia"). Repetir não muda nada. */
export async function dispensarBalanco(deps: Pick<Deps, "repos" | "agora">, id: string): Promise<{ dispensado: boolean }> {
  return { dispensado: await deps.repos.autonomia.dispensarBalanco(id, deps.agora()) };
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
  // A contagem não tem linhas a refazer: os blocos saem dos casos. Voltar ao relógio refaz as linhas, como sempre.
  if (valendo.tipo === "casos") return guardada;
  const fuso = deps.fusoPadrao ?? FUSO_PADRAO;
  const atual = periodoDe(valendo, deps.agora(), fuso);
  await repo.recontar(quadroId, periodoAnterior(valendo, atual, fuso));
  await repo.recontar(quadroId, atual);
  return guardada;
}
