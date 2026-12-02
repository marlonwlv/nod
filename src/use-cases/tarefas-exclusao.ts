import type { Executor, RuntimeEvent } from "../contracts/evento.ts";
import type { PlanoTurno } from "../contracts/plano-turno.ts";
import type { TarefaQuadro } from "../contracts/quadro.ts";
import type { PayloadPropostaTarefasExclusao } from "../contracts/quadro-exclusao.ts";
import { codigoDaTarefa } from "../domain/codigo-tarefa.ts";
import { falaAutorizaTarefa, type FalaDaConversa } from "../domain/contexto-da-conversa.ts";
import { ErroDeDominio } from "../domain/erro.ts";
import type { Fala } from "../domain/fala-da-pessoa.ts";
import { resolverTarefa } from "../domain/quadro.ts";
import { tituloDaExclusaoDeTarefas } from "../domain/quadros-do-bot.ts";
import { log } from "../obs/log.ts";
import { autoriaPessoa, evento, PRAZO_DECISAO_PADRAO_MS } from "./autoria-evento.ts";
import { confirmacaoPeloModo, fecharDecisaoDaProposta, semCard, type PorRegra } from "./confirmar-pelo-modo.ts";
import { acharQuadro, agentesDaPessoa, aplicarLoteQuadro, experimentoLigado, falhaDoAchado, type FalhaQuadro } from "./quadro.ts";
import { autoriaDoAgente } from "./registrar-negacao.ts";
import type { CasoDeUso, Deps } from "./tipos.ts";

/**
 * NOD-516 (definido em 2026-12-02): excluir tarefas pela conversa. Excluir não tem Desfazer, então o bot nunca apaga na
 * hora: o pedido vira o card 'tarefas_exclusao' (proposta + decisão, mesmo id) com a lista das tarefas, um clique
 * (Excluir / Agora não). No automático/total o modo confirma sozinho (`arriscada: true`: só porque a pessoa pediu agora,
 * na conversa), como o quadro_exclusao (NOD-430) e o excluir_rotina. Nunca "me peça de novo citando o código".
 *
 * Quem pode pedir: o bot da dona, no turno da conversa com ela, de primeira mão (o gerir_quadro confere). Num turno limpo,
 * qualquer tarefa do quadro; num turno que leu só o próprio quadro dela, cada tarefa tem de vir da fala dela (citada ou
 * pelo contexto da conversa, contexto-da-conversa.ts).
 */

/** O que autoriza: o turno limpo da pessoa, ou a fala dela (com as falas recentes da conversa para o contexto). */
export type AutorizacaoDaExclusao = { tipo: "limpo" } | { tipo: "fala"; falas: readonly Fala[]; falasDaConversa: readonly FalaDaConversa[] | null };

export type PropostaDeExclusaoDeTarefas =
  | { ok: true; propostaId: string; payload: PayloadPropostaTarefasExclusao; aplicada: boolean; obsoleta?: true }
  | { ok: false; erro: FalhaQuadro; detalhe: string };

/** A impressão das tarefas: id e mudado_em de cada uma. Mudou depois do card (ou alguma sumiu), o card não vale mais. */
const revisaoDe = (ts: readonly Pick<TarefaQuadro, "id" | "mudadoEm">[]) => JSON.stringify([...ts].sort((a, b) => a.id.localeCompare(b.id)).map((t) => [t.id, t.mudadoEm]));

