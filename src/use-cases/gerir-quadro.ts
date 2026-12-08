import { createHash } from "node:crypto";
import type { CasoNod } from "../contracts/servicos.ts";
import type { OpQuadro, QuadroDto, ResultadoGerirQuadro } from "../contracts/quadro.ts";
import { LIMITE_ACIONAMENTOS_HORA } from "../domain/freios-quadro.ts";
import type { LinkDeTarefa } from "../contracts/quadro-pela-conversa.ts";
import { ehOpDeTrabalho, lerOps, recusaDoLimite } from "../domain/quadro.ts";
import { ERROS_FALA } from "../domain/fala-da-pessoa.ts";
import { proporColunas } from "./colunas-do-quadro.ts";
import type { IssueLinear } from "../contracts/quadro-importacao.ts";
import { type BuscaDaPrevia, conferirImportacaoDoBot, type FalhaDaImportacao, proporImportacaoLinear } from "./importar-linear.ts";
import { proporExclusaoDoQuadro } from "./quadro-exclusao.ts";
import { proporExclusaoDeTarefas } from "./tarefas-exclusao.ts";
import { JANELA_DO_CONTEXTO } from "../domain/contexto-da-conversa.ts";
import { desfazerAssumir, proporAssumirQuadro } from "./assumir-quadro.ts";
import { autoriaDoAgente } from "./registrar-negacao.ts";
import { acharQuadro, agentesDaPessoa, aplicarLoteQuadro, experimentoLigado, falhaDoAchado, montarQuadro, type PedidoLote, resumoParaBot } from "./quadro.ts";
import { trabalhoDaTarefa, trabalhosParaBot } from "./quadro-execucoes.ts";
import { consultarPelaPorta, vaiParaQuadroDeOutraPessoa } from "./quadro-pessoas.ts";
import type { Deps } from "./tipos.ts";
import type { TrabalhoFeito } from "./quadro.ts";
import type { Turno } from "../contracts/turno.ts";
import { registrarConsultaDoQuadro } from "./trilha-quadro.ts";
import { codigoDoPasso, faltouOBot, fraseParaPessoa, indiceDaRecusa, type ErroDoQuadro } from "../domain/recusa-do-quadro.ts";
import { OPS_QUADROS_DO_BOT, OPS_QUADROS_DO_BOT_DA_PESSOA } from "../contracts/quadros-do-bot.ts";
import { lerOpQuadrosDoBot } from "../domain/quadros-do-bot.ts";
import { aplicarQuadrosDoBot } from "./quadros-do-bot.ts";
import { exibirDoQuadro } from "./raio-x.ts";
import { fraseDasOpcoes } from "../domain/opcoes-do-quadro.ts";

/**
 * gerir_quadro (definido em 2026-10-31, NOD-442, ADR-135): a via do chat das ações `quadro.*`, para QUALQUER bot. É o
 * mesmo aplicarLoteQuadro da tela, com o bot como autor e as ações do lote validadas pelo mesmo lerOp. Os turnos que o
 * lote começa rodam no executor do turno de quem chamou.
 */

const INSTRUCAO: Record<Extract<ResultadoGerirQuadro, { ok: false }>["erro"], string> = {
  // NOD-455 (revisão 6, M1): quem está fora da flag NOD_QUADROS não vê a chave; num quadro de outra pessoa, quem liga é a dona.
  experimento_desligado: "Nada mudou: o quadro não está disponível para esta pessoa (a chave Experimentos → Quadro está desligada ou os quadros ainda não foram liberados para ela; num quadro de outra pessoa, quem liga é a dona). Diga isso a ela.",
  sem_quadro: "Nada mudou.",
  entrada_invalida: "Nada mudou: corrija a ação e chame de novo.",
  nao_encontrado: "Nada mudou: confira o id ou o nome e chame de novo.",
  // NOD-422: as recusas da importação do Linear.
  sem_conector: "Nada foi importado: peça à pessoa o acesso de leitura ao Linear (pedir_acesso, conector linear) e chame de novo depois.",
  // Revisão 6 do PR #630: o Linear fora do ar (prazo, 5xx, rede) é passageiro: pedir_acesso não resolve.
  linear_indisponivel: "Nada foi importado: não é falta de acesso (não chame pedir_acesso). Diga à pessoa que o Linear não respondeu e tente de novo em instantes.",
  // Revisão 4 do PR #630: a busca desligada no servidor não é falta de acesso: pedir_acesso não resolve.
  importacao_indisponivel: "Nada foi importado: não é falta de acesso (não chame pedir_acesso). Diga à pessoa, em uma frase, que este servidor não traz o time do Linear.",
  importacao_em_andamento: "Já há uma importação trazendo neste quadro: espere ela terminar (a linha de progresso está no quadro).",
  demais: "Nada foi importado: chame de novo com filtro sem_backlog, ou pergunte à pessoa qual filtro usar.",
  nao_permitido: "Nada mudou: não é você (nem a pessoa desta conversa) quem decide. Não tente de novo; diga isso a ela.",
  estado_invalido: "Nada mudou: conte à pessoa o motivo; só chame de novo depois que ela resolver.",
  conflito: "Nada mudou: outra mudança chegou antes; leia o quadro e chame de novo.",
};

const recusa = (erro: keyof typeof INSTRUCAO, detalhe: string) => ({ data: { ok: false, erro, instrucao: `${detalhe}. ${INSTRUCAO[erro]}` } as ResultadoGerirQuadro });

/** O que o bot conta à pessoa depois de Repetir, Cancelar ou recado (o número e o estado do trabalho). */
function fraseDoTrabalho(tipo: "repetir_trabalho" | "cancelar_trabalho" | "recado" | "acordar_trabalho", t: TrabalhoFeito): string {
  if (tipo === "acordar_trabalho") return `Trabalho${t.numero !== null ? ` #${t.numero}` : ""} acordado: a volta marcada roda agora, na mesma sessão.`;
  if (tipo === "repetir_trabalho") return `Trabalho #${t.numero} aberto na tarefa (${t.estado === "rodando" ? "rodando" : "na fila"}).`;
  if (tipo === "cancelar_trabalho") {
    const recados = t.cancelados ? ` e ${t.cancelados === 1 ? "o recado que aguardava" : `${t.cancelados} recados que aguardavam`}` : "";
    return t.numero !== null ? `Trabalho #${t.numero} cancelado${recados}. A tarefa ficou na mesma coluna.` : `Nenhum trabalho em andamento: nada a cancelar${recados ? `; cancelei${recados.slice(2)}` : ""}.`;
  }
  if (t.entregue === "novo") return `Sem trabalho em andamento: o recado virou o trabalho #${t.numero}.`;
  return t.entregue === "quando_comecar" ? `Recado entregue ao trabalho #${t.numero}: entra quando ele começar.` : `Recado entregue ao trabalho #${t.numero}: entra no próximo passo dele.`;
}

/** NOD-430: `nod-tarefa:<anfitrião>:<tarefa>` (web/lib/texto-formatado.ts o vira o botão que abre a tarefa no quadro). */
export const linkDaTarefa = (anfitriaoId: string, tarefaId: string) => `nod-tarefa:${anfitriaoId}:${tarefaId}`;

/**
 * O código que a pessoa vê no canto do card (`TarefaDto.codigo`, NOD-416: `ZE-12`; sem número, o do Linear ou `#` e 4 do
 * id). Nunca o título: ele pode ter vindo de fora e o código entra na instrução, fora de cerca (ADR-047/062; revisão 1
 * do PR #627). O título vai só nos dados (`tarefas[].titulo`).
 */
