import type { ChavesDoTenant } from "../../cofre/chaves-do-tenant.ts";
import type { ClienteSlack } from "../../../contracts/cliente-slack.ts";
import { ErroSlack } from "../../../contracts/cliente-slack.ts";
import { CORPO_MAX_WEBHOOK } from "../../../domain/rotina-webhook.ts";
import { redigirSegredos } from "../../../domain/segredos.ts";
import { conteudoDeFora, LIMITE_CONTEXTO, type ContextoDoSlack } from "../../../domain/slack/entrada-do-turno.ts";
import { log } from "../../../obs/log.ts";
import type { Escopo } from "../../../shared/types.ts";
import { hashDoToken } from "../../../services/token-gatilho.ts";
import { tokenSlackAlegado } from "../../../services/token-slack.ts";
import { abrirTurnoDoSlack, receberEventoSlack, type TrabalhoDoSlack } from "../../../use-cases/slack/receber-evento.ts";
import { botToken, signingSecret } from "../../../use-cases/slack/segredos.ts";
import { envolverNaoConfiavel } from "../../mcp-proxy/moldura.ts";
import type { CtxPublico, Rota } from "../roteador.ts";
import { lerBruto } from "../util.ts";
import { ipDe } from "./conta.ts";
import { executar, type DepsRotasL7 } from "./rotinas.ts";
import { criarLimites } from "./webhook.ts";

/**
 * ADR-200: a rota pública de eventos do Slack, `POST /api/slack/eventos/<token>`, um endereço por app (por bot). Só no
 * modo compartilhado (D2) e só com a flag `canal.slack` ligada para a dona que o token alega.
 *
 * O Slack espera a resposta em 3 s: a rota prova o token e a assinatura, grava o dedupe e decide numa transação curta,
 * responde, e só DEPOIS busca o contexto no Slack (nome de quem escreveu, canal, thread) e abre o turno. O efeito para
 * fora (a resposta na thread) sai depois do turno, pelo `depoisDeAssentar` (src/use-cases/slack/responder.ts).
 */
export type DepsRotasSlack = DepsRotasL7 & {
  chaves: ChavesDoTenant;
  cliente: ClienteSlack;
  /** A flag remota `canal.slack` para a dona (ADR-170). */
  ligadoPara(escopo: Escopo): boolean;
  /** Os testes esperam o trabalho que roda depois do 200 (em produção ninguém espera). */
  aoProcessar?(trabalho: Promise<void>): void;
};

export const TEXTO_FILA_CHEIA = "Ainda estou na resposta anterior desta thread; te respondo logo depois.";
export const TEXTO_PEDI_LIBERACAO = "Ainda não posso falar com você por aqui. Pedi a liberação a quem cuida de mim e respondo nesta thread quando sair.";

function cabecalho(ctx: CtxPublico, nome: string): string | undefined {
  const v = ctx.req.headers[nome];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" && s !== "" ? s : undefined;
}

