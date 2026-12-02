import type { Executor } from "../../contracts/evento.ts";
import { redigirSegredos } from "../../domain/segredos.ts";
import { decidirAcesso } from "../../domain/slack/acesso.ts";
import { linhaDaConversa, regrasDoCanalSlack, type ContextoDoSlack } from "../../domain/slack/entrada-do-turno.ts";
import { podePassar, recebeEventos } from "../../domain/slack/estado-instalacao.ts";
import { ehAgente } from "../../domain/slack/manifesto.ts";
import { EVENTOS_DO_PAINEL, fioDoPainel, rotearEvento, type EventoSlack, type Roteamento } from "../../domain/slack/rotear-evento.ts";
import { conferirAssinaturaSlack } from "../../services/token-slack.ts";
import { casaHashGatilho } from "../../services/token-gatilho.ts";
import { autoriaPessoa, evento, PRAZO_DECISAO_MS } from "../apoio-l7.ts";
import type { CasoDeUso, Deps } from "../tipos.ts";

/**
 * ADR-200: um evento da Events API do Slack, em duas transações.
 *
 * 1. `receberEventoSlack`, ainda dentro dos 3 s que o Slack espera: prova o token do endereço e a assinatura v0, grava
 *    o `event_id` (o dedupe dos reenvios), aplica o estado do app, o roteamento e o acesso, e devolve o que fazer.
 * 2. `abrirTurnoDoSlack`, depois que a rota já respondeu 200: com o contexto buscado no Slack fora da transação (nome
 *    de quem escreveu, canal, thread), liga a thread a uma conversa do bot, grava a linha da conversa e abre o turno.
 *
 * Nada aqui lança para o Slack: todo desfecho é um status HTTP. Um evento que o nod decide não responder ainda é 200
 * (o Slack só reenvia o que não teve 2xx).
 */
export type EntradaEventoSlack = {
  slackAppId: string;
  hash: Buffer;
  timestamp: string | undefined;
  assinatura: string | undefined;
  corpoCru: Buffer;
  corpo: unknown;
  /** O signing secret do bot, lido do cofre (a rota tem as chaves do cofre; o caso de uso não). */
  segredoDeAssinatura(d: Deps, agenteId: string): Promise<string | null>;
};

export type TrabalhoDoSlack = {
  tipo: "turno" | "pedir_liberacao";
  appId: string;
  agenteId: string;
  eventId: string;
  teamId: string | null;
  roteamento: Extract<Roteamento, { tipo: "responder" }>;
  /** ADA-338: o app tem `assistant:write` (é agente de IA): o painel mostra "pensando…" enquanto o turno roda. */
  agente: boolean;
};

/** ADA-338: o painel de agente abriu um fio: os prompts sugeridos saem depois do 200. */
export type FioDoPainel = { appId: string; agenteId: string; canal: string; threadTs: string };

export type SaidaEventoSlack = {
  status: number;
  codigo: "desafio" | "aceito" | "duplicado" | "ignorado" | "nao_permitido";
  desafio?: string;
  trabalho?: TrabalhoDoSlack;
  painel?: FioDoPainel;
};

const NEGADO: SaidaEventoSlack = { status: 401, codigo: "nao_permitido" };
const IGNORADO: SaidaEventoSlack = { status: 200, codigo: "ignorado" };

type Corpo = { type?: unknown; challenge?: unknown; event_id?: unknown; team_id?: unknown; event?: unknown };

