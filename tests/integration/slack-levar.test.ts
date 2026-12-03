import { afterAll, beforeAll, expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { COOKIE_SLACK, criarRotasSlack, type DepsRotasSlack } from "../../src/adapters/http/rotas/slack.ts";
import { criarSlackFalso, type SlackFalso } from "../../src/adapters/slack/falso.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import { hashDoToken } from "../../src/services/token-gatilho.ts";
import type { Escopo, Transacao, Tx } from "../../src/shared/types.ts";
import { botToken, clientSecret, signingSecret } from "../../src/use-cases/slack/segredos.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorDeTeste, type ServidorDeTeste } from "../helpers/servidor-de-teste.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-200, "Levar ao Slack" de ponta a ponta com o Slack falso: o token de configuração (renovado na hora), o app pelo
 * manifesto com o endereço de eventos já reservado, o consentimento (state assinado + cookie), os estados, o acesso
 * (D1, C2) e o remover. E as recusas: modo local (D2), flag desligada, retorno forjado.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal("5c".repeat(32)) });
const URL_PUBLICA = "https://nod.exemplo";

let trxAtual: Tx | null = null;
const txPara = (escopo: Escopo): Transacao => async (fn) => {
  if (!trxAtual) throw new Error("teste sem transação aberta");
  await vincularEscopo(trxAtual, escopo);
  return fn(trxAtual);
};

