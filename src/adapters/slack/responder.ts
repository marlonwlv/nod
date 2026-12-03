import type { ChavesDoTenant } from "../cofre/chaves-do-tenant.ts";
import type { ClienteSlack } from "../../contracts/cliente-slack.ts";
import { ErroSlack } from "./erro.ts";
import type { Entrega } from "../../contracts/ponte.ts";
import { dividirEmPartes, paraMrkdwn } from "../../domain/slack/mrkdwn.ts";
import { log } from "../../obs/log.ts";
import type { Escopo } from "../../shared/types.ts";
import type { SaidaAssentarTurno } from "../../use-cases/assentar-turno.ts";
import type { Deps } from "../../use-cases/tipos.ts";
import { botToken } from "../../use-cases/slack/segredos.ts";

/**
 * ADR-200: depois que o turno de uma conversa do Slack assentou (e a tx confirmou), a fala final do bot vai para a
 * thread de onde o pedido veio. Uma vez só (o gancho `depoisDoCommit` da ponte não roda nas tentativas que voltaram).
 * Limite do Slack (429): espera o Retry-After e tenta de novo, até 3 vezes por parte.
 */
export const TEXTO_NAO_TERMINOU = "Não consegui terminar esta resposta. Tente de novo daqui a pouco.";
const TENTATIVAS = 3;
const ESPERA_MAX_S = 30;

export type DepsResposta = {
  dentro<T>(escopo: Escopo, fn: (d: Deps) => Promise<T>): Promise<T>;
  chaves: ChavesDoTenant;
  cliente: ClienteSlack;
  agora(): number;
  /** Só nos testes: não dormir de verdade no Retry-After. */
  dormir?(ms: number): Promise<void>;
};

/** O texto que sai, ou null quando o turno não tem o que dizer no Slack. */
export function textoDaResposta(turno: { estado: string }, entrega: Pick<Entrega, "fala">, falaJaGravada: string | null = null): string | null {
  const fala = entrega.fala.tipo === "texto" ? entrega.fala.texto.trim() : "";
  if (fala !== "") return fala;
  // ADR-067: o driver pode ter entregue a última volta na renovação (fala intermediária) e, para não repeti-la no chat,
  // encerrar com `entrega.fala` vazia. No Slack aquela fala também é a resposta: ela já está confirmada no banco.
  const gravada = falaJaGravada?.trim() ?? "";
  if (turno.estado === "concluido" && gravada !== "") return gravada;
  return turno.estado === "interrompido" ? TEXTO_NAO_TERMINOU : null;
}

export function criarRespostaNoSlack(deps: DepsResposta) {
  const dormir = deps.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function postarComTentativas(token: string, m: { canal: string; texto: string; threadTs: string | null }): Promise<void> {
    for (let tentativa = 1; ; tentativa++) {
      try {
        await deps.cliente.postarMensagem(token, m);
        return;
      } catch (e) {
        if (!(e instanceof ErroSlack) || e.codigo !== "ratelimited" || tentativa >= TENTATIVAS) throw e;
        await dormir(Math.min(e.tentarDepoisS ?? 1, ESPERA_MAX_S) * 1000);
      }
    }
  }

  async function responder(escopo: Escopo, p: { entrega: Entrega; saida: SaidaAssentarTurno }): Promise<void> {
    const pular = (motivo: string): void => {
      log("info", "slack_resposta_pulada", { turno_id: p.entrega.turnoId, motivo });
    };
    const turno = p.saida.turno;
    if (!turno) return pular("turno_ausente");
    if (p.saida.tardia) return pular("entrega_tardia");
    const alvo = await deps.dentro(escopo, async (d) => {
      const thread = await d.repos.slack.threadDaConversa(turno.conversaId);
      if (!thread) return { ok: false as const, motivo: "conversa_sem_thread" };
      const app = await d.repos.slack.appVivoPorId(thread.appId);
      if (!app) return { ok: false as const, motivo: "app_ausente" };
      if (app.estado !== "conectado") return { ok: false as const, motivo: "app_desconectado" };
      const token = await botToken({ repos: d.repos, escopo, agora: deps.agora }, deps.chaves, app.agenteId);
      if (!token) return { ok: false as const, motivo: "token_ausente" };
      const falaId = entregaSemTexto(p.entrega) && turno.estado === "concluido"
        ? await d.repos.mensagens.ultimaFalaDoTurno(turno.id, turno.agenteId)
        : null;
      const falaJaGravada = falaId ? (await d.repos.mensagens.buscar(falaId))?.texto ?? null : null;
      return { ok: true as const, thread, token, falaJaGravada };
    });
    if (!alvo.ok) return pular(alvo.motivo);
    const texto = textoDaResposta(turno, p.entrega, alvo.falaJaGravada);
    if (texto === null) return pular("sem_texto");
    const { thread, token } = alvo;
    // A DM sem thread responde direto na DM; o resto, sempre na thread.
    const threadTs = thread.dm && thread.chaveThread === "dm" ? null : thread.chaveThread;
    for (const parte of dividirEmPartes(paraMrkdwn(texto))) {
      await postarComTentativas(token, { canal: thread.canalId, texto: parte, threadTs });
    }
  }

  return (escopo: Escopo, p: { entrega: Entrega; saida: SaidaAssentarTurno }): Promise<void> =>
    responder(escopo, p).catch((e: unknown) => {
      log("aviso", "slack_resposta_falhou", { turno_id: p.entrega.turnoId, causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
    });
}

function entregaSemTexto(entrega: Entrega): boolean {
  return entrega.fala.tipo !== "texto" || entrega.fala.texto.trim() === "";
}
