import type { ChavesDoTenant } from "../../cofre/chaves-do-tenant.ts";
import type { ClienteSlack } from "../../../contracts/cliente-slack.ts";
import { ErroSlack } from "../../slack/erro.ts";
import { CORPO_MAX_WEBHOOK } from "../../../domain/rotina-webhook.ts";
import { redigirSegredos } from "../../../domain/segredos.ts";
import { conteudoDeFora, LIMITE_CONTEXTO, type ContextoDoSlack } from "../../../domain/slack/entrada-do-turno.ts";
import { log } from "../../../obs/log.ts";
import type { Escopo } from "../../../shared/types.ts";
import { hashDoToken } from "../../../services/token-gatilho.ts";
import { tokenSlackAlegado } from "../../../services/token-slack.ts";
import { abrirTurnoDoSlack, receberEventoSlack, type FioDoPainel, type TrabalhoDoSlack } from "../../../use-cases/slack/receber-evento.ts";
import { botToken, signingSecret } from "../../../use-cases/slack/segredos.ts";
import { envolverNaoConfiavel } from "../../mcp-proxy/moldura.ts";
import type { Ctx, CtxPublico, Rota } from "../roteador.ts";
import { lerBruto } from "../util.ts";
import { ipDe } from "./conta.ts";
import { executar, type DepsRotasL7 } from "./rotinas.ts";
import { criarLimites } from "./webhook.ts";
import { randomBytes } from "node:crypto";
import type { RespostaMutacao } from "../../../contracts/api.ts";
import type { CanalSlack } from "../../../contracts/slack.ts";
import { ErroDeDominio } from "../../../domain/erro.ts";
import { aparenciaNoSlack, escoposDoApp, manifestoComAgente, manifestoComAparencia, montarManifesto, PROMPTS_SUGERIDOS } from "../../../domain/slack/manifesto.ts";
import { enviarIcone } from "../../slack/aparencia.ts";
import type { ModoServidor } from "../../../domain/slack/onde-roda.ts";
import {
  assinarEstadoOAuth, cifrarCodeOAuth, codigoDoAppAlegado, conferirEstadoOAuth, cunharCodigoDoApp, decifrarCodeOAuth, estadoOAuthAlegado, hashDoNonce,
  loopbackValido, provaConfere, VALIDADE_CODIGO_APP_MS, VALIDADE_ESTADO_MS, type LoopbackDoApp,
} from "../../../services/token-slack.ts";
import {
  appParaAtualizar, liberarNoSlack, marcarErroDoApp, marcarPedidoAoAdmin, mudarAcessoSlack, mudarModoSlack, registrarAppCriado, registrarInstalacao, removerDoSlack,
  reservarAppSlack, verSlackDoBot,
} from "../../../use-cases/slack/levar.ts";
import { clientSecret, guardarBotToken, guardarCredenciaisDoApp, guardarTokenDeConfiguracao, revogarSegredosDoBot, temTokenDeConfiguracao, tokenDeConfiguracao } from "../../../use-cases/slack/segredos.ts";
import { agenteVisivel } from "../../../use-cases/apoio-l7.ts";
import { lerCookies } from "../util.ts";
import { corpoObjeto } from "./executar-caso.ts";
import { uuid } from "./rotinas.ts";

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
  /** D2: só no compartilhado o Slack alcança o servidor; no local, as rotas da dona explicam o que fazer. */
  modo: ModoServidor;
  /** `NOD_URL_PUBLICA` sem a barra final: o endereço de eventos e o de retorno do OAuth nascem dele. */
  urlPublica: string;
  /**
   * ADA-341: a dona abriu o painel do Slack do bot conectado; o app recebe a foto e os textos de agora se ainda não os
   * tem (em segundo plano, src/adapters/slack/aparencia.ts). Ausente = não confere.
   */
  aparencia?(escopo: Escopo, agenteId: string): void;
  /** Os testes esperam o trabalho que roda depois do 200 (em produção ninguém espera). */
  aoProcessar?(trabalho: Promise<void>): void;
};