export function criarRotasSlack(deps: DepsRotasSlack): Rota[] {
  const limites = criarLimites(deps.agora);
  const depsDoCofre = (escopo: Escopo) => (d: { repos: Parameters<typeof signingSecret>[0]["repos"] }) => ({ repos: d.repos, escopo, agora: deps.agora });

  async function postar(escopo: Escopo, agenteId: string, canal: string, threadTs: string | null, texto: string): Promise<void> {
    const token = await executar(deps, escopo, async (d) => ({ data: await botToken(depsDoCofre(escopo)(d), deps.chaves, agenteId) }), undefined);
    if (!token) return;
    await deps.cliente.postarMensagem(token, { canal, texto, threadTs });
  }

  /** Busca o contexto no Slack, fora de transação. Falha de leitura não derruba o turno: segue com o que deu. */
  async function contexto(token: string, t: TrabalhoDoSlack): Promise<ContextoDoSlack> {
    const r = t.roteamento;
    const nomes = new Map<string, string>();
    const nomeDe = async (id: string) => {
      if (!nomes.has(id)) nomes.set(id, await deps.cliente.nomeDoUsuario(token, id).catch(() => id));
      return nomes.get(id) ?? id;
    };
    const canal = r.dm
      ? { id: r.canal, nome: null, proposito: "", topico: "", dm: true }
      : await deps.cliente.infoDoCanal(token, r.canal).then((c) => ({ id: r.canal, nome: c.nome, proposito: c.proposito, topico: c.topico, dm: false }))
        .catch(() => ({ id: r.canal, nome: null, proposito: "", topico: "", dm: false }));
    const anteriores: ContextoDoSlack["anteriores"] = [];
    if (r.responderEm) {
      const msgs = await deps.cliente.mensagensDaThread(token, r.canal, r.responderEm, LIMITE_CONTEXTO + 1).catch(() => []);
      for (const m of msgs) {
        if (m.ts === r.ts) continue;
        anteriores.push({ quem: m.botId ? "(bot)" : m.user ? await nomeDe(m.user) : "(alguém)", texto: m.texto });
      }
    }
    return { quem: { id: r.quem, nome: await nomeDe(r.quem) }, canal, anteriores, texto: r.texto, temAnexo: r.temAnexo, linkDaMensagem: null };
  }

  /** Depois do 200: abre o turno (ou avisa na thread). Erro aqui só vai ao log — o Slack já teve a resposta. */
  async function processar(escopo: Escopo, t: TrabalhoDoSlack): Promise<void> {
    const r = t.roteamento;
    try {
      if (t.tipo === "pedir_liberacao") {
        await postar(escopo, t.agenteId, r.canal, r.responderEm, TEXTO_PEDI_LIBERACAO);
        return;
      }
      const token = await executar(deps, escopo, async (d) => ({ data: await botToken(depsDoCofre(escopo)(d), deps.chaves, t.agenteId) }), undefined);
      if (!token) return;
      const ctx = await contexto(token, t);
      const emoldurado = envolverNaoConfiavel(redigirSegredos(conteudoDeFora(ctx)), "slack", true);
      const saida = await executar(deps, escopo, abrirTurnoDoSlack, { trabalho: t, contexto: ctx, emoldurado, executor: deps.executor?.() ?? "catcher" });
      if (saida.tipo === "fila_cheia") await deps.cliente.postarMensagem(token, { canal: r.canal, texto: TEXTO_FILA_CHEIA, threadTs: r.responderEm });
      log("info", "slack_evento_processado", { desfecho: saida.tipo });
    } catch (e) {
      log("aviso", "slack_evento_falhou", { causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
    }
  }

  async function eventos(ctx: CtxPublico): Promise<void> {
    const token = ctx.params.token ?? "";
    if (ctx.req.headers.origin !== undefined) return ctx.json(403, { codigo: "nao_permitido" });
    const alegado = tokenSlackAlegado(token);
    const dona = alegado ? `${alegado.escopo.tenantId}:${alegado.escopo.pessoaId}` : "";
    if (!limites.passa(ipDe(ctx.req), alegado ? token : null, dona)) {
      ctx.res.setHeader("retry-after", "60");
      return ctx.json(429, { codigo: "limite" });
    }
    if (!alegado) return ctx.json(401, { codigo: "nao_permitido" });
    // Flag desligada: 200 sem fazer nada (o Slack não reenvia e nenhum turno abre). É o interruptor de emergência.
    if (!deps.ligadoPara(alegado.escopo)) return ctx.json(200, { codigo: "desligado" });
    let cru: Buffer;
    try {
      cru = await lerBruto(ctx.req, CORPO_MAX_WEBHOOK);
    } catch (e) {
      if (e instanceof RangeError) return ctx.json(413, { codigo: "corpo_grande" });
      throw e;
    }
    let corpo: unknown = null;
    try {
      corpo = JSON.parse(cru.toString("utf8")) as unknown;
    } catch {
      corpo = null;
    }
    const escopo = alegado.escopo;
    const r = await executar(deps, escopo, receberEventoSlack, {
      slackAppId: alegado.slackAppId,
      hash: hashDoToken(token),
      timestamp: cabecalho(ctx, "x-slack-request-timestamp"),
      assinatura: cabecalho(ctx, "x-slack-signature"),
      corpoCru: cru,
      corpo,
      segredoDeAssinatura: (d, agenteId) => signingSecret(depsDoCofre(escopo)(d), deps.chaves, agenteId),
    });
    if (r.status === 401) limites.recusada(token);
    else limites.provada(token, dona, r.codigo === "aceito");
    log("info", "slack_evento_recebido", { status: r.status, codigo: r.codigo, retry: cabecalho(ctx, "x-slack-retry-num") ?? null });
    if (r.codigo === "desafio") return ctx.json(200, { challenge: r.desafio ?? "" });
    ctx.json(r.status, { codigo: r.codigo });
    if (r.trabalho) {
      const trabalho = processar(escopo, r.trabalho);
      deps.aoProcessar?.(trabalho);
    }
  }

  return [{ metodo: "POST", padrao: /^\/slack\/eventos\/(?<token>[^/]+)$/, publica: true, handler: eventos }];
}