export function linksDasTarefas(q: QuadroDto, ids: ReadonlySet<string>): LinkDeTarefa[] {
  return q.tarefas.filter((t) => ids.has(t.id)).slice(0, 20).map((t) => ({ tarefa_id: t.id, codigo: t.codigo, titulo: t.titulo, link: linkDaTarefa(q.agenteId, t.id) }));
}

/**
 * A pessoa falou com este bot neste turno: conversa ou ligação, de primeira mão e sem procuração (como o
 * ajustar_barra_lateral; revisão 1 do PR #627). Sob procuração, quem pediu foi outro, não a pessoa na conversa.
 */
const naConversa = (t: Pick<Turno, "origem" | "profundidade" | "sobProcuracaoDe">): boolean =>
  (t.origem === "conversa" || t.origem === "ligacao") && t.profundidade === 0 && t.sobProcuracaoDe == null;

/**
 * definido em 2026-12-03 (quadro aceita pedido feito na tarefa): a pessoa falou com este bot neste turno — na conversa
 * (naConversa) ou escrevendo na tela de uma tarefa dele (frente ou tarefa do quadro). O turno da tarefa nasce como
 * retomada (ou delegação) e com a procuração da própria dona, então naConversa o recusava, e o bot pedia que ela fosse à
 * conversa principal dizer uma frase pronta. A volta marcada (a CI, o esperar_comando) também: é uma retomada sem fala, e
 * o pedido que ela continua deixava de valer. Vale o mesmo corte da fala do ADA-15: a mensagem que abriu o turno, ou o
 * trecho de retomadas que ele continua, ou que entrou nele, é texto da própria dona, confiável e sem procuração
 * (falasDaPessoaNoTurno), na conversa própria do bot (a sala, com outras pessoas, fica fora). A procuração de quem
 * participa do quadro e o bot de outro dono seguem fora; fala de bot, página ou card nunca é a mensagem de origem dela.
 */
async function pessoaFalouNoTurno(deps: Deps, turno: Turno, deOutroDono: boolean): Promise<boolean> {
  if (naConversa(turno)) return true;
  if (deOutroDono || turno.origem === "sala" || turno.origem === "peer") return false;
  if (turno.sobProcuracaoDe != null && turno.sobProcuracaoDe !== deps.escopo.pessoaId) return false;
  if ((await deps.repos.conversas.buscar(turno.conversaId))?.tipo !== "propria") return false;
  return (await deps.repos.mensagens.falasDaPessoaNoTurno(turno.id, turno.conversaId)).length > 0;
}

/**
 * O importar_time_linear em fases (revisão do PR #630, item 6): "direto" busca a prévia na própria transação (quem chama o
 * caso inteiro: os testes e o despacho direto); "conferir" para antes da busca e devolve `buscarLinear` para a rota interna
 * buscar FORA da transação; "aplicar" usa o que a busca deu (as issues ou a falha). As outras ações ignoram o modo.
 */
export type ModoImportacao =
  | { fase: "direto" }
  | { fase: "conferir" }
  | { fase: "aplicar"; issues: readonly IssueLinear[] }
  | { fase: "aplicar"; falha: { erro: FalhaDaImportacao; detalhe: string } };

type EntradaGerirQuadro = Parameters<CasoNod<Deps, "gerir_quadro">>[1];
type SaidaGerirQuadro = Awaited<ReturnType<CasoNod<Deps, "gerir_quadro">>>;
/**
 * NOD-443 (revisão 1, achado 1): o turno da tarefa que quem participa pediu nasce sob a procuração dela. O bot da dona,
 * nesse turno, ainda mexe no quadro da dona (o card da própria tarefa): o quadro do turno é dela e quem pediu participa.
 */
async function tarefaDeQuemParticipa(deps: Deps, dono: string, turno: Pick<Turno, "id" | "sobProcuracaoDe">): Promise<boolean> {
  if (dono !== deps.escopo.pessoaId || !turno.sobProcuracaoDe) return false;
  const q = await deps.repos.quadros.doTurno(turno.id);
  return !!q && (await deps.repos.quadros.ehMembro(q.id, turno.sobProcuracaoDe));
}

/** Quem participa e pediu o turno da tarefa (a procuração), ou null: o mesmo corte na consulta e no lote. */
async function procuracaoDoTurno(deps: Deps, dono: string, turno: Pick<Turno, "id" | "sobProcuracaoDe">): Promise<string | null> {
  return turno.sobProcuracaoDe && turno.sobProcuracaoDe !== deps.escopo.pessoaId && (await tarefaDeQuemParticipa(deps, dono, turno)) ? turno.sobProcuracaoDe : null;
}

/**
 * NOD-443 (revisão 2, achado 3): o quadro devolvido traz conteúdo que não é de quem lê (ADR-047). 2026-11-13 (0176): e
 * de onde — "quadro" = só o próprio quadro da pessoa (tarefas e comentários que o Linear ou um turno de fora escreveram);
 * "outra" = o quadro de outra pessoa ou o que outra pessoa pediu. null = nada de fora.
 */
function conteudoDeFora(q: QuadroDto, leitor: string): "quadro" | "outra" | null {
  if (q.voce?.papel === "membro" || (q.dona && q.dona.pessoaId !== leitor)) return "outra";
  if (q.tarefas.some((t) => t.pedidoPor != null && t.pedidoPor !== leitor)) return "outra";
  return q.tarefas.some((t) => t.deFora) || (q.comentarios ?? []).some((c) => c.deFora) ? "quadro" : null;
}

/**
 * 2026-11-13 (0176): o passo só MOVE tarefas que já existem — coluna, prioridade, não iniciar, parar quem estava, ou o
 * terminei. Não escreve texto (título, descrição, pergunta, motivo, PR, labels), não atribui (agente), não cancela nem
 * exclui. É o que um 2º gerir_quadro no turno da pessoa ainda faz depois de ler o próprio quadro dela.
 */
const CAMPOS_DE_MOVER = new Set(["tipo", "tarefa", "status", "prioridade", "sem_iniciar", "parar_anterior"]);
export function soMoveTarefas(ops: readonly OpQuadro[]): boolean {
  return ops.length > 0 && ops.every((o) => {
    if (o.tipo === "terminei") return Object.keys(o).every((k) => k === "tipo" || k === "tarefa");
    if (o.tipo !== "mudar_tarefa") return false;
    if (!Object.entries(o).every(([k, v]) => CAMPOS_DE_MOVER.has(k) || v === undefined)) return false;
    return o.status === undefined || !/^cancel/i.test(o.status.trim());
  });
}

/** 0176: marca o turno que leu conteúdo de fora, com a origem. Não marca o turno que já entrou não confiável. */
async function marcarFora(deps: Deps, turno: Pick<Turno, "id" | "entradaConfianca">, origem: "quadro" | "outra" | null): Promise<void> {
  if (origem && turno.entradaConfianca === "confiavel") await deps.repos.turnos.contaminar(turno.id, deps.agora(), origem);
}