export const TEXTO_FILA_CHEIA = "Ainda estou na resposta anterior desta thread; te respondo logo depois.";
/** ADA-338: o status do painel de agente enquanto o turno roda (some sozinho quando a resposta chega na thread). */
export const STATUS_PENSANDO = "está pensando…";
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
      // ADA-338: no painel de agente, o "pensando…" aparece já. É enfeite: falhou, o turno segue igual.
      if (t.tipo === "turno" && t.agente && r.dm && r.responderEm) {
        await deps.cliente.definirStatus(token, { canal: r.canal, threadTs: r.responderEm, status: STATUS_PENSANDO })
          .catch((e: unknown) => log("aviso", "slack_status_falhou", { causa: e instanceof ErroSlack ? e.codigo : (e as Error).name }));
      }
      const ctx = await contexto(token, t);
      const emoldurado = envolverNaoConfiavel(redigirSegredos(conteudoDeFora(ctx)), "slack", true);
      const saida = await executar(deps, escopo, abrirTurnoDoSlack, { trabalho: t, contexto: ctx, emoldurado, executor: deps.executor?.() ?? "catcher" });
      if (saida.tipo === "fila_cheia") await deps.cliente.postarMensagem(token, { canal: r.canal, texto: TEXTO_FILA_CHEIA, threadTs: r.responderEm });
      log("info", "slack_evento_processado", { desfecho: saida.tipo });
    } catch (e) {
      log("aviso", "slack_evento_falhou", { causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
    }
  }

  /** ADA-338: o painel de agente abriu um fio: os prompts sugeridos, depois do 200. Falha só vai ao log. */
  async function mostrarPrompts(escopo: Escopo, fio: FioDoPainel): Promise<void> {
    try {
      const token = await executar(deps, escopo, async (d) => ({ data: await botToken(depsDoCofre(escopo)(d), deps.chaves, fio.agenteId) }), undefined);
      if (!token) return;
      await deps.cliente.definirPromptsSugeridos(token, { canal: fio.canal, threadTs: fio.threadTs, prompts: PROMPTS_SUGERIDOS });
    } catch (e) {
      log("aviso", "slack_prompts_falhou", { causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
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
    if (r.painel) {
      // Fora do `?.()`: com `aoProcessar` ausente (produção), o argumento de `deps.aoProcessar?.(x())` nem é avaliado.
      const prompts = mostrarPrompts(escopo, r.painel);
      deps.aoProcessar?.(prompts);
    }
  }

  return [
    ...(deps.modo === "compartilhado" ? [{ metodo: "POST" as const, padrao: /^\/slack\/eventos\/(?<token>[^/]+)$/, publica: true as const, handler: eventos }] : []),
    ...rotasDaDona(deps),
  ];
}

/** O cookie que prende o retorno do OAuth ao navegador que começou a instalação. */
export const COOKIE_SLACK = "nod_slack_oauth";
export const CAMINHO_RETORNO = "/api/slack/instalar/retorno";
const ID_SLACK = /^[A-Z0-9]{2,40}$/;

function rotasDaDona(deps: DepsRotasSlack): Rota[] {
  const seguro = deps.urlPublica.startsWith("https://");
  const atributos = `HttpOnly; SameSite=Lax; Path=/api/slack/instalar${seguro ? "; Secure" : ""}`;
  const cofre = (escopo: Escopo, d: { repos: Parameters<typeof signingSecret>[0]["repos"] }) => ({ repos: d.repos, escopo, agora: deps.agora });
  const redirectUri = () => `${deps.urlPublica}${CAMINHO_RETORNO}`;

  /**
   * Antes de tudo: o servidor precisa ser público (D2) e a flag ligada; quem fala com o Slack (levar, reenviar, ler os
   * canais) precisa também do endereço público. Vale para TODA rota da dona que muda algo: com a flag desligada nada
   * muda, e no servidor local a recusa é a frase do D2, não um "não encontrado".
   */
  function exigirDisponivel(escopo: Escopo, o: { precisaUrl?: boolean } = {}): void {
    if (deps.modo !== "compartilhado") throw new ErroDeDominio("slack_so_compartilhado");
    if (!deps.ligadoPara(escopo)) throw new ErroDeDominio("nao_permitido", { cause: "canal.slack desligado" });
    if (o.precisaUrl !== false && deps.urlPublica === "") throw new ErroDeDominio("slack_sem_config", { cause: "NOD_URL_PUBLICA ausente" });
  }

  /**
   * O link de consentimento do Slack para este app. O state assinado vale 10 min e uma vez só (o nonce vai ao banco,
   * 0192). Na web, o nonce também vai num cookie; pelo app (ADA-338), o state leva o loopback do processo principal.
   */
  async function linkDeInstalacao(ctx: Ctx, agenteId: string, slackAppId: string, clientId: string, app: LoopbackDoApp | null): Promise<string> {
    const segredo = await executar(deps, ctx.escopo, async (d) => ({ data: await clientSecret(cofre(ctx.escopo, d), deps.chaves, agenteId) }), undefined);
    if (!segredo) throw new ErroDeDominio("slack_sem_config", { cause: "client secret ausente" });
    const nonce = randomBytes(18).toString("base64url");
    const expira = deps.agora() + VALIDADE_ESTADO_MS;
    await executar(deps, ctx.escopo, async (d) => {
      await d.repos.slack.registrarEstadoOAuth({ appId: slackAppId, nonceHash: hashDoNonce(nonce), modo: app ? "app" : "web", desafio: app?.desafio ?? null, expiraEm: expira }, deps.agora());
      return { data: null };
    }, undefined);
    const state = assinarEstadoOAuth(segredo, { escopo: ctx.escopo, slackAppId, nonce, expira, ...(app ? { app } : {}) });
    const url = new URL("https://slack.com/oauth/v2/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("scope", escoposDoApp().join(","));
    url.searchParams.set("redirect_uri", redirectUri());
    url.searchParams.set("state", state);
    if (!app) ctx.res.setHeader("set-cookie", `${COOKIE_SLACK}=${nonce}; Max-Age=${VALIDADE_ESTADO_MS / 1000}; ${atributos}`);
    ctx.res.setHeader("cache-control", "no-store");
    return url.toString();
  }

  /**
   * ADA-338: o pedido veio do app do Mac/Windows? A página manda `{ app: { porta, estado } }` (o loopback que o processo
   * principal abriu) e o desafio do segredo de troca no cabeçalho. Sem `app`, é a web de sempre (cookie).
   */
  async function loopbackDoPedido(ctx: Ctx): Promise<LoopbackDoApp | null> {
    const corpo = corpoObjeto(await ctx.corpo().catch(() => ({})));
    if (corpo.app === undefined || corpo.app === null) return null;
    const a = corpoObjeto(corpo.app);
    const h = ctx.req.headers["x-nod-app-desafio"];
    const l = loopbackValido(a.porta, a.estado, Array.isArray(h) ? h[0] : h);
    if (!l) throw new ErroDeDominio("entrada_invalida", { cause: "loopback do app" });
    return l;
  }

  const bot = (ctx: Ctx) => uuid(ctx.params.id, "id");

  return [
    {
      metodo: "GET",
      padrao: /^\/slack\/configuracao$/,
      async handler(ctx) {
        const tem = await executar(deps, ctx.escopo, async (d) => ({ data: await temTokenDeConfiguracao(cofre(ctx.escopo, d)) }), undefined);
        ctx.json(200, { disponivel: deps.modo === "compartilhado", ligado: deps.ligadoPara(ctx.escopo), temConfiguracao: tem });
      },
    },
    {
      // O cartão de 3 passos: a pessoa cola o refresh token do App Configuration Token. Renovamos na hora: prova que vale
      // e guarda o par novo (o que ela colou deixa de valer no Slack, e o refresh passa a girar sozinho).
      metodo: "POST", acao: "slack.guardar_configuracao",
      padrao: /^\/slack\/configuracao$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo);
        const corpo = corpoObjeto(await ctx.corpo());
        const refresh = typeof corpo.refreshToken === "string" ? corpo.refreshToken.trim() : "";
        if (!/^xoxe-[A-Za-z0-9-]{10,400}$/.test(refresh)) throw new ErroDeDominio("entrada_invalida", { cause: "refresh token" });
        let novo;
        try {
          novo = await deps.cliente.rotacionarTokenDeConfiguracao(refresh, deps.agora());
        } catch (e) {
          throw new ErroDeDominio("slack_recusou", { cause: e });
        }
        await executar(deps, ctx.escopo, async (d) => ({ data: await guardarTokenDeConfiguracao(cofre(ctx.escopo, d), deps.chaves, novo) }), undefined);
        const r: RespostaMutacao = { ok: true, ids: {} };
        ctx.json(200, r);
      },
    },
    {
      metodo: "GET",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)$/,
      async handler(ctx) {
        const agenteId = bot(ctx);
        const { vista, token } = await executar(deps, ctx.escopo, async (d) => {
          const v = (await verSlackDoBot(d, { agenteId, modo: deps.modo })).data;
          const t = v.pedidos.length > 0 && v.app?.estado === "conectado" ? await botToken(cofre(ctx.escopo, d), deps.chaves, agenteId) : null;
          return { data: { vista: v, token: t } };
        }, undefined);
        // Os nomes de quem pediu vêm do Slack na hora (não guardamos nome de quem não foi liberado); falhou, fica o id.
        const pedidos = await Promise.all(vista.pedidos.slice(0, 10).map(async (p) => ({
          ...p, nome: token ? await deps.cliente.nomeDoUsuario(token, p.slackUserId).catch(() => p.slackUserId) : p.slackUserId,
        })));
        ctx.res.setHeader("cache-control", "no-store");
        const ligado = deps.ligadoPara(ctx.escopo);
        if (ligado && vista.app?.estado === "conectado") deps.aparencia?.(ctx.escopo, agenteId);
        ctx.json(200, { ...vista, pedidos, ligado });
      },
    },
    {
      // "Levar ao Slack": reserva o app (o endereço de eventos já vale), cria o app pelo manifesto e devolve o link de
      // consentimento. O app reservado fica em `criando` até o Slack responder; falhou, vai a `erro` e a tela oferece de novo.
      metodo: "POST", acao: "slack.levar",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/levar$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo);
        const agenteId = bot(ctx);
        const loopback = await loopbackDoPedido(ctx);
        const reserva = await executar(deps, ctx.escopo, reservarAppSlack, { agenteId, modo: deps.modo });
        let app = reserva.app;
        if (!reserva.jaExistia) {
          const agente = await executar(deps, ctx.escopo, async (d) => ({ data: await agenteVisivel(d.repos, agenteId) }), undefined);
          const config = await executar(deps, ctx.escopo, async (d) => ({ data: await tokenDeConfiguracao(cofre(ctx.escopo, d), deps.chaves, deps.cliente) }), undefined)
            .catch(async (e: unknown) => {
              await executar(deps, ctx.escopo, marcarErroDoApp, { slackAppId: app.id });
              throw e;
            });
          const manifesto = montarManifesto({
            nome: agente.nome, titulo: agente.titulo, descricao: agente.descricao, urlEventos: `${deps.urlPublica}/api/slack/eventos/${reserva.token}`, urlRetornoOAuth: redirectUri(),
          });
          let criado;
          try {
            criado = await deps.cliente.criarApp(config, manifesto);
          } catch (e) {
            await executar(deps, ctx.escopo, marcarErroDoApp, { slackAppId: app.id });
            throw new ErroDeDominio("slack_recusou", { cause: e });
          }
          app = await executar(deps, ctx.escopo, async (d) => {
            await guardarCredenciaisDoApp(cofre(ctx.escopo, d), deps.chaves, agenteId, criado.credenciais);
            return registrarAppCriado(d, { slackAppId: app.id, appId: criado.appId, clientId: criado.credenciais.clientId });
          }, undefined);
          // ADA-341: o manifesto não define ícone; a foto do bot entra pelo apps.icon.set. Falhou, o app segue sem ela.
          await enviarIcone(deps.cliente, config, criado.appId, agente);
        }
        if (app.estado === "conectado" || app.estado === "criando") return ctx.json(200, { ok: true, ids: { slackAppId: app.id, estado: app.estado } });
        if (!app.clientId) throw new ErroDeDominio("estado_invalido");
        const url = await linkDeInstalacao(ctx, agenteId, app.id, app.clientId, loopback);
        ctx.json(200, { ok: true, ids: { slackAppId: app.id, estado: app.estado, url } });
      },
    },
    {
      // "Pedi ao admin" / "Reenviar": registra a data e devolve um link novo (o state anterior pode ter vencido).
      metodo: "POST", acao: "slack.reenviar_pedido",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/pedido-admin$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo);
        const loopback = await loopbackDoPedido(ctx);
        const app = await executar(deps, ctx.escopo, marcarPedidoAoAdmin, { agenteId: bot(ctx) });
        if (!app.clientId) throw new ErroDeDominio("estado_invalido");
        const url = await linkDeInstalacao(ctx, app.agenteId, app.id, app.clientId, loopback);
        ctx.json(200, { ok: true, ids: { slackAppId: app.id, estado: app.estado, url } });
      },
    },
    {
      // ADA-338 "Atualizar no Slack" (o convite do app de antes do agente de IA): soma ao manifesto do Slack o painel de
      // agente, o escopo e os eventos novos, sem mexer no endereço de eventos, e devolve o link de reinstalação. Até a
      // pessoa reinstalar, o app segue como estava (DM, menção e thread): nada aqui muda o estado dele.
      metodo: "POST", acao: "slack.atualizar_app",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/atualizar$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo);
        const loopback = await loopbackDoPedido(ctx);
        const app = await executar(deps, ctx.escopo, appParaAtualizar, { agenteId: bot(ctx) });
        const agente = await executar(deps, ctx.escopo, async (d) => ({ data: await agenteVisivel(d.repos, app.agenteId) }), undefined);
        const config = await executar(deps, ctx.escopo, async (d) => ({ data: await tokenDeConfiguracao(cofre(ctx.escopo, d), deps.chaves, deps.cliente) }), undefined);
        try {
          const atual = await deps.cliente.exportarManifesto(config, app.appId);
          // ADA-341: junto com o agente de IA, a cara de agora do bot (nome, título e descrição) e a foto.
          await deps.cliente.atualizarApp(config, app.appId, manifestoComAparencia(manifestoComAgente(atual), aparenciaNoSlack(agente)));
        } catch (e) {
          throw new ErroDeDominio("slack_recusou", { cause: e });
        }
        await enviarIcone(deps.cliente, config, app.appId, agente);
        const url = await linkDeInstalacao(ctx, app.agenteId, app.id, app.clientId, loopback);
        ctx.json(200, { ok: true, ids: { slackAppId: app.id, estado: app.estado, url } });
      },
    },
    {
      metodo: "GET",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/canais$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo);
        const agenteId = bot(ctx);
        const token = await executar(deps, ctx.escopo, async (d) => {
          const v = await verSlackDoBot(d, { agenteId, modo: deps.modo });
          if (v.data.app?.estado !== "conectado") return { data: null };
          return { data: await botToken(cofre(ctx.escopo, d), deps.chaves, agenteId) };
        }, undefined);
        if (!token) return ctx.json(200, { canais: [] });
        try {
          ctx.json(200, { canais: (await deps.cliente.listarCanais(token)).slice(0, 500) });
        } catch (e) {
          throw new ErroDeDominio("slack_recusou", { cause: e });
        }
      },
    },
    {
      metodo: "PATCH", acao: "slack.mudar_acesso",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/acesso$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo, { precisaUrl: false });
        const c = corpoObjeto(await ctx.corpo());
        const canais = Array.isArray(c.canais) ? c.canais.slice(0, 200).map((x) => corpoObjeto(x)).map((x): CanalSlack => ({ canalId: String(x.canalId ?? ""), nome: String(x.nome ?? ""), privado: x.privado === true })) : undefined;
        const pessoas = Array.isArray(c.pessoas) ? c.pessoas.slice(0, 500).map((x) => corpoObjeto(x)).map((x) => ({ slackUserId: String(x.slackUserId ?? ""), nome: String(x.nome ?? "") })) : undefined;
        const r = await executar(deps, ctx.escopo, mudarAcessoSlack, {
          agenteId: bot(ctx),
          ...(typeof c.quemFala === "string" ? { quemFala: c.quemFala as never } : {}),
          ...(typeof c.ondeFala === "string" ? { ondeFala: c.ondeFala as never } : {}),
          ...(canais ? { canais } : {}),
          ...(pessoas ? { pessoas } : {}),
        });
        const resposta: RespostaMutacao = { ok: true, ids: { slackAppId: r.app.id } };
        ctx.json(200, resposta);
      },
    },
    {
      metodo: "PATCH", acao: "slack.mudar_modo",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/modo$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo, { precisaUrl: false });
        const c = corpoObjeto(await ctx.corpo());
        const r = await executar(deps, ctx.escopo, mudarModoSlack, { agenteId: bot(ctx), modo: c.modo as never });
        const resposta: RespostaMutacao = { ok: true, ids: { slackAppId: r.app.id } };
        ctx.json(200, resposta);
      },
    },
    {
      // C2: "Liberar para o time" ou "Só para <pessoa>".
      metodo: "POST", acao: "slack.liberar_pessoa",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)\/liberar$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo, { precisaUrl: false });
        const c = corpoObjeto(await ctx.corpo());
        const para = c.para === "time" ? "time" : "pessoa";
        const r = await executar(deps, ctx.escopo, liberarNoSlack, {
          agenteId: bot(ctx), para,
          ...(typeof c.slackUserId === "string" ? { slackUserId: c.slackUserId } : {}),
          ...(typeof c.nome === "string" ? { nome: c.nome } : {}),
        });
        const resposta: RespostaMutacao = { ok: true, ids: { slackAppId: r.app.id } };
        ctx.json(200, resposta);
      },
    },
    {
      // Tirar do Slack: para de valer na hora (o app vira removido e os segredos saem do cofre); apagar o app no Slack
      // é o melhor esforço, depois (sem token de configuração, o app fica lá, mudo).
      metodo: "DELETE", acao: "slack.remover",
      padrao: /^\/slack\/bots\/(?<id>[^/]+)$/,
      async handler(ctx) {
        exigirDisponivel(ctx.escopo, { precisaUrl: false });
        const agenteId = bot(ctx);
        const { app } = await executar(deps, ctx.escopo, async (d) => {
          const r = await removerDoSlack(d, { agenteId });
          await revogarSegredosDoBot(cofre(ctx.escopo, d), agenteId);
          return r;
        }, undefined);
        let apagado = false;
        if (app.appId) {
          try {
            const config = await executar(deps, ctx.escopo, async (d) => ({ data: await tokenDeConfiguracao(cofre(ctx.escopo, d), deps.chaves, deps.cliente) }), undefined);
            await deps.cliente.apagarApp(config, app.appId);
            apagado = true;
          } catch (e) {
            log("aviso", "slack_apagar_app_falhou", { causa: e instanceof ErroSlack ? e.codigo : (e as Error).name });
          }
        }
        const resposta: RespostaMutacao = { ok: true, ids: { slackAppId: app.id, apagadoNoSlack: apagado ? "sim" : "nao" } };
        ctx.json(200, resposta);
      },
    },
    {
      // O retorno do consentimento. Pública (o Slack redireciona o navegador; o escopo vem do state, provado pelo client
      // secret do app e consumido uma vez no banco). Web: o cookie do navegador que começou prende o retorno e ele termina
      // num redirect para a tela do bot. App (ADA-338): não instala nada; entrega ao loopback do app um código de uso
      // único, e só a troca com a prova (POST /slack/instalar/trocar) instala.
      metodo: "GET",
      padrao: /^\/slack\/instalar\/retorno$/,
      publica: true,
      async handler(ctx) {
        const q = new URL(ctx.req.url ?? "/", "http://127.0.0.1").searchParams;
        const alegado = estadoOAuthAlegado(q.get("state"));
        let loopback: LoopbackDoApp | null = null;
        const redirecionar = (destino: string) => {
          ctx.res.writeHead(302, { location: destino, "set-cookie": `${COOKIE_SLACK}=; Max-Age=0; ${atributos}`, "cache-control": "no-store", "referrer-policy": "no-referrer" });
          ctx.res.end();
        };
        const voltar = (resultado: string, agenteId?: string) => {
          // Só depois de provado o state o loopback é de confiança: a porta e o estado vêm do state assinado.
          if (loopback) {
            const u = new URL(`http://127.0.0.1:${loopback.porta}/retorno`);
            u.searchParams.set("estado", loopback.estado);
            u.searchParams.set("erro", resultado);
            return redirecionar(u.toString());
          }
          redirecionar(`/${agenteId ? `?bot=${agenteId}&` : "?"}slack=${resultado}`);
        };
        if (deps.modo !== "compartilhado" || !alegado || !deps.ligadoPara(alegado.escopo)) return voltar("recusado");
        const escopo = alegado.escopo;
        const nonce = lerCookies(ctx.req)[COOKIE_SLACK];
        try {
          const alvo = await executar(deps, escopo, async (d) => {
            const app = await d.repos.slack.appVivoPorId(alegado.slackAppId);
            if (!app || !app.clientId) return { data: null };
            const segredo = await clientSecret(cofre(escopo, d), deps.chaves, app.agenteId);
            return { data: segredo ? { app, segredo } : null };
          }, undefined);
          const provado = alvo ? conferirEstadoOAuth(alvo.segredo, q.get("state") ?? "", nonce, deps.agora()) : null;
          if (!alvo || !provado) return voltar("recusado");
          loopback = provado.app ?? null;
          // Uso único (ADA-338): o mesmo state, de novo (um link reaproveitado, o voltar do navegador), é recusado.
          const consumido = await executar(deps, escopo, async (d) => ({ data: await d.repos.slack.consumirEstadoOAuth(alvo.app.id, hashDoNonce(provado.nonce), deps.agora()) }), undefined);
          if (!consumido || consumido.modo !== (loopback ? "app" : "web")) return voltar("recusado");
          // Defesa em profundidade (revisão /codex): o desafio do state assinado tem de ser o que o banco guardou no link.
          if (loopback && consumido.desafio !== loopback.desafio) return voltar("recusado");
          const agenteId = alvo.app.agenteId;
          if (q.has("error")) return voltar(q.get("error") === "access_denied" ? "cancelado" : "recusado", agenteId);
          const code = q.get("code") ?? "";
          if (code === "" || code.length > 512) return voltar("recusado", agenteId);
          if (loopback) {
            const c = cunharCodigoDoApp(escopo);
            await executar(deps, escopo, async (d) => {
              await d.repos.slack.guardarCodigoDoApp(consumido.id, { codigoHash: c.hash, codeCifrado: cifrarCodeOAuth(alvo.segredo, code), expiraEm: deps.agora() + VALIDADE_CODIGO_APP_MS });
              return { data: null };
            }, undefined);
            const u = new URL(`http://127.0.0.1:${loopback.porta}/retorno`);
            u.searchParams.set("estado", loopback.estado);
            u.searchParams.set("codigo", c.codigo);
            log("info", "slack_instalar_app_loopback", { slack_app_id: alvo.app.id });
            return redirecionar(u.toString());
          }
          const inst = await deps.cliente.trocarCodigoOAuth({ clientId: alvo.app.clientId ?? "", clientSecret: alvo.segredo, code, redirectUri: redirectUri() });
          if (inst.appId !== alvo.app.appId || !ID_SLACK.test(inst.teamId)) return voltar("recusado", agenteId);
          await executar(deps, escopo, async (d) => {
            await guardarBotToken(cofre(escopo, d), deps.chaves, agenteId, inst.botToken);
            return registrarInstalacao(d, { slackAppId: alvo.app.id, teamId: inst.teamId, teamNome: inst.teamNome, botUserId: inst.botUserId, instaladoPor: inst.instaladoPor, escopos: inst.escopos });
          }, undefined);
          log("info", "slack_instalado", { slack_app_id: alvo.app.id });
          return voltar("conectado", agenteId);
        } catch (e) {
          log("aviso", "slack_instalar_falhou", { causa: e instanceof ErroSlack ? e.codigo : e instanceof ErroDeDominio ? e.codigo : (e as Error).name });
          return voltar("recusado");
        }
      },
    },
    {
      // ADA-338: a troca do app (processo principal do Mac/Windows, sem Origin) do código do loopback pela instalação.
      // O código é de uso único e alega o escopo; a PROVA tem de casar com o desafio que foi no state. Prova errada também
      // queima o código (como a troca do Google, ADR-157 §3): um link com o state de outra pessoa não instala nada.
      metodo: "POST",
      padrao: /^\/slack\/instalar\/trocar$/,
      publica: true,
      async handler(ctx) {
        ctx.res.setHeader("cache-control", "no-store");
        if (ctx.req.headers.origin !== undefined) throw new ErroDeDominio("nao_permitido", { cause: "troca do Slack vinda de página" });
        if (deps.modo !== "compartilhado") throw new ErroDeDominio("slack_so_compartilhado");
        const corpo = corpoObjeto(await ctx.corpo());
        const escopo = codigoDoAppAlegado(corpo.codigo);
        if (!escopo || !deps.ligadoPara(escopo)) throw new ErroDeDominio("nao_permitido", { cause: "código do Slack do app inválido" });
        const alvo = await executar(deps, escopo, async (d) => {
          const c = await d.repos.slack.consumirCodigoDoApp(hashDoToken(String(corpo.codigo)), deps.agora());
          if (!c || !provaConfere(c.desafio, corpo.prova)) return { data: null };
          const app = await d.repos.slack.appVivoPorId(c.appId);
          if (!app || !app.clientId) return { data: null };
          const segredo = await clientSecret(cofre(escopo, d), deps.chaves, app.agenteId);
          const code = segredo ? decifrarCodeOAuth(segredo, c.codeCifrado) : null;
          return { data: segredo && code ? { app, segredo, code } : null };
        }, undefined);
        if (!alvo) throw new ErroDeDominio("nao_permitido", { cause: "código do Slack do app inválido" });
        const agenteId = alvo.app.agenteId;
        let inst;
        try {
          inst = await deps.cliente.trocarCodigoOAuth({ clientId: alvo.app.clientId ?? "", clientSecret: alvo.segredo, code: alvo.code, redirectUri: redirectUri() });
        } catch (e) {
          throw new ErroDeDominio("slack_recusou", { cause: e });
        }
        if (inst.appId !== alvo.app.appId || !ID_SLACK.test(inst.teamId)) throw new ErroDeDominio("slack_recusou", { cause: "instalação de outro app" });
        await executar(deps, escopo, async (d) => {
          await guardarBotToken(cofre(escopo, d), deps.chaves, agenteId, inst.botToken);
          return registrarInstalacao(d, { slackAppId: alvo.app.id, teamId: inst.teamId, teamNome: inst.teamNome, botUserId: inst.botUserId, instaladoPor: inst.instaladoPor, escopos: inst.escopos });
        }, undefined);
        log("info", "slack_instalado", { slack_app_id: alvo.app.id, pelo: "app" });
        ctx.json(200, { resultado: "conectado", agenteId });
      },
    },
  ];
}
