/**
 * ADR-203 (regra 1, fase 2; 0199): os despertadores da tarefa. Criar, parar e retomar (pela tela e pelo gerir_quadro) e o
 * disparo do laço do servidor: o comentário do sistema na tarefa ("nod", com o relógio) e o turno do bot que ele acorda —
 * ou a carona no turno dele que já espera na fila da tarefa. Disparar demais pausa (depoisDoDisparo).
 */
import type { Executor, RuntimeEvent } from "../contracts/evento.ts";
import type { OpQuadro } from "../contracts/quadro.ts";
import { entradaDoComentario } from "../domain/comentarios-quadro.ts";
import { colunasDe } from "../domain/colunas.ts";
import { resolverTarefa } from "../domain/quadro.ts";
import { condicaoVale, depoisDoDisparo, tituloDaCondicao, voltaDaCondicao } from "../domain/tarefa-aberta-extras.ts";
import { podeRepassar } from "../domain/profundidade.ts";
import { abrirTurno, acharQuadro, agentesDaPessoa, comMembros, eventoQuadro, experimentoLigado, falhaDoAchado, montarQuadro, paraAgenteDoQuadro, pedidoDaPessoa, type PedidoLote, type ResultadoLote } from "./quadro.ts";
import type { CasoDeUso, Deps } from "./tipos.ts";

const falha = (erro: string, detalhe: string): { data: ResultadoLote } => ({ data: { ok: false, erro, detalhe } as ResultadoLote });

type OpDespertador = Extract<OpQuadro, { tipo: "despertar" | "parar_despertador" | "retomar_despertador" }>;

