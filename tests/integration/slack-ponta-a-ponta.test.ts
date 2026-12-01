import { afterAll, beforeAll, expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { criarRotasSlack, TEXTO_PEDI_LIBERACAO, type DepsRotasSlack } from "../../src/adapters/http/rotas/slack.ts";
import { criarSlackFalso, type SlackFalso } from "../../src/adapters/slack/falso.ts";
import { criarRespostaNoSlack } from "../../src/adapters/slack/responder.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import { assinarSlackV0 } from "../../src/services/token-slack.ts";
import type { Escopo, Transacao, Tx } from "../../src/shared/types.ts";
import type { SaidaAssentarTurno } from "../../src/use-cases/assentar-turno.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorDeTeste, type ServidorDeTeste } from "../helpers/servidor-de-teste.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-200 de ponta a ponta com o Slack falso, pelas rotas de verdade: a dona leva o bot, instala, o Slack verifica a
 * URL, alguém sem acesso pede liberação (C1), a dona libera (C2), a menção vira turno e a fala volta na thread.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal("3e".repeat(32)) });

let trxAtual: Tx | null = null;
const txPara = (escopo: Escopo): Transacao => async (fn) => {
  if (!trxAtual) throw new Error("teste sem transação aberta");
  await vincularEscopo(trxAtual, escopo);
  return fn(trxAtual);
};

describeIntegracao("bot no Slack de ponta a ponta (ADR-200)", () => {
  let srv: ServidorDeTeste;
  let slack: SlackFalso;
  const pendentes: Promise<void>[] = [];

  beforeAll(async () => {
    slack = criarSlackFalso();
    const semTrx = depsSobre({} as never, MARLON);
    const deps: DepsRotasSlack = {
      txPara, services: semTrx.deps.services, useCases: semTrx.deps.useCases, agora: () => Date.now(), chaves, cliente: slack,
      ligadoPara: () => true, modo: "compartilhado", urlPublica: "https://nod.exemplo", aoProcessar: (p) => void pendentes.push(p),
    };
    srv = await servidorDeTeste(criarRotasSlack(deps));
  });
  afterAll(() => srv.close());

  it("levar → verificar URL → instalar → C1 → C2 → menção vira turno → a fala volta na thread", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Elis" });
      const s = await srv.entrar("marlon");
      await srv.chamar(s, "POST", "/slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" });
      const levar = await srv.chamar(s, "POST", `/slack/bots/${agenteId}/levar`);
      const { ids } = (await levar.json()) as { ids: { url: string } };
      const cookie = (levar.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      const [appSlack] = [...slack.apps.values()].slice(-1);
      const urlEventos = (appSlack?.manifesto as { settings: { event_subscriptions: { request_url: string } } }).settings.event_subscriptions.request_url;
      const caminho = new URL(urlEventos).pathname;
      const post = (corpo: unknown, assinar = true) => {
        const cru = Buffer.from(JSON.stringify(corpo));
        const ts = String(Math.floor(Date.now() / 1000));
        return fetch(`${srv.url}${caminho}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-slack-request-timestamp": ts, ...(assinar ? { "x-slack-signature": assinarSlackV0(appSlack?.signingSecret ?? "", ts, cru) } : {}) },
          body: cru,
        });
      };

      // O Slack verifica a URL (aqui já com o signing secret) e a dona instala.
      expect(await (await post({ type: "url_verification", challenge: "c1" })).json()).toEqual({ challenge: "c1" });
      const state = new URL(ids.url).searchParams.get("state") ?? "";
      const volta = await fetch(`${srv.url}/api/slack/instalar/retorno?code=x&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
      expect(volta.headers.get("location")).toBe(`/?bot=${agenteId}&slack=conectado`);

      // Daniel menciona sem acesso (padrão: só a dona): C1 na thread, pedido para a dona.
      slack.usuarios.set("UDANIEL", "Daniel");
      const mencao = (ev: string, ts: string) => ({ type: "event_callback", team_id: "T0001", event_id: ev, event: { type: "app_mention", user: "UDANIEL", channel: "C1", ts, text: "<@U0BOT> resume o canal" } });
      await post(mencao("Ev1", "10.1"));
      while (pendentes.length) await pendentes.shift();
      expect(slack.postadas.at(-1)).toMatchObject({ canal: "C1", threadTs: "10.1", texto: TEXTO_PEDI_LIBERACAO });
      const vista = (await (await srv.chamar(s, "GET", `/slack/bots/${agenteId}`)).json()) as { pedidos: { slackUserId: string; nome: string }[] };
      expect(vista.pedidos).toEqual([expect.objectContaining({ slackUserId: "UDANIEL", nome: "Daniel" })]);
      await srv.chamar(s, "POST", `/slack/bots/${agenteId}/liberar`, { para: "pessoa", slackUserId: "UDANIEL", nome: "Daniel" });

      // Liberado: a menção abre o turno numa conversa da thread; a fala do turno volta na mesma thread.
      expect(await (await post(mencao("Ev2", "20.2"))).json()).toEqual({ codigo: "aceito" });
      while (pendentes.length) await pendentes.shift();
      const repos = criarRepos(trx, MARLON);
      const thread = await repos.slack.thread((await repos.slack.appVivoDoAgente(agenteId))?.id ?? "", "C1", "20.2");
      expect(thread).not.toBeNull();
      const [turno] = await trx<{ id: string }[]>`select id from turnos where conversa_id = ${thread?.conversaId ?? ""}`;
      expect(turno).toBeDefined();
      const dentro = async <T,>(escopo: Escopo, fn: (d: ReturnType<typeof depsSobre>["deps"]) => Promise<T>) => {
        await vincularEscopo(trx, escopo);
        return fn(depsSobre(trx, escopo).deps);
      };
      const responder = criarRespostaNoSlack({ dentro, chaves, cliente: slack, agora: () => Date.now() });
      const saida = { turno: { id: turno?.id, conversaId: thread?.conversaId, estado: "concluido" }, tardia: false } as unknown as SaidaAssentarTurno;
      await responder(MARLON, { entrega: { turnoId: turno?.id ?? "", machineId: "m", seqLocal: 1, fala: { tipo: "texto", texto: "**Resumo**: tudo certo" }, resultado: {} as never }, saida });
      expect(slack.postadas.at(-1)).toMatchObject({ canal: "C1", threadTs: "20.2", texto: "*Resumo*: tudo certo" });
      expect(slack.postadas.at(-1)?.botToken).toMatch(/^xoxb-falso-/);
    });
  });
});