export async function proporExclusaoDeTarefas(deps: Deps, p: {
  agenteId: string; conversaId: string; turnoId: string; plano?: PlanoTurno | null; executor: Executor; quadro?: string;
  refs: readonly string[]; autorizacao: AutorizacaoDaExclusao;
}): Promise<{ data: PropostaDeExclusaoDeTarefas; events: RuntimeEvent[] }> {
  const falha = (erro: FalhaQuadro, detalhe: string) => ({ data: { ok: false as const, erro, detalhe }, events: [] });
  if (!(await experimentoLigado(deps))) return falha("experimento_desligado", "o quadro está desligado nos experimentos da pessoa");
  const agentes = await agentesDaPessoa(deps);
  const achado = await acharQuadro(deps, { autor: { tipo: "agente", agenteId: p.agenteId }, ops: [], executor: p.executor, turnoId: p.turnoId, ...(p.quadro !== undefined ? { quadro: p.quadro } : {}) }, agentes);
  if (achado && ("ambiguo" in achado || "semNome" in achado)) { const f = falhaDoAchado(achado, agentes); return falha(f.erro, f.detalhe); }
  if (!achado) return falha("sem_quadro", "não há quadro");
  const anfitriao = agentes.find((a) => a.id === achado.agenteId);
  if (!anfitriao) return falha("nao_encontrado", "bot anfitrião do quadro");
  const quadro = await deps.repos.quadros.buscarTravado(achado.id);
  if (!quadro) return falha("sem_quadro", "não há quadro");
  const todas = await deps.repos.quadros.tarefas(quadro.id);
  const daqui = todas.map((t) => ({ ...t, nova: false }));
  const saem: TarefaQuadro[] = [];
  for (const ref of p.refs) {
    const r = resolverTarefa(daqui, ref, { prefixo: quadro.prefixo ?? null });
    if ("erro" in r) return falha("nao_encontrado", r.erro);
    const t = todas.find((x) => x.id === r.id)!;
    if (!saem.includes(t)) saem.push(t);
  }
  const codigo = (t: TarefaQuadro) => codigoDaTarefa(quadro.prefixo ?? null, t);
  if (p.autorizacao.tipo === "fala") {
    // A mesma regra do pela_fala (ADA-15, NOD-516): a fala cita a tarefa, ou a tarefa está no contexto da conversa.
    const a = p.autorizacao;
    const citaveis = todas.map((t) => ({ id: t.id, codigo: codigo(t), linearId: t.linearId }));
    for (const t of saem) {
      const r = falaAutorizaTarefa({ falas: a.falas, alvo: { id: t.id, codigo: codigo(t), linearId: t.linearId }, tarefas: citaveis, falasDaConversa: a.falasDaConversa });
      if (!r.ok) return falha("entrada_invalida", r.erro);
    }
  }
  const payload: PayloadPropostaTarefasExclusao = {
    kind: "tarefas_exclusao", quadroId: quadro.id, anfitriaoId: anfitriao.id, anfitriaoNome: anfitriao.nome,
    tarefas: saem.map((t) => ({ id: t.id, codigo: codigo(t), titulo: t.titulo })), revisao: revisaoDe(saem), turnoId: p.turnoId, pedidoPor: deps.escopo.pessoaId,
  };
  const proposta = await deps.repos.propostas.criar({ conversaId: p.conversaId, agenteId: p.agenteId, payload });
  if (!proposta) throw new ErroDeDominio("estado_invalido", { cause: "proposta não criada" });
  const agora = deps.agora();
  // A frase da decisão leva só os códigos (o título pode ter vindo de fora e a frase entra em "Sua vez" e no bot).
  const decisao = await deps.repos.decisoes.criar({ id: proposta.id, tipo: "tarefas_exclusao", agenteId: p.agenteId, conversaId: p.conversaId, turnoId: p.turnoId, prazoDecisaoEm: agora + PRAZO_DECISAO_PADRAO_MS, frase: tituloDaExclusaoDeTarefas(payload).slice(0, 500) });
  const autoria = autoriaDoAgente(deps.escopo, p.agenteId);
  const events: RuntimeEvent[] = [evento(deps.escopo, { kind: "proposta_criada", autoria, agora, conversaId: p.conversaId, turnoId: p.turnoId, dados: { proposta_id: proposta.id, kind: "tarefas_exclusao" } })];
  if (decisao) events.push(evento(deps.escopo, { kind: "decisao_criada", autoria, agora, conversaId: p.conversaId, turnoId: p.turnoId, dados: { decisao_id: decisao.id, tipo: "tarefas_exclusao" } }));
  // Revisão do PR #436: o modo só confirma no turno limpo (como o quadro_exclusao, que nem nasce fora dele). Num turno
  // que leu algo (o quadro, com descrições que podem ter vindo de fora, ou uma página), é sempre o card: excluir não tem
  // Desfazer, e o texto de fora não pode apagar tarefa sem a pessoa ver a lista.
  const porRegra = p.autorizacao.tipo === "limpo" ? await confirmacaoPeloModo(deps, { agenteId: p.agenteId, turnoId: p.turnoId, plano: p.plano ?? null }, { arriscada: true }) : null;
  if (!porRegra) return { data: { ok: true, propostaId: proposta.id, payload, aplicada: false }, events };
  const r = await decidirExclusaoDeTarefas(deps, { decisaoId: proposta.id, recusar: false, executor: p.executor, porRegra, turnoId: p.turnoId, conversaId: p.conversaId });
  return { data: { ok: true, propostaId: proposta.id, payload, aplicada: r.data.aplicado, ...(r.data.obsoleta ? { obsoleta: true as const } : {}) }, events: [...semCard(events), ...(r.events ?? [])] };
}