export const receberEventoSlack: CasoDeUso<EntradaEventoSlack, SaidaEventoSlack> = async (deps, input) => {
  const app = await deps.repos.slack.appPorHash(input.hash, { travar: true });
  if (!app || app.id !== input.slackAppId || !casaHashGatilho(app.hash, input.hash)) return { data: NEGADO };
  const corpo = (input.corpo && typeof input.corpo === "object" ? input.corpo : {}) as Corpo;

  // A verificação do endereço chega durante o `apps.manifest.create`, antes de o signing secret existir no cofre: o
  // token reservado basta, e responder o desafio não muda nada.
  const segredo = await input.segredoDeAssinatura(deps, app.agenteId);
  if (corpo.type === "url_verification" && segredo === null && app.estado === "criando") {
    return { data: typeof corpo.challenge === "string" ? { status: 200, codigo: "desafio", desafio: corpo.challenge } : NEGADO };
  }
  if (segredo === null) return { data: NEGADO };
  if (conferirAssinaturaSlack(segredo, { timestamp: input.timestamp, assinatura: input.assinatura }, input.corpoCru, deps.agora()) !== "ok") return { data: NEGADO };
  if (corpo.type === "url_verification") {
    return { data: typeof corpo.challenge === "string" ? { status: 200, codigo: "desafio", desafio: corpo.challenge } : IGNORADO };
  }
  if (corpo.type !== "event_callback" || typeof corpo.event_id !== "string" || !corpo.event || typeof corpo.event !== "object") return { data: IGNORADO };
  if (app.teamId && corpo.team_id !== app.teamId) return { data: IGNORADO };

  const agora = deps.agora();
  if (!(await deps.repos.slack.registrarEvento(app.id, corpo.event_id, "ignorado", agora))) return { data: { status: 200, codigo: "duplicado" } };
  await deps.repos.slack.marcarEvento(app.id, agora);
  // A poda roda a cada evento novo, não só nos que viram trabalho: o app recebe toda mensagem dos canais em que está.
  await deps.repos.slack.podarEventos(app.id, agora);
  const ev = corpo.event as EventoSlack;

  if (ev.type === "app_uninstalled" || ev.type === "tokens_revoked") {
    if (podePassar(app.estado, "removido_no_slack")) await deps.repos.slack.mudarApp(app.id, { estado: "removido_no_slack" });
    return { data: IGNORADO };
  }
  if (!recebeEventos(app.estado) || !app.botUserId) {
    await deps.repos.slack.mudarDesfechoDoEvento(app.id, corpo.event_id, "desconectado", null);
    return { data: IGNORADO };
  }
  // ADA-338: o painel de agente. Só o app que já tem `assistant:write` responde (o de antes segue só com DM, menção e
  // thread); o fio aberto ganha os prompts sugeridos; a mudança de canal em foco não muda nada por enquanto.
  if ((EVENTOS_DO_PAINEL as readonly string[]).includes(ev.type)) {
    const fio = ev.type === "assistant_thread_started" && ehAgente(app.escopos) ? fioDoPainel(ev) : null;
    return { data: fio ? { ...IGNORADO, painel: { appId: app.id, agenteId: app.agenteId, canal: fio.canal, threadTs: fio.threadTs } } : IGNORADO };
  }
  const r = rotearEvento(ev, app.botUserId, app.modoResposta);
  if (r.tipo === "ignorar") return { data: IGNORADO };

  const pessoas = await deps.repos.slack.pessoas(app.id);
  const canais = await deps.repos.slack.canais(app.id);
  const acesso = decidirAcesso(
    { quemFala: app.quemFala, ondeFala: app.ondeFala, pessoasLiberadas: pessoas.map((p) => p.slackUserId), canaisLiberados: canais.map((c) => c.canalId), slackDoDono: app.instaladoPor },
    r.quem, { id: r.canal, dm: r.dm },
  );
  if (acesso.tipo === "canal_fora") {
    await deps.repos.slack.mudarDesfechoDoEvento(app.id, corpo.event_id, "canal_fora", null);
    return { data: IGNORADO };
  }
  // seguir_thread: a mensagem sem menção só vale dentro de uma thread que já é conversa do bot.
  if (r.exigeThreadConhecida && !(await deps.repos.slack.thread(app.id, r.canal, r.chaveThread))) return { data: IGNORADO };
  // QA do PR: sem menção (seguir_thread), quem não tem acesso está falando com as pessoas da thread, não com o bot. Pedir
  // liberação aqui postava o C1 na thread a cada mensagem dela; o pedido nasce quando ela mencionar o bot ou mandar DM.
  if (acesso.tipo === "pedir_liberacao" && r.origem === "thread") return { data: IGNORADO };

  const tipo = acesso.tipo === "pode" ? "turno" : "pedir_liberacao";
  await deps.repos.slack.mudarDesfechoDoEvento(app.id, corpo.event_id, tipo === "turno" ? "rodou" : "pedir_liberacao", null, tipo === "turno" ? null : r.quem);
  return { data: { status: 200, codigo: "aceito", trabalho: { tipo, appId: app.id, agenteId: app.agenteId, eventId: corpo.event_id, teamId: app.teamId, roteamento: r, agente: ehAgente(app.escopos) } } };
};