/** Só leitura (acoes vazio): o resumo do quadro e os trabalhos; contamina o turno como a escrita (conteudoDeFora). */
async function consultar(deps: Deps, agenteId: string, quadro: string | undefined, turno: Pick<Turno, "id" | "executor" | "entradaConfianca">, procuracao: string | null): Promise<{ data: ResultadoGerirQuadro }> {
  // Revisão 8 do PR #634 (bloqueante): sob a procuração de quem participa, a consulta acha só o quadro do turno, como o
  // lote (acharQuadro com porProcuracao): nem o quadro de outra pessoa em que a dona participa, nem os outros dela.
  if (procuracao) {
    const q = await acharQuadro(deps, { autor: { tipo: "agente", agenteId }, ops: [], executor: turno.executor, turnoId: turno.id, pedidoPor: procuracao, porProcuracao: true }, []);
    if (!q || "ambiguo" in q || "semNome" in q) return recusa("nao_encontrado", "quadro não encontrado");
    const dto = await montarQuadro(deps, q, procuracao);
    // Sob procuração, o quadro é da dona e quem pediu participa: nunca "só o quadro" de quem fala.
    if (conteudoDeFora(dto, deps.escopo.pessoaId)) await marcarFora(deps, turno, "outra");
    return { data: { ok: true, quadro: resumoParaBot(dto, await trabalhosParaBot(deps, dto.tarefas.map((t) => t.id))), lote_id: null, comecaram: [], instrucao: "Só leitura: nada mudou." } };
  }
  // NOD-455 (decisão 1 da Ada): o quadro de outra pessoa segue o experimento e a flag da DONA (dentro da porta), não os
  // de quem participa; o resumo vai sem os trabalhos (as execuções são da dona). É sempre conteúdo de fora (ADR-047).
  const compartilhado = await consultarPelaPorta(deps, { autor: { tipo: "agente", agenteId }, ops: [], executor: turno.executor, turnoId: turno.id, ...(quadro !== undefined ? { quadro } : {}) });
  if (compartilhado && "ambiguo" in compartilhado) {
    // Os nomes dos quadros de outras pessoas são conteúdo de fora (ADR-047).
    await marcarFora(deps, turno, "outra");
    return recusa("entrada_invalida", compartilhado.ambiguo);
  }
  if (compartilhado) {
    await marcarFora(deps, turno, "outra");
    return { data: { ok: true, quadro: resumoParaBot(compartilhado), lote_id: null, comecaram: [], instrucao: "Só leitura: nada mudou." } };
  }
  if (!(await experimentoLigado(deps))) return recusa("experimento_desligado", "o quadro está desligado nos experimentos da pessoa");
  const agentes = await agentesDaPessoa(deps);
  const achado = await acharQuadro(deps, { autor: { tipo: "agente", agenteId }, ops: [], executor: turno.executor, ...(quadro !== undefined ? { quadro } : {}) }, agentes);
  if (achado && ("ambiguo" in achado || "semNome" in achado)) { const f = falhaDoAchado(achado, agentes); return recusa(f.erro, f.detalhe); }
  if (!achado) return recusa("sem_quadro", "não há quadro: crie com criar_quadro");
  const dto = await montarQuadro(deps, achado);
  await marcarFora(deps, turno, conteudoDeFora(dto, deps.escopo.pessoaId));
  return {
    data: { ok: true, quadro: resumoParaBot(dto, await trabalhosParaBot(deps, dto.tarefas.map((t) => t.id))), lote_id: null, comecaram: [], instrucao: "Só leitura: nada mudou." },
  };
}

const ehOpDosQuadros = (a: unknown): boolean => typeof a === "object" && a !== null && (OPS_QUADROS_DO_BOT as readonly unknown[]).includes((a as { tipo?: unknown }).tipo);

/** As ops dos N quadros pelo chat: uma por chamada; as que mexem no que a pessoa organizou só num turno limpo dela. */
async function opDosQuadros(deps: Deps, input: EntradaGerirQuadro, turno: Turno, limpo: boolean, falou: boolean): Promise<SaidaGerirQuadro> {
  const acoes = input.acoes as unknown[];
  if (acoes.length > 1) return recusa("entrada_invalida", `${String((acoes.find(ehOpDosQuadros) as { tipo: string }).tipo)} vai sozinho na chamada`);
  if (turno.sobProcuracaoDe != null && turno.sobProcuracaoDe !== deps.escopo.pessoaId) return recusa("nao_permitido", "neste turno, o bot só mexe na tarefa que foi pedida a ele");
  const op = lerOpQuadrosDoBot(acoes[0]);
  if ("erro" in op) return recusa("entrada_invalida", `ação 1: ${op.erro}`);
  const daPessoa = (OPS_QUADROS_DO_BOT_DA_PESSOA as readonly string[]).includes(op.tipo) || op.tipo === "criar_projeto" || op.tipo === "editar_projeto" || op.tipo === "restaurar_projeto";
  if (daPessoa && !(falou && limpo)) return recusa("entrada_invalida", `${op.tipo} mexe no que a pessoa organizou: só num turno em que ela falou com você (na conversa ou escrevendo na tarefa) e nada de fora entrou (não numa rotina, pedido de colega ou depois de ler uma página). Não peça que ela mande uma frase pronta: diga o que sugere e faça quando ela pedir`);
  const r = await aplicarQuadrosDoBot(deps, { autor: { tipo: "agente", agenteId: input.agenteId }, anfitriaoId: input.agenteId, conversaId: input.conversaId, turnoId: turno.id, op });
  if (!r.data.ok) return { data: { ok: false, erro: r.data.erro, instrucao: `${r.data.detalhe}. ${INSTRUCAO[r.data.erro]}` }, events: r.events };
  const d = r.data;
  return {
    data: { ok: true, quadro: null, lote_id: null, comecaram: [], instrucao: d.instrucao, ...(d.quadros ? { quadros_do_bot: d.quadros } : {}), ...(d.projeto ? { projeto: d.projeto } : {}), ...(d.quadroId ? { quadro_id: d.quadroId } : {}), ...(d.todos ? { todos: d.todos } : {}) },
    ...(r.events ? { events: r.events } : {}),
  };
}

export const gerirQuadro: CasoNod<Deps, "gerir_quadro"> = async (deps, input) => {
  const r = await gerirQuadroEmFases(deps, input, { fase: "direto" });
  if ("buscarLinear" in r) throw new Error("gerir_quadro direto não devolve busca");
  return r;
};

/**
 * ADA-26: toda recusa ganha a frase para a pessoa (`para_pessoa`, sem a regra interna) e fica na Atividade do bot (uma
 * linha na trilha: só ids e o motivo, ADR-004; `alcance_insuficiente` fica fora das decisões de autorização e não
 * interrompe o turno, porque não passa pelo registrarNegacao).
 */
export const REGRA_QUADRO_RECUSOU = "regra:quadro_recusou" as const;
/**
 * QA-362 (r434): a chave da chamada no turno — o quadro e as ações, como vieram. A mesma chamada repetida no mesmo turno
 * (o modelo chama de novo depois de um timeout, ou manda chamadas iguais em paralelo) é a mesma chamada: sem a chave,
 * cada uma criava outra tarefa igual, outro comentário (que aciona o responsável de novo) etc. A consulta (acoes []) não
 * entra: ler de novo não muda nada e deve trazer o quadro atual. Só os lotes com criar_tarefa ou comentar passam pela chave.
 */