/** Criar, parar ou retomar um despertador da tarefa (sozinho no lote, sem Desfazer: o inverso é a op contrária). */
export async function mexerNoDespertador(deps: Deps, p: PedidoLote, op: OpDespertador): Promise<{ data: ResultadoLote; events?: RuntimeEvent[] }> {
  if (!(await experimentoLigado(deps))) return falha("experimento_desligado", "o quadro está desligado nos experimentos da pessoa");
  const agentes = await agentesDaPessoa(deps);
  const achado = await acharQuadro(deps, p, agentes);
  if (achado && ("ambiguo" in achado || "semNome" in achado)) { const f = falhaDoAchado(achado, agentes); return falha(f.erro, f.detalhe); }
  if (!achado) return falha("sem_quadro", "não há quadro");
  const q = await deps.repos.quadros.buscar(achado.id);
  if (!q) return falha("sem_quadro", "o quadro sumiu");
  const tarefas = await deps.repos.quadros.tarefas(q.id);
  const achada = resolverTarefa(tarefas, op.tarefa, { prefixo: q.prefixo, colunas: colunasDe(q), agentes: agentes.map(paraAgenteDoQuadro) });
  if ("erro" in achada) return falha(achada.erro.includes("não está no quadro") ? "nao_encontrado" : "entrada_invalida", achada.erro);
  const t = tarefas.find((x) => x.id === achada.id)!;
  const daPessoa = p.autor.tipo === "pessoa" || pedidoDaPessoa(p);
  const bot = p.autor.tipo === "agente" ? p.autor.agenteId : null;
  if (op.tipo === "despertar") {
    // Quem acorda: o bot nomeado, o responsável da tarefa ou o bot que pediu. O bot sozinho só se acorda (ou acorda o
    // responsável da tarefa que é dele); acordar outro bot é a pedido da pessoa.
    const nomeado = op.agente ? agentes.find((a) => a.nome.toLowerCase() === op.agente!.toLowerCase() || a.id === op.agente) : undefined;
    if (op.agente && !nomeado) return falha("entrada_invalida", `não achei o bot ${op.agente}`);
    const agenteId = nomeado?.id ?? t.agenteId ?? bot;
    if (!agenteId) return falha("entrada_invalida", "a tarefa não tem responsável: diga quem acorda (agente)");
    if (!daPessoa && agenteId !== bot) return falha("nao_permitido", "acordar outro bot é a pedido da pessoa; você pode criar um despertador para você mesmo");
    const agora = deps.agora();
    const em = op.em ? Date.parse(op.em) : null;
    // 0200: a condição precisa ser de uma coluna deste quadro (status:<id>); a dos PRs vale sempre.
    if (op.quando?.startsWith("status:") && !colunasDe(q).some((c) => c.id === op.quando!.slice("status:".length))) return falha("entrada_invalida", "essa coluna não está no quadro");
    const tipo = op.quando ? "condicao" as const : op.a_cada_min ? "repeticao" as const : "horario" as const;
    const proximoEm = tipo === "condicao" ? agora : em ?? agora + (op.a_cada_min ?? 0) * 60_000;
    if (proximoEm < agora - 60_000) return falha("entrada_invalida", "em já passou: diga uma hora no futuro");
    const ate = op.ate ? Date.parse(op.ate) : null;
    if (ate !== null && ate <= proximoEm) return falha("entrada_invalida", "ate vem antes da primeira vez");
    // O valor de agora não dispara: o despertador acorda quando a condição PASSA a valer.
    const prs = tipo === "condicao" ? (await deps.repos.quadros.prsDoQuadro(q.id)).filter((x) => x.tarefaId === t.id) : [];
    const ultimo = tipo === "condicao" ? condicaoVale(op.quando!, { status: t.status, prs }) : false;
    const criado = await deps.repos.quadroDespertadores.criar({ tarefaId: t.id, agenteId, tipo, pedido: op.pedido, aCadaMin: op.a_cada_min ?? null, ate, teto: op.teto ?? null, proximoEm, criadoPor: bot, condicao: op.quando ?? null, vale: op.vale ?? (tipo === "repeticao" ? "sempre" : "uma_vez"), aoVencer: op.ao_vencer ?? "encerra", ultimo });
    return { data: { ok: true, quadro: await montarQuadro(deps, q), lote: null, comecaram: [], desfeito: false, despertador: criado.id } as ResultadoLote, events: await comMembros(deps, [eventoQuadro(deps, p, q, null, [t.id])]) };
  }
  const d = await deps.repos.quadroDespertadores.buscar(op.despertador);
  if (!d || d.tarefaId !== t.id) return falha("nao_encontrado", "esse despertador não está nesta tarefa");
  if (!daPessoa && d.agenteId !== bot) return falha("nao_permitido", "o despertador de outro bot é mexido a pedido da pessoa");
  if (op.tipo === "parar_despertador") await deps.repos.quadroDespertadores.apagar(d.id);
  else await deps.repos.quadroDespertadores.pausar(d.id, null, Math.max(d.proximoEm, deps.agora()));
  return { data: { ok: true, quadro: await montarQuadro(deps, q), lote: null, comecaram: [], desfeito: false }, events: await comMembros(deps, [eventoQuadro(deps, p, q, null, [t.id])]) };
}

/**
 * Uma volta do laço para a pessoa: dispara os despertadores vencidos. Cada disparo grava o comentário do sistema e acorda o
 * bot (o turno novo, ou a carona no que espera); depois grava a próxima vez, ou apaga o que acabou.
 */