/** No máximo 3 turnos abertos por thread do Slack, como as rotinas por webhook (ADR-139). */
export const ABERTOS_POR_THREAD = 3;

export type EntradaAbrirTurnoSlack = {
  trabalho: TrabalhoDoSlack;
  contexto: ContextoDoSlack;
  /** O conteúdo de fora já emoldurado como dado não confiável (a moldura é do adapter). */
  emoldurado: string;
  executor: Executor;
};

export type SaidaAbrirTurnoSlack =
  | { tipo: "aberto"; turnoId: string; conversaId: string }
  | { tipo: "fila_cheia"; conversaId: string }
  | { tipo: "sem_app" };

export const abrirTurnoDoSlack: CasoDeUso<EntradaAbrirTurnoSlack, SaidaAbrirTurnoSlack> = async (deps, input) => {
  const { trabalho: t, contexto: c } = input;
  const app = await deps.repos.slack.appVivoPorId(t.appId);
  const agente = app ? await deps.repos.agentes.buscar(app.agenteId) : null;
  if (!app || !agente || app.estado !== "conectado") return { data: { tipo: "sem_app" } };
  const r = t.roteamento;

  // O app está travado (FOR UPDATE) na transação do recebimento, não nesta. A thread nova se resolve pelo UNIQUE de
  // slack_threads (quem perde relê e usa a conversa que ganhou); a linha da thread fica travada até o fim desta tx, para
  // dois eventos da mesma thread não contarem os abertos ao mesmo tempo e passarem juntos do teto.
  let thread = await deps.repos.slack.thread(app.id, r.canal, r.chaveThread, { travar: true });
  if (!thread) {
    const conversa = await deps.repos.conversas.criar({ tipo: "propria", agenteId: agente.id, visibility: "privado" });
    if (!conversa) return { data: { tipo: "sem_app" } };
    await deps.repos.slack.ligarThread({ appId: app.id, canalId: r.canal, chaveThread: r.chaveThread, conversaId: conversa.id, dm: r.dm, canalNome: c.canal.nome });
    thread = await deps.repos.slack.thread(app.id, r.canal, r.chaveThread, { travar: true });
    if (!thread) return { data: { tipo: "sem_app" } };
  }
  const conversaId = thread.conversaId;
  if ((await deps.repos.turnos.vivosDaConversa(conversaId)).length >= ABERTOS_POR_THREAD) {
    await deps.repos.slack.mudarDesfechoDoEvento(app.id, t.eventId, "fila_cheia", null);
    return { data: { tipo: "fila_cheia", conversaId } };
  }

  const agora = deps.agora();
  const autoria = autoriaPessoa(deps.escopo.pessoaId, "regra:slack-evento");
  const linha = await deps.repos.mensagens.criar({
    conversaId, autoria, kind: "sistema", assunto: "slack.mensagem",
    // O texto de fora fica na conversa (e volta ao modelo no histórico): os segredos saem antes, como na entrada do turno.
    texto: redigirSegredos(linhaDaConversa(c)), confianca: "nao_confiavel",
  });
  const turno = await deps.repos.turnos.enfileirar({
    conversaId,
    agenteId: agente.id,
    origem: "conversa",
    prazoEm: agora + PRAZO_DECISAO_MS,
    profundidade: 0,
    entradaTexto: `${regrasDoCanalSlack(c)}\n\n${input.emoldurado}`,
    mensagemOrigemId: linha?.id ?? null,
    // ADR-200 (como o webhook da ADR-139): quem escreve no Slack é de fora; o turno nasce não confiável.
    entradaConfianca: "nao_confiavel",
    modelo: agente.modelo,
    harness: agente.harness,
    executor: input.executor,
  });
  if (!turno) return { data: { tipo: "sem_app" } };
  await deps.repos.slack.mudarDesfechoDoEvento(app.id, t.eventId, "rodou", turno.id);
  const events = [evento(deps, "turno_criado", autoria, { turnoId: turno.id, origem: "conversa" }, { conversaId, turnoId: turno.id })];
  if (linha) events.push(evento(deps, "mensagem_criada", autoria, { mensagem_id: linha.id, kind: "sistema" }, { conversaId }));
  return { data: { tipo: "aberto", turnoId: turno.id, conversaId }, events };
};