export function chaveDoQuadroNoTurno(quadro: unknown, acoes: unknown): string {
  const h = createHash("sha256").update(`gerir_quadro:${JSON.stringify([quadro ?? null, acoes ?? null])}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** As ops que, repetidas, gravam de novo (outra tarefa, outro comentário que aciona o responsável). As demais já recusam ou não mudam nada na repetição (ex.: responder cai em "não está esperando"). */
const DUPLICAM_SE_REPETIDAS = new Set<unknown>(["criar_tarefa", "comentar"]);

const JA_FEITO_NO_TURNO = "Essa mesma chamada já foi feita neste turno e nada foi feito de novo; o resultado abaixo é o dela. Não chame gerir_quadro outra vez com essas ações: conte à pessoa em uma frase o que mudou.";

export async function gerirQuadroEmFases(deps: Deps, input: EntradaGerirQuadro, modo: ModoImportacao): Promise<SaidaGerirQuadro | { buscarLinear: BuscaDaPrevia }> {
  // QA-362: a repetição espera a primeira commitar (trava do turno + chave) e recebe a resposta dela, sem refazer nada.
  const muda = Array.isArray(input.acoes) && (input.acoes as { tipo?: unknown }[]).some((a) => DUPLICAM_SE_REPETIDAS.has(a?.tipo));
  const chave = muda ? chaveDoQuadroNoTurno(input.quadro, input.acoes) : null;
  if (chave) {
    const anterior = await deps.repos.nativasIdempotencia.travarChamada<ResultadoGerirQuadro>(input.turnoId, chave);
    if (anterior && anterior.ok) return { data: { ...anterior, instrucao: JA_FEITO_NO_TURNO } as ResultadoGerirQuadro };
  }
  const r = await decidirGerirQuadro(deps, input, modo);
  if ("buscarLinear" in r) return r;
  if (r.data.ok) {
    if (chave) await deps.repos.nativasIdempotencia.registrarChamada(input.turnoId, chave, r.data);
    return r;
  }
  // Revisão do PR #8: a tarefa do passo recusado (não a do primeiro). Só o código entra (ADR-047). NOD-516: a frase nunca
  // manda a pessoa pedir de novo citando o código.
  const codigo = codigoDoPasso(input.acoes, indiceDaRecusa(r.data.instrucao));
  const achado = await deps.repos.turnos.buscar(input.turnoId);
  const turno = achado && achado.agenteId === input.agenteId ? achado : null;
  const frase = fraseParaPessoa(r.data.erro as ErroDoQuadro, codigo, faltouOBot(r.data.instrucao));
  if (turno) {
    await deps.repos.trilha.registrar({ agenteId: input.agenteId, turnoId: turno.id, conectorId: null, ferramenta: "gerir_quadro", kind: "negacao", motivo: "alcance_insuficiente", regra: REGRA_QUADRO_RECUSOU, regraVersao: 1, em: deps.agora() });
  }
  if (!frase) return r;
  return { ...r, data: { ...r.data, para_pessoa: frase, instrucao: `${r.data.instrucao} Se não der para seguir, diga à pessoa só isto, em uma frase: "${frase}"` } };
}

async function decidirGerirQuadro(deps: Deps, input: EntradaGerirQuadro, modo: ModoImportacao): Promise<SaidaGerirQuadro | { buscarLinear: BuscaDaPrevia }> {
  const turno = await deps.repos.turnos.buscar(input.turnoId);
  if (!turno || turno.agenteId !== input.agenteId) return recusa("nao_encontrado", "turno de outro bot");
  // ADR-063 entre donos (revisão do PR #612): o quadro é da pessoa do escopo. Um bot de outro dono só mexe nele de
  // primeira mão; numa corrente (profundidade > 0) ou sob a procuração de outra pessoa, a corrente é de um salto.
  const agente = await deps.repos.agentes.buscar(input.agenteId);
  if (!agente) return recusa("nao_encontrado", "bot não encontrado");
  const deOutroDono = agente.ownerId !== deps.escopo.pessoaId || (turno.sobProcuracaoDe != null && turno.sobProcuracaoDe !== deps.escopo.pessoaId);
  if (deOutroDono && turno.profundidade > 0 && !(await tarefaDeQuemParticipa(deps, agente.ownerId, turno))) return recusa("entrada_invalida", "entre donos diferentes, a corrente é de um salto: este turno já veio de outro bot");
  // 2026-12-03: a pessoa falou com você neste turno — na conversa ou na tela da tarefa (pessoaFalouNoTurno).
  const falou = await pessoaFalouNoTurno(deps, turno, deOutroDono);
  // O turno que mandaram parar (troca de responsável, Desfazer, cancelamento) não escreve mais no quadro (revisão rodada 3).
  if (turno.pararSolicitadoEm != null || turno.estado === "interrompido") return recusa("entrada_invalida", "este turno foi parado: a tarefa mudou de mão ou foi desfeita");
  // Limpo = confiável e nada de fora entrou durante o turno (a página lida, o e-mail): o mesmo corte do avisar_pessoa.
  // 0176: `contaminacao` "quadro" = o que entrou foi só o próprio quadro da pessoa (o 1º gerir_quadro deste turno).
  const contaminacao = turno.entradaConfianca === "confiavel" ? await deps.repos.turnos.contaminacao(turno.id) : "outra";
  const limpo = contaminacao === "nenhuma";
  // Revisão 5 do PR #625: `acoes: []` só consulta: o resumo do quadro com o trabalho atual de cada tarefa (a mesma vista
  // da tela, verTrabalhos), sem lote nem Desfazer. Vem antes do lerOps (que recusa a lista vazia).
  if (Array.isArray(input.acoes) && input.acoes.length === 0) {
    const r = await consultar(deps, input.agenteId, input.quadro, turno, await procuracaoDoTurno(deps, agente.ownerId, turno));
    if (r.data.ok && r.data.quadro) await registrarConsultaDoQuadro(deps, r.data.quadro.id, input.agenteId);
    return r;
  }
  // ADA-14 (ADR-153): as ops dos N quadros (listar, abrir, padrão, vincular, projetos) não são lote de um quadro.
  const nQuadros = Array.isArray(input.acoes) ? (input.acoes as unknown[]).findIndex((a) => ehOpDosQuadros(a)) : -1;
  if (nQuadros >= 0) return opDosQuadros(deps, input, turno, limpo, falou);
  const ops = lerOps(input.acoes);
  if ("erro" in ops) return recusa("entrada_invalida", ops.indice >= 0 ? `ação ${ops.indice + 1}: ${ops.erro}` : ops.erro);
  // Quem responde ao bloqueio é a pessoa (revisão do PR #612). O bot só repassa o que ela disse a ele agora, na
  // conversa: turno dela (conversa ou ligação), de primeira mão e confiável — nunca uma tarefa, rotina ou colega.
  // ADA-15 (ADR-154): com `pela_fala`, a autorização fica presa à fala da pessoa (a mensagem dela neste turno), não ao
  // turno limpo: ler o quadro ou o Linear não a anula. Só o bot da própria dona, no turno dela, de primeira mão.
  const comFala = ops.some((o) => "pela_fala" in o && o.pela_fala === true);
  if (comFala && (!falou || deOutroDono)) return recusa("nao_permitido", ERROS_FALA.semFala);
  if (ops.some((o) => o.tipo === "responder" && !o.pela_fala) && !(falou && limpo)) {
    return recusa("entrada_invalida", falou
      ? "responder é a resposta da pessoa: sem pela_fala, só num turno limpo, e este leu algo de fora (o quadro, o Linear, uma página). Se a pessoa respondeu nesta conversa (citando a tarefa ou não, quando a tarefa está na conversa recente), mande o mesmo passo com pela_fala: true; se não der para saber qual tarefa, pergunte a ela qual, com as opções (pedir_a_pessoa)"
      : "responder é a resposta da pessoa: só num turno em que ela falou com você (na conversa ou escrevendo na tarefa), e este não tem fala dela. Pergunte a ela na tarefa (mudar_tarefa só com a pergunta); quando ela responder, na conversa ou na tela da tarefa, você faz");
  }
  // As colunas são da pessoa (ADR-140): o bot só mexe nelas a pedido dela, na conversa — não no turno de uma tarefa,
  // rotina ou pedido de colega (revisão do PR #615, o mesmo corte do Desfazer de lote alheio).
  const COLUNA = new Set(["criar_coluna", "renomear_coluna", "mover_coluna", "remover_coluna", "substituir_colunas", "definir_passagem", "travar_coluna"]);
  // 0161: o catálogo de labels também (o nome de uma label entra no turno das tarefas, como o de uma coluna).
  if (ops.some((o) => o.tipo === "criar_label" || o.tipo === "editar_label" || o.tipo === "remover_label") && !falou) {
    return recusa("entrada_invalida", "as labels do quadro só mudam a pedido da pessoa, num turno em que ela falou com você (na conversa ou escrevendo na tarefa), e este não tem fala dela. Para marcar a tarefa, use uma das labels que já existem");
  }
  if (ops.some((o) => COLUNA.has(o.tipo)) && !falou) {
    return recusa("entrada_invalida", "as colunas só mudam a pedido da pessoa, num turno em que ela falou com você (na conversa ou escrevendo na tarefa), e este não tem fala dela. Não peça que ela mande uma frase pronta: diga o que sugere e faça quando ela pedir");
  }
  // NOD-418: Repetir, Cancelar e recado são da pessoa: o bot só repassa o pedido dela, na conversa, como o responder —
  // turno dela, de primeira mão e limpo. Uma página lida no turno podia mandar repetir (gastar) ou cancelar o trabalho;
  // o recado entra no trabalho como a fala dela.
  const trabalhoOp = ops[0] && ehOpDeTrabalho(ops[0]) ? ops[0] : null;
  // NOD-516: a pessoa que pediu na conversa não repete o pedido citando o código. Num turno dela que leu algo, a fala dela
  // ainda autoriza o passo na tarefa que ela pediu (citada, ou pelo contexto da conversa sem conteúdo de fora além do
  // próprio quadro); o servidor confere em trabalhoDaTarefa. Tarefa, rotina, colega e procuração seguem recusados.
  const procuracaoCedo = await procuracaoDoTurno(deps, agente.ownerId, turno);
  const daPessoaNaConversa = falou && !deOutroDono && !procuracaoCedo;
  // Revisão do PR #436: o recado fica no turno limpo. O texto dele é do bot e entra no trabalho como a fala da pessoa
  // (molduraDoRecado): num turno que leu algo, a página ou a descrição de uma tarefa escreveria por ela.
  const trabalhoPelaFala = !!trabalhoOp && trabalhoOp.tipo !== "recado" && !limpo && daPessoaNaConversa;
  if (trabalhoOp?.tipo === "recado" && falou && !limpo) {
    return recusa("entrada_invalida", "recado é pedido da pessoa e entra no trabalho como a fala dela: só num turno em que ela falou com você e nada de fora entrou (nem o quadro, nem uma página). Diga a ela, em uma frase, que o recado pode ir direto na tarefa, pelo comentário na tela do quadro");
  }
  if (trabalhoOp && !(falou && limpo) && !trabalhoPelaFala) {
    return recusa("entrada_invalida", `${trabalhoOp.tipo} é pedido da pessoa: só num turno em que ela falou com você (na conversa ou escrevendo na tarefa), e este não tem fala dela. Não peça que ela mande uma frase pronta: diga o que sugere e faça quando ela pedir`);
  }
  // NOD-516: o contexto da conversa (as tarefas citadas nas falas recentes dela e deste bot) só vale sem conteúdo de fora
  // além do próprio quadro dela: depois de ler uma página, um e-mail ou o quadro de outra pessoa, só a fala que cita vale.
  const contextoVale = daPessoaNaConversa && contaminacao !== "outra";
  const falasDaConversa = async () => (contextoVale ? deps.repos.mensagens.falasRecentesDaConversa(turno.conversaId, input.agenteId, JANELA_DO_CONTEXTO.falas) : null);
  // NOD-516: excluir não tem Desfazer: no turno da pessoa, vira o card com a lista das tarefas (um clique), nunca "me peça
  // de novo". Fora do turno dela (tarefa, rotina, colega), o lote recusa como antes (o limite normal não exclui).
  // O quadro de outra pessoa vai pela porta (aplicarLoteQuadro), com as regras de quem participa: o cartão é só no da dona.
  const exclui = ops.some((o) => o.tipo === "mudar_tarefa" && o.excluir === true);
  const noQuadroDela = exclui && daPessoaNaConversa && !(await vaiParaQuadroDeOutraPessoa(deps, { autor: { tipo: "agente", agenteId: input.agenteId }, ...(input.quadro !== undefined ? { quadro: input.quadro } : {}), ops, executor: turno.executor }));
  if (noQuadroDela) {
    const soExcluir = ops.every((o) => o.tipo === "mudar_tarefa" && o.excluir === true && Object.keys(o).every((k) => k === "tipo" || k === "tarefa" || k === "excluir" || k === "pela_fala" || k === "mensagem_id"));
    if (!soExcluir) return recusa("entrada_invalida", "excluir vai numa chamada só com passos {tipo: \"mudar_tarefa\", tarefa, excluir: true} (vira o cartão de confirmação com a lista); o resto vai em outra chamada");
    const refs = ops.map((o) => (o as { tarefa: string }).tarefa);
    const falasDoTurno = limpo ? [] : await deps.repos.mensagens.falasDaPessoaNoTurno(turno.id, turno.conversaId, input.agenteId);
    // Sem fala da pessoa no turno (ele não nasceu da mensagem dela) e com algo de fora: a recusa de sempre do limite.
    if (!limpo && falasDoTurno.length === 0) return recusa("entrada_invalida", recusaDoLimite("excluir tarefa (para fechar uma duplicada, mude o status para cancelado, com o motivo)"));
    const autorizacao = limpo ? { tipo: "limpo" as const } : { tipo: "fala" as const, falas: falasDoTurno, falasDaConversa: await falasDaConversa() };
    const ex = await proporExclusaoDeTarefas(deps, { agenteId: input.agenteId, conversaId: input.conversaId, turnoId: turno.id, plano: input.plano ?? null, executor: turno.executor, ...(input.quadro !== undefined ? { quadro: input.quadro } : {}), refs, autorizacao });
    if (!ex.data.ok) return { data: { ok: false, erro: ex.data.erro, instrucao: `${ex.data.detalhe}. ${INSTRUCAO[ex.data.erro]}` }, events: ex.events };
    const lista = ex.data.payload.tarefas.map((t) => t.codigo).join(", ");
    const instrucao = ex.data.aplicada
      ? `Excluí ${lista} (não tem Desfazer). Diga isso em uma frase.`
      : ex.data.obsoleta
        ? `Nada mudou: as tarefas (${lista}) mudaram enquanto o pedido saía. Diga isso e pergunte se ela ainda quer.`
        : `Nada mudou ainda: excluir ${lista} espera a pessoa no card desta conversa (Excluir / Agora não; está também na Sua vez). Diga isso em uma frase e encerre.`;
    return { data: { ok: true, quadro: null, lote_id: null, comecaram: [], proposta_id: ex.data.propostaId, instrucao, ...(ex.data.aplicada ? { aplicada: true } : {}) }, events: ex.events };
  }
  // ADA-18: o Exibir do quadro é preferência da pessoa (só a pedido dela, na conversa, sem Desfazer). O executor é o mesmo
  // caso de uso do PUT /preferencias/quadros/:id/exibir (exibirDoQuadro); o quadro é um dos dela (acharQuadro).
  const exibir = ops[0]?.tipo === "exibir" ? ops[0] : null;
  if (exibir) {
    if (!falou) return recusa("entrada_invalida", "o Exibir do quadro é da pessoa: só a pedido dela, num turno em que ela falou com você");
    if (!(await experimentoLigado(deps))) return recusa("experimento_desligado", "o quadro está desligado nos experimentos da pessoa");
    const agentes = await agentesDaPessoa(deps);
    const achado = await acharQuadro(deps, { autor: { tipo: "agente", agenteId: input.agenteId }, ops, executor: turno.executor, ...(input.quadro !== undefined ? { quadro: input.quadro } : {}) }, agentes);
    if (achado && ("ambiguo" in achado || "semNome" in achado)) { const f = falhaDoAchado(achado, agentes); return recusa(f.erro, f.detalhe); }
    if (!achado) return recusa("sem_quadro", "não há quadro: crie com criar_quadro");
    const { visao, recolhidas, compacto, vista, agrupar, ordenar, inverter, ocultas, propriedades } = exibir;
    await exibirDoQuadro(deps, { quadroId: achado.id, visao, recolhidas, compacto, vista, agrupar, ordenar, inverter, ocultas, propriedades });
    const nomes = { lista: "Lista", colunas: "Colunas", minhas: "Meus cards" } as const;
    const o_que = [visao && `a visão do celular agora é ${nomes[visao]}`, recolhidas !== undefined && `as colunas recolhidas ${recolhidas ? "aparecem" : "somem"}`, compacto !== undefined && `os cards ${compacto ? "ficam compactos" : "voltam ao normal"}`, ...fraseDasOpcoes(exibir)].filter(Boolean).join("; ");
    return { data: { ok: true, quadro: null, lote_id: null, comecaram: [], instrucao: `Feito: ${o_que} (só na tela da pessoa; não tem Desfazer, troca de novo se ela pedir). Diga isso em uma frase.` } };
  }
  // NOD-448 (ADR-140, decisão 3 do Gil): trocar o conjunto inteiro de colunas não sai sozinho — vira o card compacto na
  // conversa e só se aplica quando a pessoa confirma. Os outros passos de coluna saem na hora, com Desfazer.
  const troca = ops[0]?.tipo === "substituir_colunas" ? ops[0] : null;
  if (troca) {
    // A fala literal dela neste turno (não só "turno de conversa"): o turno sujo sem fala dela continua sem propor.
    const comAFalaDela = !limpo && falou && (await deps.repos.mensagens.falasDaPessoaNoTurno(turno.id, turno.conversaId)).length > 0;
    const pr = await proporColunas(deps, {
      autor: { tipo: "agente", agenteId: input.agenteId },
      ...(input.quadro !== undefined ? { quadro: input.quadro } : {}),
      ops, op: troca, executor: turno.executor, agenteId: input.agenteId, conversaId: input.conversaId, turnoId: turno.id,
      // 2026-12-03 (quadro aceita pedido feito na tarefa, o caso da Ada): a troca não sai sozinha, vira o card que só a
      // pessoa confirma (proporColunas nunca aplica). Com a fala literal dela no turno (na conversa ou na frente), a prévia
      // vale mesmo depois de ler o quadro ou uma página: quem decide é o clique dela no card, não o texto que o bot montou.
      profundidade: turno.profundidade, origemConfiavel: limpo || comAFalaDela, autorNaConversa: falou, limite: falou && (limpo || comAFalaDela) ? "total" : "normal",
    });
    if (!pr.data.ok) return { data: { ok: false, erro: pr.data.erro, instrucao: `${pr.data.detalhe}. ${INSTRUCAO[pr.data.erro]}` }, events: pr.events };
    const n = pr.data.payload.movidas.reduce((s, m) => s + m.tarefas, 0);
    return {
      data: {
        ok: true, quadro: null, lote_id: null, comecaram: [], proposta_id: pr.data.propostaId,
        instrucao: `Nada mudou ainda: a troca (${pr.data.payload.depois.map((c) => c.nome).join(" → ")}${n ? `; ${n} ${n === 1 ? "tarefa muda" : "tarefas mudam"} de coluna` : ""}) espera a pessoa no card desta conversa. Diga isso em uma frase e encerre.`,
      },
      events: pr.events,
    };
  }
  // NOD-443 (revisão 2 do PR #628, achado 2): no turno que o pedido de quem participa abriu no bot da dona, o bot age sob
  // a procuração dela (as regras são as de quem pediu) e só na tarefa do turno. Sem isso, o lote sairia como da dona.
  const procuracao = await procuracaoDoTurno(deps, agente.ownerId, turno);
  // NOD-422: trazer um time do Linear vira o card de prévia na conversa; só a pedido da pessoa (não numa tarefa, rotina ou
  // pedido de colega). O servidor busca e aplica depois que ela confirma, num lote só com Desfazer.
  const importar = ops[0]?.tipo === "importar_time_linear" ? ops[0] : null;
  if (importar) {
    if (!falou) return recusa("entrada_invalida", "a importação do Linear só sai a pedido da pessoa, num turno em que ela falou com você. Diga a ela que pode pedir");
    const autor = { tipo: "agente" as const, agenteId: input.agenteId };
    const noQuadro = input.quadro !== undefined ? { quadro: input.quadro } : {};
    if (modo.fase === "conferir") {
      const c = await conferirImportacaoDoBot(deps, { autor, ...noQuadro, op: importar, turnoId: turno.id });
      if (!c.ok) return recusa(c.erro, c.detalhe);
      return { buscarLinear: { cred: c.cred, time: c.time, filtro: c.filtro } };
    }
    if (modo.fase === "aplicar" && "falha" in modo) return recusa(modo.falha.erro, modo.falha.detalhe);
    const pr = await proporImportacaoLinear(deps, {
      autor, ...noQuadro,
      op: importar, agenteId: input.agenteId, conversaId: input.conversaId, turnoId: turno.id,
      ...(modo.fase === "aplicar" && "issues" in modo ? { issues: modo.issues } : {}),
    });
    if (!pr.data.ok) return { data: { ok: false, erro: pr.data.erro, instrucao: `${pr.data.detalhe}. ${INSTRUCAO[pr.data.erro]}` }, events: pr.events };
    const pv = pr.data.payload.previa;
    return {
      data: {
        ok: true, quadro: null, lote_id: null, comecaram: [], proposta_id: pr.data.propostaId,
        instrucao: `Nada mudou ainda: a prévia (${pv.total} ${pv.total === 1 ? "tarefa" : "tarefas"} do time ${pr.data.payload.time}${pv.precisamDeVoce ? `, ${pv.precisamDeVoce} precisam da pessoa` : ""}) espera a pessoa no card desta conversa. Diga isso em uma frase e encerre.`,
      },
      events: pr.events,
    };
  }
  // NOD-422 (PR 2): o quadro assume a esteira. Só a pedido da pessoa, na conversa; vira o card com as rotinas e nada pausa
  // até ela confirmar. O desfazer (reativa só as que o assumir pausou) sai na hora, também só a pedido dela e num turno limpo.
  const assumir = ops[0]?.tipo === "assumir_quadro" ? ops[0] : null;
  if (assumir) {
    if (!falou) return recusa("entrada_invalida", "o quadro só assume a esteira a pedido da pessoa, num turno em que ela falou com você. Diga a ela que pode pedir");
    const noQuadro = input.quadro !== undefined ? { quadro: input.quadro } : {};
    if (assumir.desfazer) {
      if (!limpo) return recusa("entrada_invalida", "desfazer o assumir reativa rotinas: só num turno em que a pessoa falou com você e nada de fora entrou");
      const d = await desfazerAssumir(deps, { autor: { tipo: "agente", agenteId: input.agenteId }, turnoId: turno.id, autoria: autoriaDoAgente(deps.escopo, input.agenteId), ...noQuadro });
      if (!d.data.ok) return { data: { ok: false, erro: d.data.erro, instrucao: `${d.data.detalhe}. ${INSTRUCAO[d.data.erro]}` }, events: d.events };
      const n = d.data.reativadas.length;
      return { data: { ok: true, quadro: null, lote_id: null, comecaram: [], instrucao: `Desfeito: o quadro de ${d.data.anfitriaoNome} deixou de assumir a esteira e ${n === 0 ? "nenhuma rotina precisou voltar" : `${n === 1 ? "1 rotina voltou" : `${n} rotinas voltaram`} a rodar`}. Diga isso em uma frase.` }, events: d.events };
    }
    const pa = await proporAssumirQuadro(deps, { agenteId: input.agenteId, conversaId: input.conversaId, turnoId: turno.id, ...noQuadro });
    if (!pa.data.ok) return { data: { ok: false, erro: pa.data.erro, instrucao: `${pa.data.detalhe}. ${INSTRUCAO[pa.data.erro]}` }, events: pa.events };
    const n = pa.data.payload.rotinas.length;
    return {
      data: {
        ok: true, quadro: null, lote_id: null, comecaram: [], proposta_id: pa.data.propostaId,
        instrucao: `Nada mudou ainda: o quadro de ${pa.data.payload.anfitriaoNome} assumir a esteira (${n === 0 ? "nenhuma rotina a pausar" : `pausar ${n} ${n === 1 ? "rotina" : "rotinas"}`}) espera a pessoa ${pa.data.jaAberto ? "num card já aberto" : "no card desta conversa"}. Diga isso em uma frase e encerre.`,
      },
      events: pa.events,
    };
  }
  // NOD-430: remover o quadro (o do próprio bot ou o de outro bot da pessoa) vira o card 'quadro_exclusao', como o
  // excluir_rotina; no automático/total o modo confirma na hora e volta `aplicada: true`.
  const remover = ops[0]?.tipo === "remover_quadro" ? ops[0] : null;
  if (remover) {
    const ex = await proporExclusaoDoQuadro(deps, {
      agenteId: input.agenteId, conversaId: input.conversaId, turnoId: turno.id, plano: input.plano ?? null, executor: turno.executor,
      ...(input.quadro !== undefined ? { quadro: input.quadro } : {}), ...(remover.bot ? { bot: remover.bot } : {}), naConversa: falou, limpo,
    });
    if (!ex.data.ok) return { data: { ok: false, erro: ex.data.erro, instrucao: `${ex.data.detalhe}. ${INSTRUCAO[ex.data.erro]}` }, events: ex.events };
    const nome = ex.data.payload.anfitriaoNome;
    const instrucao = ex.data.aplicada
      ? `Excluí o quadro de ${nome}: ${nome} voltou a ser um agente comum (a conversa e a memória ficaram). Não tem Desfazer. Diga em uma frase: "Excluí o quadro de ${nome}."`
      : ex.data.obsoleta
        ? `Nada mudou: o quadro de ${nome} mudou enquanto o pedido saía. Diga isso e pergunte se ela ainda quer.`
        : ex.data.jaAberto
          ? `Nada mudou ainda: excluir o quadro de ${nome} já espera a pessoa num card aberto (Excluir / Agora não; está também na Sua vez). Não abri outro. Diga isso em uma frase e encerre.`
          : `Nada mudou ainda: excluir o quadro de ${nome} espera a pessoa no card desta conversa (Excluir / Agora não). Diga isso em uma frase e encerre.`;
    return { data: { ok: true, quadro: null, lote_id: null, comecaram: [], proposta_id: ex.data.propostaId, instrucao, ...(ex.data.aplicada ? { aplicada: true } : {}) }, events: ex.events };
  }
  // 2026-11-13 (0176; quadro: mover em lote): o 1º gerir_quadro do turno devolve o quadro e, se ele tem tarefa escrita
  // pelo Linear ou por um turno de fora, contamina o turno. Antes, o 2º gerir_quadro no MESMO turno da pessoa caía no
  // limite normal ("sozinho você não pode mexer em tarefa de outro") e ela tinha de pedir de novo. Agora, se a única
  // coisa de fora foi o próprio quadro dela e o passo só move tarefas (soMoveTarefas), ele ainda vale como pedido dela.
  // Escrever texto, atribuir, cancelar, excluir, colunas e o resto seguem no limite normal (a injeção pela descrição de
  // uma tarefa só consegue mover cards, e o lote tem Desfazer).
  const base = { autor: { tipo: "agente" as const, agenteId: input.agenteId }, ...(input.quadro !== undefined ? { quadro: input.quadro } : {}), ops, executor: turno.executor };
  const moverPelaPessoa = !limpo && contaminacao === "quadro" && falou && !deOutroDono && !procuracao && !trabalhoOp
    && soMoveTarefas(ops) && !(await vaiParaQuadroDeOutraPessoa(deps, base));
  const pedidoDela = limpo || moverPelaPessoa;
  const pedido: PedidoLote = {
    ...base,
    turnoId: turno.id,
    profundidade: turno.profundidade,
    origemTurno: turno.origem,
    conversaId: input.conversaId,
    origemConfiavel: pedidoDela,
    autorNaConversa: falou,
    ...(procuracao ? { pedidoPor: procuracao, porProcuracao: true } : {}),
    // NOD-430: controle total só a pedido da pessoa, na conversa e num turno limpo; senão o limite normal.
    limite: falou && pedidoDela ? "total" : "normal",
    // ADA-15: as falas da pessoa neste turno (a que o abriu e as que entraram nele), já filtradas no repositório.
    ...(comFala || trabalhoPelaFala ? { falas: await deps.repos.mensagens.falasDaPessoaNoTurno(turno.id, turno.conversaId, input.agenteId) } : {}),
    // NOD-516: as falas recentes da conversa, para o alvo pelo contexto (só sem conteúdo de fora além do próprio quadro).
    ...((comFala || trabalhoPelaFala) && contextoVale ? { falasDaConversa: await falasDaConversa() } : {}),
    ...(trabalhoPelaFala ? { trabalhoPelaFala: true } : {}),
  };
  // NOD-417: comentar numa tarefa do próprio quadro não é lote — grava o comentário e aciona o responsável e os @mencionados
  // (nunca o autor). A escolha entre ele e o comentário de quem participa (NOD-443, D7) é do aplicarLoteQuadro.
  // NOD-418: Repetir, Cancelar e recado não são lote: o trabalho da tarefa.
  const r = trabalhoOp ? await trabalhoDaTarefa(deps, pedido, trabalhoOp) : await aplicarLoteQuadro(deps, pedido);
  if (!r.data.ok) {
    // Revisão 8 do PR #634 (alto): a recusa no quadro de outra pessoa traz o título da tarefa ou o nome da dona, que são
    // conteúdo de fora (ADR-047): contamina o turno como a leitura. O quadro fechado não conta (não devolve nada dele).
    if (!procuracao && (await vaiParaQuadroDeOutraPessoa(deps, pedido))) await marcarFora(deps, turno, "outra");
    return { data: { ok: false, erro: r.data.erro, instrucao: `${r.data.detalhe}. ${INSTRUCAO[r.data.erro]}` }, events: r.events };
  }
  const { quadro, lote, comecaram, desfeito } = r.data;
  // O resultado mostra ao bot o título e a pergunta de cada tarefa: se alguma foi escrita por um turno não confiável
  // (deFora), o turno de quem leu fica contaminado, como no buscar_conversas (ADR-062 §6; revisão rodada 5). NOD-443
  // (revisão 2, achado 3; ADR-047): também o quadro de outra pessoa e o que outra pessoa pediu ou comentou.
  if (quadro) {
    const fora = conteudoDeFora(quadro, deps.escopo.pessoaId);
    await marcarFora(deps, turno, fora && procuracao ? "outra" : fora);
  }
  const feito = r.data.trabalho;
  const partes = [feito ? fraseDoTrabalho(trabalhoOp!.tipo, feito) : r.data.removido ? "Quadro removido: o bot voltou a ser um agente comum (a conversa e a memória ficaram). Não tem Desfazer; para outro quadro, criar_quadro." : desfeito ? "Desfeito." : r.data.comentario ? "Comentário gravado na tarefa." : "Feito."];
  // NOD-416: mudar de quadro não tem lote (nem Desfazer) e não aciona ninguém; o código antigo continua abrindo.
  if (r.data.movida) partes.push(`A tarefa agora é ${r.data.movida.codigo}, no quadro de ${quadro?.agenteNome ?? "destino"} (${r.data.movida.codigoAntigo} continua abrindo). Ninguém começou nada; sem Desfazer: para voltar, mover_quadro de novo.`);
  // Revisão do PR #623: o bot que pôs um responsável sem status pode achar que ele começou (antes da NOD-416 começava).
  // Revisão 3 do PR #623: a criada vem pelo id que o lote devolve (na ordem dos criar_tarefa), não pelo título.
  let k = 0;
  for (const o of ops) {
    if (o.tipo !== "criar_tarefa") continue;
    const id = r.data.criadas?.[k++] ?? null;
    if (!o.agente || o.status) continue;
    const t = id ? quadro?.tarefas.find((x) => x.id === id) : undefined;
    const col = t ? quadro?.colunas.find((c) => c.id === t.status)?.nome : undefined;
    if (t && !t.turnoId) partes.push(`"${t.titulo}" ficou no ${col ?? "Backlog"}; para começar, status afazer (mudar_tarefa).`);
  }
  if (r.data.comentario) {
    const juntados = r.data.juntados ?? 0;
    if (r.data.freados) partes.push(`Ninguém foi acionado: esta tarefa passou de ${LIMITE_ACIONAMENTOS_HORA} acionamentos na última hora (freio). O comentário ficou gravado; diga à pessoa e espere a resposta dela.`);
    else if (!r.data.seguradas) partes.push(comecaram.length ? `Acionou: ${comecaram.map((c) => c.agenteNome).join(", ")}${juntados ? ` (${juntados === 1 ? "um já estava" : `${juntados} já estavam`} na fila para esta tarefa e o comentário se juntou ao trabalho dele)` : ""}.` : "Ninguém foi acionado: o comentário aciona o responsável da tarefa (numa thread, o agente da thread) e os @nomes de outros bots do quadro, nunca quem escreveu; @todos não aciona o responsável.");
  } else if (comecaram.length && !feito) {
    partes.push(`Começaram: ${comecaram.map((c) => c.agenteNome).join(", ")} (cada um recebeu a tarefa como pedido).`);
    // 2026-11-13: o lote grande não descarta nada: todas ficam na coluna pedida e entram na fila da máquina.
    if (comecaram.length > 1) partes.push(`As ${comecaram.length} ficaram na coluna pedida e entraram na fila: começam sozinhas conforme a máquina abre vaga (o card mostra rodando ou "na fila (n de m)"). Não mova de novo.`);
  }
  for (const s of r.data.seguemNaEtapa ?? []) partes.push(`${s.agenteNome} segue trabalhando na etapa de antes (não foi parado): termina o que faz, sem mudar mais o status. Diga isso à pessoa (para parar junto, o mover leva parar_anterior true).`);
  if (r.data.mandadosAgora) partes.push("O comentário entrou no turno em andamento do responsável (lê no próximo passo).");
  // XUM-40: o que o comentário entregou no card (e o que não achou, com o caminho para corrigir).
  if (r.data.entregas?.presos) partes.push(`${r.data.entregas.presos === 1 ? "1 arquivo ficou" : `${r.data.entregas.presos} arquivos ficaram`} nas Entregas do card, guardado${r.data.entregas.presos === 1 ? "" : "s"} pelo nod (toca e abre ali mesmo). Na resposta, diga que está no card; não mande link do GitHub para o arquivo.`);
  if (r.data.entregas?.faltando.length) partes.push(`Não achei estes anexos no seu turno (ou já estão nas Entregas de outra tarefa, de onde não saem): ${r.data.entregas.faltando.join(", ")}. Anexe antes com anexar_midia (na sua pasta) e passe em anexos o id ou o nome que ele devolveu; para juntar ao mesmo comentário, editar não serve: comente de novo só com os anexos.`);
  if (r.data.comentario && "paiId" in r.data.comentario && r.data.comentario.paiId) partes.push(`Ficou na thread ${r.data.comentario.paiId} (para responder nela, responder_a com esse id).`);
  else if (r.data.comentario) partes.push(`Para responder a este comentário na mesma thread: responder_a "${r.data.comentario.id}".`);
  if (r.data.seguradas && r.data.comentario) partes.push("A corrente de bots chegou ao limite: o comentário ficou gravado e ninguém foi acionado.");
  else if (r.data.seguradas) partes.push(`${r.data.seguradas === 1 ? "Uma tarefa ficou" : `${r.data.seguradas} tarefas ficaram`} na coluna pedida, sem começar: a corrente de bots chegou ao limite (bot chamado por bot, sem a pessoa no meio). Diga à pessoa: ela começa pela conversa com você (mudar_tarefa para a mesma coluna, num turno dela).`);
  // ADA-15: o card guarda a fala literal da pessoa, com o link da mensagem; o texto do bot não entra.
  if (comFala && lote) partes.push("A resposta no card é a fala literal da pessoa, com o link para a mensagem; o histórico guarda de qual fala veio.");
  if (r.data.ajustada) partes.push("Um passo de coluna foi para a posição válida mais próxima: as colunas só mudam de lugar dentro do próprio grupo.");
  if (quadro?.cumpridoEm) partes.push(`Meta cumprida: ${quadro.resumo ?? ""}`.trim());
  if (lote && !desfeito) partes.push(`A pessoa vê um Desfazer; para desfazer você mesmo: {tipo: "desfazer", lote: "${lote.id}"}.`);
  // NOD-430: o link de cada tarefa tocada (abre o quadro do anfitrião com ela aberta), para a resposta à pessoa. A movida
  // (NOD-416) não tem lote: o link é o dela no quadro de destino.
  const tocadas = new Set(lote?.tarefaIds ?? (r.data.comentario ? [r.data.comentario.tarefaId] : r.data.movida ? [r.data.movida.tarefaId] : []));
  const tarefas = quadro && !desfeito ? linksDasTarefas(quadro, tocadas) : [];
  if (tarefas.length) partes.push(`Na resposta, cite cada tarefa pelo link (o título de cada uma está em tarefas): ${tarefas.map((t) => `[${t.codigo}](${t.link})`).join(", ")}${quadro && quadro.agenteId !== input.agenteId ? ` (no quadro de ${quadro.agenteNome})` : ""}.`);
  return {
    data: {
      ok: true,
      quadro: quadro ? resumoParaBot(quadro, await trabalhosParaBot(deps, quadro.tarefas.map((t) => t.id))) : null,
      lote_id: lote?.id ?? null,
      comecaram: comecaram.map((c) => ({ tarefa_id: c.tarefaId, agente: c.agenteNome })),
      instrucao: partes.join(" "),
      ...(tarefas.length ? { tarefas } : {}),
      ...(r.data.ajustada ? { ajustada: true } : {}),
      ...(feito ? { trabalho: { numero: feito.numero, estado: feito.estado } } : {}),
      // O código novo estruturado, como a rota devolve em `movida` (paridade, QA do PR #623).
      ...(r.data.movida ? { movida: { tarefa_id: r.data.movida.tarefaId, codigo: r.data.movida.codigo, codigo_antigo: r.data.movida.codigoAntigo } } : {}),
    },
    events: r.events,
  };
}
