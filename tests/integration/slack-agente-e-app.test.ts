import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { criarRotasSlack, STATUS_PENSANDO, type DepsRotasSlack } from "../../src/adapters/http/rotas/slack.ts";
import { criarSlackFalso, type SlackFalso } from "../../src/adapters/slack/falso.ts";
import { criarAparenciaNoSlack, pngDoIcone } from "../../src/adapters/slack/aparencia.ts";
import type { EfeitoAposCommit } from "../../src/contracts/acoes.ts";
import { editarPerfil } from "../../src/use-cases/editar-perfil.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { escoposDoApp, ESCOPOS_MINIMOS, EVENTOS_DO_BOT, PROMPTS_SUGERIDOS } from "../../src/domain/slack/manifesto.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import { assinarEstadoOAuth, assinarSlackV0, cunharTokenSlack, estadoOAuthAlegado } from "../../src/services/token-slack.ts";
import type { Escopo, Transacao, Tx } from "../../src/shared/types.ts";
import { botToken, clientSecret, guardarBotToken, guardarCredenciaisDoApp } from "../../src/use-cases/slack/segredos.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_ANA, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorDeTeste, type ServidorDeTeste } from "../helpers/servidor-de-teste.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADA-338 no Postgres, pelas rotas de verdade com o Slack falso:
 * 1. agente de IA: o painel (assistant_thread_started) ganha os prompts sugeridos e o turno mostra "pensando…" — só no
 *    app com `assistant:write`; o app de antes segue respondendo DM sem nada disso (regra do Marlon);
 * 2. "Atualizar no Slack": soma o agente ao manifesto sem trocar o endereço de eventos e devolve a reinstalação;
 * 3. OAuth no app (Mac/Windows): state de uso único, retorno que só entrega um código ao loopback e troca com a prova.
 * 4. ADA-341: a foto do bot (o personagem) vira o ícone do app e o título/descrição, os textos; trocar no nod atualiza.
 */
// QA do PR: a dona aqui é a Ana, não o Marlon. Guardar o token de configuração e o Levar pegam a trava advisory
// `slack-config:<pessoa>` até o fim da transação (o withRollback do teste inteiro); com o Marlon, slack-levar e
// slack-ponta-a-ponta (que rodam em paralelo com o Marlon) esperavam a trava, estouravam o lock_timeout (banco_ocupado)
// e a falha injetada do criarApp vazava para o teste seguinte.
const DONA = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_ANA };
const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal("3d".repeat(32)) });
const URL_PUBLICA = "https://nod.exemplo";
const BOT = "U0BOT";
const SEGREDO = "segredo-de-assinatura-ada-338";

let trxAtual: Tx | null = null;
const txPara = (escopo: Escopo): Transacao => async (fn) => {
  if (!trxAtual) throw new Error("teste sem transação aberta");
  await vincularEscopo(trxAtual, escopo);
  return fn(trxAtual);
};

/** O par do segredo de troca do processo principal do app: a página só vê o desafio. */
function parDeTroca() {
  const prova = randomBytes(32).toString("base64url");
  return { prova, desafio: createHash("sha256").update(prova).digest("base64url") };
}