/**
 * O card decidido (POST decisoes/:id/decidir, ou o modo na mesma chamada). Recusar fecha sem mudar nada; confirmar trava o
 * quadro, confere que as tarefas são as de quando o card nasceu e exclui pelo mesmo lote da tela (mudar_tarefa excluir).
 * A ordem das travas é a do quadro_exclusao: QUADRO e depois PROPOSTA.
 */
export const decidirExclusaoDeTarefas: CasoDeUso<{ decisaoId: string; recusar: boolean; executor: Executor; porRegra?: PorRegra; turnoId?: string; conversaId?: string }, { aplicado: boolean; obsoleta?: true }> = async (deps, input) => {
  const lida = await deps.repos.propostas.buscar(input.decisaoId);
  if (!lida || lida.payload.kind !== "tarefas_exclusao") throw new ErroDeDominio("nao_encontrado", { cause: "exclusão de tarefas" });
  const travado = await deps.repos.quadros.buscarTravado(lida.payload.quadroId);
  const proposta = await deps.repos.propostas.buscarParaAtualizar(input.decisaoId);
  if (!proposta || proposta.payload.kind !== "tarefas_exclusao") throw new ErroDeDominio("nao_encontrado", { cause: "exclusão de tarefas" });
  if (proposta.estado !== "pendente") throw new ErroDeDominio("estado_invalido", { cause: `proposta ${proposta.estado}` });
  const payload = proposta.payload;
  const agora = deps.agora();
  const autoria = autoriaPessoa(deps.escopo);
  const events: RuntimeEvent[] = [];
  const n = payload.tarefas.length;
  const fechar = async (estado: "confirmada" | "recusada", texto: string, recusada: boolean) => {
    const { decisao, sincronizar } = await fecharDecisaoDaProposta(deps, input.decisaoId, agora, input.porRegra);
    if (!decisao) throw new ErroDeDominio("estado_invalido", { cause: "decisão já fechada" });
    await deps.repos.propostas.decidir(proposta.id, estado);
    const msg = await deps.repos.mensagens.criar({ conversaId: proposta.conversaId, autoria, kind: "sistema", assunto: "aprovacao.recibo", texto, confianca: "confiavel" });
    if (msg) events.push(evento(deps.escopo, { kind: "mensagem_criada", autoria, agora, conversaId: proposta.conversaId, dados: { mensagem_id: msg.id, kind: "sistema" } }));
    events.push(evento(deps.escopo, { kind: "decisao_decidida", autoria, agora, conversaId: proposta.conversaId, turnoId: decisao.turnoId, dados: { decisao_id: decisao.id, tipo: "tarefas_exclusao", recusada } }), ...sincronizar);
  };
  if (input.recusar) {
    await fechar("recusada", n === 1 ? `${payload.tarefas[0]!.codigo} mantida.` : "Tarefas mantidas.", true);
    return { data: { aplicado: false }, events };
  }
  const ids = new Set(payload.tarefas.map((t) => t.id));
  const atuais = travado ? (await deps.repos.quadros.tarefas(travado.id)).filter((t) => ids.has(t.id)) : [];
  if (!travado || atuais.length !== ids.size || revisaoDe(atuais) !== payload.revisao) {
    // A tarefa mudou (ou sumiu) depois do pedido: excluir seria apagar o que a pessoa não viu. Fecha como recusada.
    await fechar("recusada", "Não excluí: as tarefas mudaram depois do pedido. Peça de novo se ainda quiser.", true);
    return { data: { aplicado: false, obsoleta: true }, events };
  }
  // A pessoa clicou: ela é a autora. Pelo modo, o bot (ADR-042 claim 4), com o controle total do pedido dela na conversa.
  const autor = input.porRegra ? { tipo: "agente" as const, agenteId: proposta.agenteId } : { tipo: "pessoa" as const };
  const r = await aplicarLoteQuadro(deps, {
    autor, quadro: payload.quadroId, executor: input.executor, ops: payload.tarefas.map((t) => ({ tipo: "mudar_tarefa" as const, tarefa: t.id, excluir: true })),
    ...(input.porRegra ? { turnoId: input.turnoId ?? null, conversaId: input.conversaId ?? null, limite: "total" as const, autorNaConversa: true } : {}),
  });
  if (!r.data.ok) {
    await fechar("recusada", `Não excluí: ${r.data.detalhe}.`.slice(0, 500), true);
    return { data: { aplicado: false, obsoleta: true }, events };
  }
  events.push(...(r.events ?? []));
  await fechar("confirmada", n === 1 ? `${payload.tarefas[0]!.codigo} excluída.` : `${payload.tarefas.map((t) => t.codigo).join(", ")} excluídas.`, false);
  log("info", "nod_tarefas_excluidas", { pelo_modo: input.porRegra !== undefined, n });
  return { data: { aplicado: true }, events };
};