export const dispararDespertadores: CasoDeUso<{ executor: Executor }, { disparados: number }> = async (deps, input) => {
  const vencidos = await deps.repos.quadroDespertadores.vencidos(deps.agora());
  if (!vencidos.length) return { data: { disparados: 0 } };
  const agentes = await agentesDaPessoa(deps);
  const events: RuntimeEvent[] = [];
  const p: PedidoLote = { autor: { tipo: "pessoa" }, ops: [], executor: input.executor };
  let disparados = 0;
  for (const d of vencidos) {
    const t = await deps.repos.quadros.tarefa(d.tarefaId);
    const agente = agentes.find((a) => a.id === d.agenteId);
    if (!t || !agente) { await deps.repos.quadroDespertadores.apagar(d.id); continue; }
    const agora = deps.agora();
    let texto = `Despertador: ${d.pedido}`;
    // 0200: a condição é olhada a cada volta; dispara na passagem a verdadeiro (não pelo que o próprio bot fez).
    let depoisDaCondicao: ReturnType<typeof voltaDaCondicao> | null = null;
    if (d.tipo === "condicao" && d.condicao) {
      const prs = (await deps.repos.quadros.prsDoQuadro(t.quadroId)).filter((x) => x.tarefaId === t.id);
      const valor = condicaoVale(d.condicao, { status: t.status, prs });
      const mov = d.condicao.startsWith("status:") ? (await deps.repos.quadros.ultimosMovimentos(t.quadroId, 20)).find((m) => m.tarefaId === t.id) : undefined;
      const peloProprioBot = !!mov && mov.autor.tipo === "agente" && mov.autor.agenteId === d.agenteId && mov.para === t.status;
      depoisDaCondicao = voltaDaCondicao(d, valor, agora, peloProprioBot);
      if (!depoisDaCondicao.dispara) {
        if (depoisDaCondicao.fim) await deps.repos.quadroDespertadores.apagar(d.id);
        else await deps.repos.quadroDespertadores.conferiu(d.id, { ultimo: depoisDaCondicao.ultimo, proximoEm: agora + 60_000, disparos: d.disparos });
        continue;
      }
      const qd = d.condicao.startsWith("status:") ? await deps.repos.quadros.buscar(t.quadroId) : null;
      const titulo = tituloDaCondicao(d.condicao, qd ? colunasDe(qd).find((c) => `status:${c.id}` === d.condicao)?.nome : null);
      texto = depoisDaCondicao.prazo ? `O prazo do despertador venceu antes de "${titulo.replace(/^Quando /, "")}": ${d.pedido}` : `${titulo}: ${d.pedido}`;
    }
    // T1 do Paper: o disparo não deixa comentário; é um trabalho da tarefa (o Registro de execução). Se o bot não tiver
    // novidade, os turnos quietos seguidos dobram numa linha ("3 turnos de Dante sem novidade"); se tiver, ele comenta.
    const entrada = entradaDoComentario({ quadroId: t.quadroId, tarefa: t, autorNome: "O nod", texto: `${texto} (o despertador que ${d.criadoPor === d.agenteId ? "você" : "a pessoa"} criou nesta tarefa; sem novidade, não precisa comentar)`, responsavel: true });
    if (podeRepassar(0)) {
      // A carona: o turno do bot que já espera na fila desta tarefa leva o pedido (não abre outro).
      const naFila = await deps.repos.quadroComentarios.turnoNaFila(t.id, agente.id, t.turnoId);
      const juntada = naFila ? await deps.repos.turnos.juntarEntrada(naFila.id, entrada, []) : null;
      if (!juntada) {
        const aberto = await abrirTurno(deps, p, agente, entrada, t.deFora, t);
        if (aberto) {
          events.push(...aberto.events);
          await deps.repos.quadroExecucoes.inserir({ tarefaId: t.id, origem: "despertador", turnoId: aberto.turnoId });
        }
      }
    }
    if (depoisDaCondicao) {
      if (depoisDaCondicao.fim) await deps.repos.quadroDespertadores.apagar(d.id);
      else await deps.repos.quadroDespertadores.conferiu(d.id, { ultimo: depoisDaCondicao.ultimo, proximoEm: agora + 60_000, disparos: d.disparos + 1 });
    } else await deps.repos.quadroDespertadores.disparou(d.id, depoisDoDisparo({ ...d, tipo: d.tipo === "repeticao" ? "repeticao" : "horario" }, agora));
    disparados++;
  }
  return { data: { disparados }, events };
};