describeIntegracao("ADA-338: agente de IA no Slack e Levar ao Slack pelo app", () => {
  let srv: ServidorDeTeste;
  let slack: SlackFalso;
  let ligado = true;
  const pendentes: Promise<void>[] = [];
  const painelAberto: string[] = [];

  beforeAll(async () => {
    slack = criarSlackFalso();
    const semTrx = depsSobre({} as never, DONA);
    const deps: DepsRotasSlack = {
      txPara, services: semTrx.deps.services, useCases: semTrx.deps.useCases, agora: () => Date.now(), chaves, cliente: slack,
      ligadoPara: () => ligado, modo: "compartilhado", urlPublica: URL_PUBLICA, aoProcessar: (p) => void pendentes.push(p),
      aparencia: (_escopo, agenteId) => void painelAberto.push(agenteId),
    };
    srv = await servidorDeTeste(criarRotasSlack(deps));
  });
  afterAll(() => srv.close());

  async function esperar() {
    while (pendentes.length) await pendentes.shift();
  }

  /** Um app conectado à mão; `escopos` decide se é o app de antes (sem assistant:write) ou o de agora. */
  async function appConectado(trx: Tx, escopos: string[]) {
    trxAtual = trx;
    const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Elis" });
    const repos = criarRepos(trx, DONA);
    const id = crypto.randomUUID();
    const c = cunharTokenSlack(DONA, id);
    await repos.slack.criarApp({ id, agenteId, prefixo: c.prefixo, hash: c.hash }, Date.now());
    await repos.slack.mudarApp(id, { estado: "conectado", teamId: "T0001", botUserId: BOT, instaladoPor: "U0DONO", quemFala: "time", escopos });
    const dc = { repos, escopo: DONA, agora: () => Date.now() };
    await guardarCredenciaisDoApp(dc, chaves, agenteId, { clientId: "c", clientSecret: "cs", signingSecret: SEGREDO });
    await guardarBotToken(dc, chaves, agenteId, "xoxb-teste");
    return { repos, appId: id, agenteId, token: c.token };
  }

  const evento = (token: string, corpo: unknown) => {
    const cru = Buffer.from(JSON.stringify(corpo));
    const ts = String(Math.floor(Date.now() / 1000));
    return fetch(`${srv.url}/api/slack/eventos/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-slack-request-timestamp": ts, "x-slack-signature": assinarSlackV0(SEGREDO, ts, cru) },
      body: cru,
    });
  };
  const painelAbriu = (eventId: string) => ({
    type: "event_callback", team_id: "T0001", event_id: eventId,
    event: { type: "assistant_thread_started", assistant_thread: { user_id: "UDANIEL", channel_id: "D0PAINEL", thread_ts: "1700000000.000100", context: { channel_id: "C1" } } },
  });
  const noPainel = (eventId: string, texto: string) => ({
    type: "event_callback", team_id: "T0001", event_id: eventId,
    event: { type: "message", channel_type: "im", user: "UDANIEL", channel: "D0PAINEL", ts: "1700000001.000200", thread_ts: "1700000000.000100", text: texto },
  });

  it("agente de IA: o painel aberto ganha os prompts sugeridos; a mensagem do painel vira turno com 'pensando…' na thread", async () => {
    await withRollback(DONA, async (trx) => {
      slack.doAgente.length = 0;
      const m = await appConectado(trx, escoposDoApp());
      expect((await evento(m.token, painelAbriu("EvP1"))).status).toBe(200);
      await esperar();
      expect(slack.doAgente).toEqual([{ tipo: "prompts", canal: "D0PAINEL", threadTs: "1700000000.000100", valor: PROMPTS_SUGERIDOS.map((p) => p.title).join("|") }]);
      const r = await evento(m.token, noPainel("EvP2", "o que você faz?"));
      expect(await r.json()).toEqual({ codigo: "aceito" });
      await esperar();
      expect(slack.doAgente.at(-1)).toEqual({ tipo: "status", canal: "D0PAINEL", threadTs: "1700000000.000100", valor: STATUS_PENSANDO });
      const thread = await m.repos.slack.thread(m.appId, "D0PAINEL", "1700000000.000100");
      expect(thread).toMatchObject({ dm: true });
      const [turno] = await trx<{ entrada_confianca: string }[]>`select entrada_confianca from turnos where conversa_id = ${thread?.conversaId ?? ""}`;
      expect(turno).toMatchObject({ entrada_confianca: "nao_confiavel" });
      // A mudança de canal em foco é aceita sem efeito.
      const ctx = { ...painelAbriu("EvP3"), event: { ...painelAbriu("EvP3").event, type: "assistant_thread_context_changed" } };
      const antes = slack.doAgente.length;
      expect((await evento(m.token, ctx)).status).toBe(200);
      await esperar();
      expect(slack.doAgente.length).toBe(antes);
    });
  });

  it("revisão: em produção (sem aoProcessar) o painel aberto também ganha os prompts sugeridos", async () => {
    // compor.ts não passa `aoProcessar`: o trabalho depois do 200 tem de rodar mesmo assim, como o turno.
    const semTrx = depsSobre({} as never, DONA);
    const prod = await servidorDeTeste(criarRotasSlack({
      txPara, services: semTrx.deps.services, useCases: semTrx.deps.useCases, agora: () => Date.now(), chaves, cliente: slack,
      ligadoPara: () => true, modo: "compartilhado", urlPublica: URL_PUBLICA,
    }));
    try {
      await withRollback(DONA, async (trx) => {
        slack.doAgente.length = 0;
        const m = await appConectado(trx, escoposDoApp());
        const cru = Buffer.from(JSON.stringify(painelAbriu("EvProd1")));
        const ts = String(Math.floor(Date.now() / 1000));
        const r = await fetch(`${prod.url}/api/slack/eventos/${m.token}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-slack-request-timestamp": ts, "x-slack-signature": assinarSlackV0(SEGREDO, ts, cru) },
          body: cru,
        });
        expect(r.status).toBe(200);
        const prazo = Date.now() + 5_000;
        while (slack.doAgente.length === 0 && Date.now() < prazo) await new Promise((ok) => setTimeout(ok, 20));
        expect(slack.doAgente.map((x) => x.tipo)).toEqual(["prompts"]);
      });
    } finally {
      await prod.close();
    }
  });

  it("regra do Marlon: o app de antes (sem assistant:write) segue respondendo DM, sem prompts nem status, e a vista só convida", async () => {
    await withRollback(DONA, async (trx) => {
      slack.doAgente.length = 0;
      const antigos = ESCOPOS_MINIMOS.filter((e) => e !== "assistant:write");
      const m = await appConectado(trx, [...antigos]);
      expect((await evento(m.token, painelAbriu("EvA1"))).status).toBe(200);
      const r = await evento(m.token, { type: "event_callback", team_id: "T0001", event_id: "EvA2", event: { type: "message", channel_type: "im", user: "UDANIEL", channel: "D0DM", ts: "1700000002.000300", text: "oi" } });
      expect(await r.json()).toEqual({ codigo: "aceito" });
      // QA do PR: a DM com thread (o formato da mensagem do painel) também não ganha o "pensando…" no app de antes.
      const naThread = await evento(m.token, noPainel("EvA3", "e numa thread?"));
      expect(await naThread.json()).toEqual({ codigo: "aceito" });
      await esperar();
      expect(slack.doAgente).toEqual([]);
      expect(await m.repos.slack.thread(m.appId, "D0DM", "dm")).toMatchObject({ dm: true });
      expect(await m.repos.slack.thread(m.appId, "D0PAINEL", "1700000000.000100")).toMatchObject({ dm: true });
      const s = await srv.entrar("ana");
      const vista = (await (await srv.chamar(s, "GET", `/slack/bots/${m.agenteId}`)).json()) as { precisaAtualizar: boolean; app: { estado: string } };
      expect(vista).toMatchObject({ precisaAtualizar: true, app: { estado: "conectado" } });
    });
  });

  it("Atualizar no Slack: soma o agente ao manifesto sem trocar o endereço de eventos, devolve a reinstalação e o app segue conectado", async () => {
    await withRollback(DONA, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Elis" });
      const s = await srv.entrar("ana");
      expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
      const levar = (await (await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`)).json()) as { ids: { slackAppId: string; url: string } };
      const appSlack = [...slack.apps.entries()].at(-1)!;
      // Simula o app criado antes do ADA-338: manifesto sem o agente, instalado com os escopos de antes.
      const antigo = structuredClone(appSlack[1].manifesto) as { features: Record<string, unknown>; oauth_config: { scopes: { bot: string[] } }; settings: { event_subscriptions: { request_url: string; bot_events: string[] } } };
      delete antigo.features.assistant_view;
      antigo.oauth_config.scopes.bot = antigo.oauth_config.scopes.bot.filter((e) => e !== "assistant:write");
      antigo.settings.event_subscriptions.bot_events = antigo.settings.event_subscriptions.bot_events.filter((e) => !e.startsWith("assistant_"));
      appSlack[1].manifesto = antigo;
      slack.icones.delete(appSlack[0]);
      const repos = criarRepos(trx, DONA);
      await repos.slack.mudarApp(levar.ids.slackAppId, { estado: "conectado", teamId: "T0001", botUserId: BOT, instaladoPor: "U0DONO", escopos: antigo.oauth_config.scopes.bot });
      const r = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/atualizar`);
      expect(r.status).toBe(200);
      const corpo = (await r.json()) as { ids: { url: string; estado: string } };
      expect(corpo.ids.estado).toBe("conectado");
      // ADA-341: o atualizar também põe a foto do bot (o app de antes ficou com o caderno genérico).
      expect(slack.icones.get(appSlack[0])).toEqual(pngDoIcone({ forma: "shape-hex", cor: "c-purple" }));
      const novo = appSlack[1].manifesto as typeof antigo;
      expect(novo.features.assistant_view).toBeTruthy();
      expect(novo.oauth_config.scopes.bot).toContain("assistant:write");
      expect(novo.settings.event_subscriptions.bot_events).toEqual(expect.arrayContaining([...EVENTOS_DO_BOT]));
      expect(novo.settings.event_subscriptions.request_url).toBe(antigo.settings.event_subscriptions.request_url);
      expect(await repos.slack.appVivoDoAgente(agenteId)).toMatchObject({ estado: "conectado" });
      // A reinstalação pelo link (web, com o cookie) volta conectado com os escopos novos.
      slack.proximaInstalacao = { escopos: escoposDoApp() };
      try {
        const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
        const state = new URL(corpo.ids.url).searchParams.get("state") ?? "";
        const volta = await fetch(`${srv.url}/api/slack/instalar/retorno?code=abc&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
        expect(volta.headers.get("location")).toBe(`/?bot=${agenteId}&slack=conectado`);
      } finally {
        slack.proximaInstalacao = {};
      }
      const depois = (await (await srv.chamar(s, "GET", `/slack/bots/${agenteId}`)).json()) as { precisaAtualizar: boolean };
      expect(depois.precisaAtualizar).toBe(false);
    });
  });

  type ManifestoComTextos = { display_information: { name: string; description: string; long_description?: string }; features: { assistant_view: { assistant_description: string } }; settings: { event_subscriptions: { request_url: string } } };
  const DESCRICAO_ADA = "Sou a PM do projeto Nod do Marlon. Transformo ideias e pedidos em tarefas claras: título objetivo, contexto, critérios de aceite e prioridade. Respondo sempre em português do Brasil, curto e direto.";

  it("ADA-341: o Levar põe a foto do bot como ícone do app e a descrição com frase (título curto, descrição no agente)", async () => {
    await withRollback(DONA, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Ada" });
      await editarPerfil(depsSobre(trx, DONA).deps, { agenteId, titulo: "Product Builder", descricao: DESCRICAO_ADA });
      const s = await srv.entrar("ana");
      expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
      expect((await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`)).status).toBe(200);
      const [appId, app] = [...slack.apps.entries()].at(-1)!;
      const png = slack.icones.get(appId)!;
      expect(png).toEqual(pngDoIcone({ forma: "shape-hex", cor: "c-purple" }));
      expect(Buffer.from(png).subarray(1, 4).toString("ascii")).toBe("PNG");
      expect([Buffer.from(png).readUInt32BE(16), Buffer.from(png).readUInt32BE(20)]).toEqual([512, 512]);
      const m = app.manifesto as ManifestoComTextos;
      expect(m.display_information.description).toBe("Product Builder");
      expect(m.display_information.long_description).toBe(DESCRICAO_ADA);
      expect(m.features.assistant_view.assistant_description).toBe(DESCRICAO_ADA);
      expect(slack.chamadas.slice(-2)).toEqual(["criarApp", "definirIcone"]);
    });
  });

  it("ADA-341: o Slack recusar o ícone não derruba o Levar (o app nasce, a foto fica no log)", async () => {
    await withRollback(DONA, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Ada" });
      const s = await srv.entrar("ana");
      expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
      slack.falhar("definirIcone", "not_allowed_token_type");
      const r = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`);
      expect(r.status).toBe(200);
      expect(((await r.json()) as { ids: { estado: string } }).ids.estado).toBe("aguardando_instalacao");
      expect(slack.icones.has([...slack.apps.keys()].at(-1)!)).toBe(false);
    });
  });

  it("ADA-341: trocar a foto, o título ou a descrição no nod atualiza o app conectado sozinho, sem reinstalar; flag desligada não mexe", async () => {
    await withRollback(DONA, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Ada" });
      const s = await srv.entrar("ana");
      expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
      const levar = (await (await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`)).json()) as { ids: { slackAppId: string } };
      const repos = criarRepos(trx, DONA);
      await repos.slack.mudarApp(levar.ids.slackAppId, { estado: "conectado", teamId: "T0001", botUserId: BOT, instaladoPor: "U0DONO", escopos: escoposDoApp() });
      const [appId, app] = [...slack.apps.entries()].at(-1)!;
      const endereco = (app.manifesto as ManifestoComTextos).settings.event_subscriptions.request_url;

      // Todo caminho que muda o perfil passa por registrarVersaoDoPerfil, que agenda o efeito depois do commit.
      const efeitos: EfeitoAposCommit[] = [];
      const deps = { ...depsSobre(trx, DONA).deps, aposCommit: (e: EfeitoAposCommit) => void efeitos.push(e) };
      await editarPerfil(deps, { agenteId, forma: "shape-heart", cor: "c-amber", titulo: "Product Builder", descricao: DESCRICAO_ADA });
      expect(efeitos).toEqual([{ tipo: "slack_aparencia", agenteId, icone: true, textos: true }]);
      await editarPerfil(deps, { agenteId, voz: null, vozVelocidade: 1.25 });
      expect(efeitos).toHaveLength(1);

      const aparencia = criarAparenciaNoSlack({ dentro: async (escopo, fn) => fn(depsSobre(trx, escopo).deps), chaves, cliente: slack, agora: () => Date.now(), ligadoPara: () => ligado });
      const sincronizar = aparencia.sincronizar;
      ligado = false;
      try {
        const antes = slack.chamadas.length;
        await sincronizar(DONA, agenteId, { icone: true, textos: true });
        expect(slack.chamadas.length).toBe(antes);
      } finally {
        ligado = true;
      }
      await sincronizar(DONA, agenteId, { icone: true, textos: true });
      expect(slack.icones.get(appId)).toEqual(pngDoIcone({ forma: "shape-heart", cor: "c-amber" }));
      const m = slack.apps.get(appId)!.manifesto as ManifestoComTextos;
      expect(m.display_information.description).toBe("Product Builder");
      expect(m.features.assistant_view.assistant_description).toBe(DESCRICAO_ADA);
      expect(m.settings.event_subscriptions.request_url).toBe(endereco);
      expect(await repos.slack.appVivoDoAgente(agenteId)).toMatchObject({ estado: "conectado" });

      // Só a cor: só o ícone vai (nada de manifesto); o Slack recusar não estoura em quem salvou.
      const chamadas = slack.chamadas.length;
      await sincronizar(DONA, agenteId, { icone: true, textos: false });
      expect(slack.chamadas.slice(chamadas)).toContain("definirIcone");
      expect(slack.chamadas.slice(chamadas)).not.toContain("atualizarApp");
      slack.falhar("definirIcone", "ratelimited", 30);
      await expect(sincronizar(DONA, agenteId, { icone: true, textos: false })).resolves.toBeUndefined();

      // O app instalado antes (a Ada de hoje): abrir o painel manda a foto e os textos uma vez; a segunda abertura não repete.
      slack.icones.delete(appId);
      await aparencia.garantir(DONA, agenteId);
      expect(slack.icones.get(appId)).toEqual(pngDoIcone({ forma: "shape-heart", cor: "c-amber" }));
      const depoisDaPrimeira = slack.chamadas.length;
      await aparencia.garantir(DONA, agenteId);
      expect(slack.chamadas.length).toBe(depoisDaPrimeira);
      // Mudou a aparência (outra cor): a próxima abertura manda de novo.
      await editarPerfil(deps, { agenteId, cor: "c-teal" });
      await aparencia.garantir(DONA, agenteId);
      expect(slack.icones.get(appId)).toEqual(pngDoIcone({ forma: "shape-heart", cor: "c-teal" }));

      // A rota do painel chama o garantir só para o app conectado, com a flag ligada.
      expect((await srv.chamar(s, "GET", `/slack/bots/${agenteId}`)).status).toBe(200);
      expect(painelAberto.at(-1)).toBe(agenteId);
      ligado = false;
      try {
        const n = painelAberto.length;
        await srv.chamar(s, "GET", `/slack/bots/${agenteId}`);
        expect(painelAberto.length).toBe(n);
      } finally {
        ligado = true;
      }
    });
  });

  /** "Levar ao Slack" pelo app: com o loopback e o desafio; devolve o state, a sessão e o bot. */
  async function levarPeloApp(trx: Tx, desafio: string) {
    trxAtual = trx;
    const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Elis" });
    const s = await srv.entrar("ana");
    expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
    const r = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`, { app: { porta: 51234, estado: "estado-do-loopback-0001" } }, { "x-nod-app-desafio": desafio });
    expect(r.status).toBe(200);
    // Pelo app, nenhum cookie: o navegador do sistema não é o do app.
    expect(r.headers.get("set-cookie")).toBeNull();
    const corpo = (await r.json()) as { ids: { slackAppId: string; url: string } };
    return { s, agenteId, slackAppId: corpo.ids.slackAppId, state: new URL(corpo.ids.url).searchParams.get("state") ?? "" };
  }
  const retorno = (query: string) => fetch(`${srv.url}/api/slack/instalar/retorno?${query}`, { redirect: "manual" });
  const trocar = (corpo: unknown, h: Record<string, string> = {}) =>
    fetch(`${srv.url}/api/slack/instalar/trocar`, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(corpo) });

  it("OAuth no app: o retorno não instala, entrega um código de uso único ao loopback; só a troca com a prova instala", async () => {
    await withRollback(DONA, async (trx) => {
      const par = parDeTroca();
      const l = await levarPeloApp(trx, par.desafio);
      const volta = await retorno(`code=codigo-do-slack&state=${encodeURIComponent(l.state)}`);
      expect(volta.status).toBe(302);
      const destino = new URL(volta.headers.get("location") ?? "");
      expect(destino.origin).toBe("http://127.0.0.1:51234");
      expect(destino.pathname).toBe("/retorno");
      expect(destino.searchParams.get("estado")).toBe("estado-do-loopback-0001");
      const codigo = destino.searchParams.get("codigo") ?? "";
      expect(codigo).toMatch(/^sa_/);
      const repos = criarRepos(trx, DONA);
      // Até aqui, nada instalado.
      expect(await repos.slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "aguardando_instalacao" });
      // Uma página não troca (Origin presente).
      expect((await trocar({ codigo, prova: par.prova }, { origin: "https://site.malicioso" })).status).toBe(403);
      const ok = await trocar({ codigo, prova: par.prova });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ resultado: "conectado", agenteId: l.agenteId });
      expect(await repos.slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "conectado", teamId: "T0001" });
      expect(await botToken({ repos, escopo: DONA, agora: () => Date.now() }, chaves, l.agenteId)).toMatch(/^xoxb-falso-/);
      // O código é de uso único.
      expect((await trocar({ codigo, prova: par.prova })).status).toBe(403);
    });
  });

  it("aceite: state forjado ou reaproveitado é recusado; a prova errada queima o código; cancelar volta ao loopback", async () => {
    await withRollback(DONA, async (trx) => {
      const par = parDeTroca();
      const l = await levarPeloApp(trx, par.desafio);
      // Forjado (assinatura de outro segredo): recusado e SEM ir ao loopback (a porta não é de confiança).
      const [corpo] = l.state.split(".");
      const forjado = await retorno(`code=abc&state=${corpo}.${"B".repeat(43)}`);
      expect(forjado.headers.get("location")).toBe("/?slack=recusado");
      // A primeira volta legítima entrega o código; a prova errada o queima, e a certa depois não serve mais.
      const volta = new URL((await retorno(`code=abc&state=${encodeURIComponent(l.state)}`)).headers.get("location") ?? "");
      const codigo = volta.searchParams.get("codigo") ?? "";
      expect((await trocar({ codigo, prova: parDeTroca().prova })).status).toBe(403);
      expect((await trocar({ codigo, prova: par.prova })).status).toBe(403);
      // Reaproveitado: o mesmo state de novo é recusado (uso único), mesmo dentro dos 10 min.
      const reuso = new URL((await retorno(`code=abc&state=${encodeURIComponent(l.state)}`)).headers.get("location") ?? "");
      expect(reuso.searchParams.get("erro")).toBe("recusado");
      expect(reuso.searchParams.get("codigo")).toBeNull();
      expect(await criarRepos(trx, DONA).slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "aguardando_instalacao" });
      // Pedido ao admin pelo app: link novo; cancelar no Slack volta ao loopback com erro=cancelado.
      const admin = await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/pedido-admin`, { app: { porta: 51235, estado: "estado-do-loopback-0002" } }, { "x-nod-app-desafio": par.desafio });
      expect(admin.status).toBe(200);
      const stateAdmin = new URL(((await admin.json()) as { ids: { url: string } }).ids.url).searchParams.get("state") ?? "";
      const cancelado = new URL((await retorno(`error=access_denied&state=${encodeURIComponent(stateAdmin)}`)).headers.get("location") ?? "");
      expect(cancelado.origin).toBe("http://127.0.0.1:51235");
      expect(cancelado.searchParams.get("erro")).toBe("cancelado");
    });
  });

  it("revisão (/codex): state re-assinado com o client secret do app mas com outro desafio é recusado (o banco guarda o do link)", async () => {
    await withRollback(DONA, async (trx) => {
      const par = parDeTroca();
      const l = await levarPeloApp(trx, par.desafio);
      const repos = criarRepos(trx, DONA);
      const segredo = await clientSecret({ repos, escopo: DONA, agora: () => Date.now() }, chaves, l.agenteId);
      const e = estadoOAuthAlegado(l.state)!;
      const outro = parDeTroca();
      const forjado = assinarEstadoOAuth(segredo!, { ...e, app: { ...e.app!, desafio: outro.desafio } });
      const volta = new URL((await retorno(`code=abc&state=${encodeURIComponent(forjado)}`)).headers.get("location") ?? "");
      expect(volta.searchParams.get("erro")).toBe("recusado");
      expect(volta.searchParams.get("codigo")).toBeNull();
      // QA do PR: o state do app re-assinado SEM o loopback (como se fosse da web, com o nonce no cookie) também não
      // instala: o banco guardou que aquele link era do app.
      const l2 = await levarPeloApp(trx, parDeTroca().desafio);
      const e2 = estadoOAuthAlegado(l2.state)!;
      const { app: _semApp, ...comoWeb } = e2;
      const segredo2 = await clientSecret({ repos, escopo: DONA, agora: () => Date.now() }, chaves, l2.agenteId);
      const daWeb = assinarEstadoOAuth(segredo2!, comoWeb);
      const r = await fetch(`${srv.url}/api/slack/instalar/retorno?code=abc&state=${encodeURIComponent(daWeb)}`, { redirect: "manual", headers: { cookie: `nod_slack_oauth=${e2.nonce}` } });
      expect(r.headers.get("location")).toBe("/?slack=recusado");
      expect(await repos.slack.appVivoDoAgente(l2.agenteId)).toMatchObject({ estado: "aguardando_instalacao" });
    });
  });

  it("aceite: o state da web reaproveitado (mesmo com o cookie) é recusado; loopback inválido e flag desligada não passam", async () => {
    await withRollback(DONA, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, DONA, { nome: "Elis" });
      const s = await srv.entrar("ana");
      await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" });
      const r = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`);
      const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      const state = new URL(((await r.json()) as { ids: { url: string } }).ids.url).searchParams.get("state") ?? "";
      const cancelou = await fetch(`${srv.url}/api/slack/instalar/retorno?error=access_denied&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
      expect(cancelou.headers.get("location")).toBe(`/?bot=${agenteId}&slack=cancelado`);
      const reuso = await fetch(`${srv.url}/api/slack/instalar/retorno?code=abc&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
      expect(reuso.headers.get("location")).toBe("/?slack=recusado");
      // Loopback inválido (porta privilegiada, desafio fora do formato): 400 sem efeito.
      expect((await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`, { app: { porta: 80, estado: "estado-do-loopback-0001" } }, { "x-nod-app-desafio": parDeTroca().desafio })).status).toBe(400);
      expect((await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`, { app: { porta: 51234, estado: "estado-do-loopback-0001" } }, { "x-nod-app-desafio": "curto" })).status).toBe(400);
    });
  });

  it("aceite (flag): com canal.slack desligada, um código válido com a prova certa não instala; religada, o mesmo código instala", async () => {
    await withRollback(DONA, async (trx) => {
      const par = parDeTroca();
      const l = await levarPeloApp(trx, par.desafio);
      const volta = new URL((await retorno(`code=abc&state=${encodeURIComponent(l.state)}`)).headers.get("location") ?? "");
      const codigo = volta.searchParams.get("codigo") ?? "";
      expect(codigo).toMatch(/^sa_/);
      ligado = false;
      try {
        expect((await trocar({ codigo, prova: par.prova })).status).toBe(403);
      } finally {
        ligado = true;
      }
      expect(await criarRepos(trx, DONA).slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "aguardando_instalacao" });
      // A recusa pela flag vem antes do banco: o código não foi gasto (prova de que foi a flag, e não o código, que barrou).
      expect((await trocar({ codigo, prova: par.prova })).status).toBe(200);
    });
  });
});