describeIntegracao("Levar ao Slack (ADR-200)", () => {
  let srv: ServidorDeTeste;
  let local: ServidorDeTeste;
  let slack: SlackFalso;
  let ligado = true;

  beforeAll(async () => {
    slack = criarSlackFalso();
    const semTrx = depsSobre({} as never, MARLON);
    const base = { txPara, services: semTrx.deps.services, useCases: semTrx.deps.useCases, agora: () => Date.now(), chaves, cliente: slack, ligadoPara: () => ligado, urlPublica: URL_PUBLICA };
    srv = await servidorDeTeste(criarRotasSlack({ ...base, modo: "compartilhado" } satisfies DepsRotasSlack));
    local = await servidorDeTeste(criarRotasSlack({ ...base, modo: "local" } satisfies DepsRotasSlack));
  });
  afterAll(async () => {
    await srv.close();
    await local.close();
  });

  /** Segue o fluxo até o link de consentimento; devolve o link, o cookie do nonce e o bot. */
  async function levar(trx: Tx) {
    trxAtual = trx;
    const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Elis" });
    const s = await srv.entrar("marlon");
    expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
    const r = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`);
    expect(r.status).toBe(200);
    const corpo = (await r.json()) as { ids: { slackAppId: string; estado: string; url: string } };
    const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    return { s, agenteId, ...corpo.ids, cookie };
  }

  const retorno = (query: string, cookie = "") =>
    fetch(`${srv.url}/api/slack/instalar/retorno?${query}`, { redirect: "manual", headers: cookie ? { cookie } : {} });

  it("leva: cria o app pelo manifesto (eventos no endereço reservado), guarda os segredos e devolve o consentimento", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      expect(l.estado).toBe("aguardando_instalacao");
      const url = new URL(l.url);
      expect(url.origin + url.pathname).toBe("https://slack.com/oauth/v2/authorize");
      expect(url.searchParams.get("redirect_uri")).toBe(`${URL_PUBLICA}/api/slack/instalar/retorno`);
      expect(url.searchParams.get("scope")).toContain("app_mentions:read");
      expect(l.cookie).toMatch(new RegExp(`^${COOKIE_SLACK}=`));
      // O endereço do manifesto é o mesmo cujo hash ficou no banco: o Slack consegue verificar a URL na criação.
      const [criado] = [...slack.apps.values()].slice(-1);
      const manif = criado?.manifesto as { name?: unknown; settings: { event_subscriptions: { request_url: string } } } & { display_information: { name: string } };
      expect(manif.display_information.name).toBe("Elis");
      const token = manif.settings.event_subscriptions.request_url.split("/api/slack/eventos/")[1] ?? "";
      const repos = criarRepos(trx, MARLON);
      expect(await repos.slack.appPorHash(hashDoToken(token), {})).toMatchObject({ id: l.slackAppId, estado: "aguardando_instalacao" });
      const dc = { repos, escopo: MARLON, agora: () => Date.now() };
      expect(await signingSecret(dc, chaves, l.agenteId)).toBe(criado?.signingSecret);
      expect(await clientSecret(dc, chaves, l.agenteId)).toBe(criado?.clientSecret);
      // Levar de novo não cria outro app: devolve um link novo para o mesmo.
      const n = slack.apps.size;
      const de_novo = (await (await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/levar`)).json()) as { ids: { slackAppId: string } };
      expect(de_novo.ids.slackAppId).toBe(l.slackAppId);
      expect(slack.apps.size).toBe(n);
    });
  });

  it("o retorno do Slack instala: xoxb no cofre, conectado com team/bot/quem instalou; sem o cookie, recusa", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const state = new URL(l.url).searchParams.get("state") ?? "";
      const semCookie = await retorno(`code=abc&state=${encodeURIComponent(state)}`);
      expect(semCookie.status).toBe(302);
      expect(semCookie.headers.get("location")).toBe("/?slack=recusado");
      const ok = await retorno(`code=abc&state=${encodeURIComponent(state)}`, l.cookie);
      expect(ok.headers.get("location")).toBe(`/?bot=${l.agenteId}&slack=conectado`);
      const repos = criarRepos(trx, MARLON);
      expect(await repos.slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "conectado", teamId: "T0001", botUserId: "U0BOT", instaladoPor: "U0DONO" });
      expect(await botToken({ repos, escopo: MARLON, agora: () => Date.now() }, chaves, l.agenteId)).toMatch(/^xoxb-falso-/);
      const vista = (await (await srv.chamar(l.s, "GET", `/slack/bots/${l.agenteId}`)).json()) as { texto: string; aviso: string };
      expect(vista.texto).toBeTruthy();
      expect(vista.aviso).toContain("Elis");
    });
  });

  it("state forjado (assinado com outro segredo), vencido ou cancelado pela pessoa não instala", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const state = new URL(l.url).searchParams.get("state") ?? "";
      const [corpo] = state.split(".");
      const forjado = await retorno(`code=abc&state=${corpo}.${"A".repeat(43)}`, l.cookie);
      expect(forjado.headers.get("location")).toBe("/?slack=recusado");
      const cancelado = await retorno(`error=access_denied&state=${encodeURIComponent(state)}`, l.cookie);
      expect(cancelado.headers.get("location")).toBe(`/?bot=${l.agenteId}&slack=cancelado`);
      expect(await criarRepos(trx, MARLON).slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "aguardando_instalacao" });
    });
  });

  it("QA do PR: o retorno não instala com a flag desligada nem quando o código do Slack é de outro app", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const state = new URL(l.url).searchParams.get("state") ?? "";
      const repos = criarRepos(trx, MARLON);
      const dc = { repos, escopo: MARLON, agora: () => Date.now() };
      // A flag desligou entre o "Levar ao Slack" e a volta do consentimento: o interruptor vale também aqui.
      ligado = false;
      try {
        expect((await retorno(`code=abc&state=${encodeURIComponent(state)}`, l.cookie)).headers.get("location")).toBe("/?slack=recusado");
      } finally {
        ligado = true;
      }
      expect(slack.chamadas.at(-1)).not.toBe("trocarCodigoOAuth");
      // O oauth.v2.access devolve uma instalação de OUTRO app: não vira o token deste bot.
      const original = slack.trocarCodigoOAuth.bind(slack);
      slack.trocarCodigoOAuth = async (e) => ({ ...(await original(e)), appId: "A0OUTRO" });
      try {
        expect((await retorno(`code=abc&state=${encodeURIComponent(state)}`, l.cookie)).headers.get("location")).toBe(`/?bot=${l.agenteId}&slack=recusado`);
      } finally {
        slack.trocarCodigoOAuth = original;
      }
      expect(await repos.slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "aguardando_instalacao" });
      expect(await botToken(dc, chaves, l.agenteId)).toBeNull();
    });
  });

  it("QA do PR: 'Pedi ao admin' e 'Reenviar pedido' marcam pendente_admin com a data e devolvem um link novo que ainda instala", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const repos = criarRepos(trx, MARLON);
      const pedir = async () => {
        const r = await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/pedido-admin`);
        expect(r.status).toBe(200);
        const corpo = (await r.json()) as { ids: { estado: string; url: string } };
        return { ...corpo.ids, cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "" };
      };
      const primeiro = await pedir();
      expect(primeiro.estado).toBe("pendente_admin");
      expect((await repos.slack.appVivoDoAgente(l.agenteId))?.pedidoAdminEm).toEqual(expect.any(Number));
      const reenvio = await pedir();
      expect(reenvio.estado).toBe("pendente_admin");
      expect(new URL(reenvio.url).searchParams.get("state")).not.toBe(new URL(primeiro.url).searchParams.get("state"));
      // Com a flag desligada, reenviar não muda nada.
      ligado = false;
      try {
        expect((await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/pedido-admin`)).status).toBe(403);
      } finally {
        ligado = true;
      }
      // O admin aprovou: o link do reenvio (com o cookie dele) instala.
      const state = new URL(reenvio.url).searchParams.get("state") ?? "";
      expect((await retorno(`code=abc&state=${encodeURIComponent(state)}`, reenvio.cookie)).headers.get("location")).toBe(`/?bot=${l.agenteId}&slack=conectado`);
      // Conectado, não há mais pedido a reenviar.
      expect((await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/pedido-admin`)).status).toBe(409);
    });
  });

  it("D1 e C2: muda quem fala, os canais e libera uma pessoa; remover apaga no Slack e tira os segredos", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const state = new URL(l.url).searchParams.get("state") ?? "";
      await retorno(`code=abc&state=${encodeURIComponent(state)}`, l.cookie);
      // Daniel escreveu sem ter acesso (so_eu): vira um pedido com o nome que o Slack dá; liberado, some da lista.
      const repos0 = criarRepos(trx, MARLON);
      await repos0.slack.registrarEvento(l.slackAppId, "EvP", "ignorado", Date.now());
      await repos0.slack.mudarDesfechoDoEvento(l.slackAppId, "EvP", "pedir_liberacao", null, "UDANIEL");
      slack.usuarios.set("UDANIEL", "Daniel");
      const antes = (await (await srv.chamar(l.s, "GET", `/slack/bots/${l.agenteId}`)).json()) as { pedidos: { slackUserId: string; nome: string }[] };
      expect(antes.pedidos).toEqual([expect.objectContaining({ slackUserId: "UDANIEL", nome: "Daniel" })]);
      const acesso = await srv.chamar(l.s, "PATCH", `/slack/bots/${l.agenteId}/acesso`, { quemFala: "escolhidas", ondeFala: "alguns_canais", canais: [{ canalId: "C1", nome: "#produto" }] });
      expect(acesso.status).toBe(200);
      expect((await srv.chamar(l.s, "PATCH", `/slack/bots/${l.agenteId}/acesso`, { quemFala: "todo_mundo" })).status).toBe(400);
      expect((await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/liberar`, { para: "pessoa", slackUserId: "UDANIEL", nome: "Daniel" })).status).toBe(200);
      expect((await srv.chamar(l.s, "PATCH", `/slack/bots/${l.agenteId}/modo`, { modo: "seguir_thread" })).status).toBe(200);
      const repos = criarRepos(trx, MARLON);
      const app = await repos.slack.appVivoDoAgente(l.agenteId);
      expect(app).toMatchObject({ quemFala: "escolhidas", ondeFala: "alguns_canais", modoResposta: "seguir_thread" });
      expect(await repos.slack.canais(l.slackAppId)).toEqual([expect.objectContaining({ canalId: "C1", nome: "produto" })]);
      expect(await repos.slack.pessoas(l.slackAppId)).toEqual([expect.objectContaining({ slackUserId: "UDANIEL" })]);
      const depois = (await (await srv.chamar(l.s, "GET", `/slack/bots/${l.agenteId}`)).json()) as { pedidos: unknown[] };
      expect(depois.pedidos).toEqual([]);
      const appIdSlack = app?.appId ?? "";
      const rem = (await (await srv.chamar(l.s, "DELETE", `/slack/bots/${l.agenteId}`)).json()) as { ids: { apagadoNoSlack: string } };
      expect(rem.ids.apagadoNoSlack).toBe("sim");
      expect(slack.apps.has(appIdSlack)).toBe(false);
      expect(await repos.slack.appVivoDoAgente(l.agenteId)).toBeNull();
      expect(await botToken({ repos, escopo: MARLON, agora: () => Date.now() }, chaves, l.agenteId)).toBeNull();
    });
  });

  it("recusas: local explica o que fazer (D2), flag desligada, refresh inválido, Slack recusando o manifesto vira erro", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Vera" });
      const sl = await local.entrar("marlon");
      const r = await local.chamar(sl, "POST", `/slack/bots/${agenteId}/levar`);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { mensagem?: string; codigo: string }).codigo).toBe("slack_so_compartilhado");
      const s = await srv.entrar("marlon");
      ligado = false;
      try {
        expect((await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`)).status).toBe(403);
      } finally {
        ligado = true;
      }
      expect((await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxb-nao-e-refresh" })).status).toBe(400);
      // Sem token de configuração: o cartão de colar volta (409 slack_sem_config).
      const sem = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`);
      expect(((await sem.json()) as { codigo: string }).codigo).toBe("slack_sem_config");
      await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" });
      slack.falhar("criarApp", "invalid_manifest");
      const recusado = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`);
      expect(((await recusado.json()) as { codigo: string }).codigo).toBe("slack_recusou");
      expect(await criarRepos(trx, MARLON).slack.appVivoDoAgente(agenteId)).toMatchObject({ estado: "erro" });
    });
  });

  it("revisão: levar de novo depois de removido no Slack verifica o endereço novo (o signing secret velho sai antes)", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const state = new URL(l.url).searchParams.get("state") ?? "";
      await retorno(`code=abc&state=${encodeURIComponent(state)}`, l.cookie);
      const repos = criarRepos(trx, MARLON);
      await repos.slack.mudarApp(l.slackAppId, { estado: "removido_no_slack" });
      // O Slack verifica o request_url DURANTE o apps.manifest.create, antes de o nod ter o signing secret do app novo.
      const original = slack.criarApp.bind(slack);
      const verificacoes: { status: number; corpo: unknown }[] = [];
      slack.criarApp = async (config, manifesto) => {
        const url = (manifesto as { settings: { event_subscriptions: { request_url: string } } }).settings.event_subscriptions.request_url;
        const r = await fetch(`${srv.url}${new URL(url).pathname}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "url_verification", challenge: "desafio-novo" }) });
        verificacoes.push({ status: r.status, corpo: await r.json() });
        return original(config, manifesto);
      };
      try {
        const de_novo = await srv.chamar(l.s, "POST", `/slack/bots/${l.agenteId}/levar`);
        expect(de_novo.status).toBe(200);
      } finally {
        slack.criarApp = original;
      }
      expect(verificacoes).toEqual([{ status: 200, corpo: { challenge: "desafio-novo" } }]);
    });
  });

  it("revisão: com a flag desligada nenhuma rota da dona muda nada; no local, todas dizem o que fazer (D2)", async () => {
    await withRollback(MARLON, async (trx) => {
      const l = await levar(trx);
      const state = new URL(l.url).searchParams.get("state") ?? "";
      await retorno(`code=abc&state=${encodeURIComponent(state)}`, l.cookie);
      const mudancas: [string, string, unknown][] = [
        ["PATCH", `/slack/bots/${l.agenteId}/acesso`, { quemFala: "time" }],
        ["PATCH", `/slack/bots/${l.agenteId}/modo`, { modo: "seguir_thread" }],
        ["POST", `/slack/bots/${l.agenteId}/liberar`, { para: "time" }],
        // QA do ADA-338: o "Atualizar no Slack" (mexe no manifesto do app no Slack) também fica atrás da flag e do D2.
        ["POST", `/slack/bots/${l.agenteId}/atualizar`, {}],
        ["DELETE", `/slack/bots/${l.agenteId}`, undefined],
      ];
      ligado = false;
      try {
        for (const [metodo, caminho, corpo] of mudancas) expect((await srv.chamar(l.s, metodo, caminho, corpo)).status, `${metodo} ${caminho}`).toBe(403);
      } finally {
        ligado = true;
      }
      const sl = await local.entrar("marlon");
      for (const [metodo, caminho, corpo] of mudancas) {
        const r = await local.chamar(sl, metodo, caminho, corpo);
        expect(r.status, `${metodo} ${caminho}`).toBe(400);
        expect(((await r.json()) as { codigo: string }).codigo).toBe("slack_so_compartilhado");
      }
      expect(await criarRepos(trx, MARLON).slack.appVivoDoAgente(l.agenteId)).toMatchObject({ estado: "conectado", quemFala: "so_eu", modoResposta: "so_mencoes" });
    });
  });

  it("app preso em criando (o levar caiu no meio): enquanto é recente, espera; velho, levar recomeça", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Iara" });
      const repos = criarRepos(trx, MARLON);
      const preso = await repos.slack.criarApp({ agenteId, prefixo: "abcdefgh", hash: Buffer.alloc(32, 3) }, Date.now());
      const s = await srv.entrar("marlon");
      await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" });
      const recente = (await (await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`)).json()) as { ids: { slackAppId: string; estado: string } };
      expect(recente.ids).toMatchObject({ slackAppId: preso?.id, estado: "criando" });
      await trx`update slack_apps set criado_em = now() - interval '10 minutes' where id = ${preso?.id ?? ""}`;
      // Revisão: a vista diz que parou no meio, para a tela oferecer Tentar de novo.
      const vista = (await (await srv.chamar(s, "GET", `/slack/bots/${agenteId}`)).json()) as { criandoPreso: boolean; texto: string };
      expect(vista).toMatchObject({ criandoPreso: true, texto: "A criação do app no Slack parou no meio. Tente de novo." });
      const velho = (await (await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`)).json()) as { ids: { slackAppId: string; estado: string } };
      expect(velho.ids.slackAppId).not.toBe(preso?.id);
      expect(velho.ids.estado).toBe("aguardando_instalacao");
    });
  });
});
