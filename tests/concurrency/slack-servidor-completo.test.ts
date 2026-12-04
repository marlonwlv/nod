import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { TEXTO_PEDI_LIBERACAO } from "../../src/adapters/http/rotas/slack.ts";
import { criarSlackFalso } from "../../src/adapters/slack/falso.ts";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import { CAPACIDADES_HARNESS } from "../../src/contracts/harness.ts";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import type { Entrega } from "../../src/contracts/ponte.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { assinarSlackV0 } from "../../src/services/token-slack.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E, varrerSobrasDaPessoa } from "./limpeza-e2e.ts";

/**
 * ADR-200, QA do PR: o bot no Slack no servidor COMPLETO (compor.ts + boot.ts), não só nas rotas soltas. Prova o que
 * os testes de integração não alcançam: a flag `canal.slack` lida da fonte de flags remotas (só para quem está na regra),
 * o modo compartilhado ligando a rota de eventos, e a fala do turno voltando na thread pelo gancho `depoisDoCommit` da
 * ponte quando uma máquina entrega o turno. O Slack é o falso; a máquina é a ponte HTTP de verdade com um Mac de mentira.
 */
const DONA = randomUUID();
const OUTRA = randomUUID();
const URL_PUBLICA = "https://nod.exemplo";

describeIntegracao("bot no Slack no servidor completo (ADR-200, QA)", () => {
  let srv: ServidorCompleto | null = null;
  let chaveDoTenantCriada = false;
  const criados = { agentes: [] as string[], conversas: [] as string[] };

  afterAll(async () => {
    if (!srv) return;
    const s = srv;
    await s.fechar();
    await s.db.begin(async (tx) => { await vincularEscopo(tx, s.pessoa); await tx`delete from maquina_tokens where owner_id = ${DONA}`; });
    await limparPessoaE2E(s.db, s.dbDono, s.pessoa, criados);
    await varrerSobrasDaPessoa(s.db, s.dbDono, s.pessoa);
    // A chave do cofre que ESTE teste criou no tenant padrão sai (pela policy da purga): embrulhada pela mestra do
    // servidor de teste, ela quebraria os testes de integração que abrem o cofre do tenant padrão com outra mestra.
    if (chaveDoTenantCriada) {
      await s.dbDono.begin(async (trx) => {
        await trx`select set_config('nod.purga_tenant', ${TENANT_PADRAO}, true)`;
        await trx`delete from cofre_chaves_tenant where tenant_id = ${TENANT_PADRAO} and owner_id = ${DONA}`;
      });
    }
    await s.dbDono`delete from pessoas where tenant_id = ${TENANT_PADRAO} and id = ${OUTRA}`;
    await s.desligar();
  });

  it("flag só para a dona; levar → instalar → C1 → liberar → menção vira turno → a máquina entrega → a fala volta na thread", async () => {
    const slack = criarSlackFalso();
    srv = await servidorCompleto({
      pessoaId: DONA, clienteSlack: slack,
      env: { NOD_MODO: "compartilhado", NOD_LONGPOLL_MS: "50", NOD_URL_PUBLICA: URL_PUBLICA, NOD_FLAGS: JSON.stringify([{ flag: "canal.slack", valor: true, pessoas: [DONA] }]) },
    });
    const s = srv;
    const [antes] = await s.dbDono.begin(async (trx) => {
      await trx`select set_config('nod.purga_tenant', ${TENANT_PADRAO}, true)`;
      return trx<{ n: number }[]>`select count(*)::int as n from cofre_chaves_tenant where tenant_id = ${TENANT_PADRAO}`;
    });
    chaveDoTenantCriada = (antes?.n ?? 0) === 0;

    // A flag vem da regra remota: a outra pessoa do mesmo servidor não vê o Slack e não muda nada.
    await s.dbDono`insert into pessoas (tenant_id, id, nome, iniciais) values (${TENANT_PADRAO}, ${OUTRA}, 'Outra Pessoa', 'OP') on conflict do nothing`;
    const outra = s.sessaoDe({ tenantId: TENANT_PADRAO, pessoaId: OUTRA });
    expect(await s.json("GET", "slack/configuracao", undefined, outra)).toMatchObject({ disponivel: true, ligado: false });
    expect((await s.chamar("POST", "slack/configuracao", { refreshToken: "xoxe-1-colado-pela-outra" }, outra)).status).toBe(403);
    expect(slack.chamadas).toEqual([]);
    expect(await s.json("GET", "slack/configuracao")).toEqual({ disponivel: true, ligado: true, temConfiguracao: false });

    // Um Mac de mentira na ponte HTTP, para puxar e entregar o turno do Slack.
    const { chave, dados } = await s.json<{ chave: string; dados: { id: string } }>("POST", "maquinas/chaves", { nome: "Mac" });
    const pedir = (nome: string, body: unknown = {}) => fetch(`${s.url}/api/maquina/${nome}`, {
      method: "POST", headers: { authorization: `Bearer ${chave}`, "content-type": "application/json", "x-nod-versao": "0.4.0-rc.14" }, body: JSON.stringify(body),
    });
    const pronto = { estado: "pronto", versao: "fake-sem-custo", em: 0 };
    expect((await pedir("conectar", { nome: "Mac", plataforma: "darwin", versaoContrato: 1, inventario: pronto, harnesses: { "claude-cli": pronto }, capacidades: { "claude-cli": CAPACIDADES_HARNESS["claude-cli"] } })).status).toBe(200);

    const { agente, conversa } = await s.json<{ agente: Agente; conversa: Conversa }>("POST", "agentes", { dono: "pessoa", nome: "Elis" });
    criados.agentes.push(agente.id);
    criados.conversas.push(conversa.id);

    // Levar ao Slack e instalar (o retorno do OAuth com o cookie do navegador que começou).
    expect((await s.chamar("POST", "slack/configuracao", { refreshToken: "xoxe-1-colado-pela-dona" })).status).toBe(200);
    const levar = await s.chamar("POST", `slack/bots/${agente.id}/levar`);
    expect(levar.status).toBe(200);
    const { ids } = (await levar.json()) as { ids: { url: string } };
    const cookie = (levar.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const [appSlack] = [...slack.apps.values()].slice(-1);
    const urlEventos = (appSlack?.manifesto as { settings: { event_subscriptions: { request_url: string } } }).settings.event_subscriptions.request_url;
    expect(urlEventos.startsWith(`${URL_PUBLICA}/api/slack/eventos/sk_`)).toBe(true);
    const state = new URL(ids.url).searchParams.get("state") ?? "";
    const volta = await fetch(`${s.url}/api/slack/instalar/retorno?code=x&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
    expect(volta.headers.get("location")).toBe(`/?bot=${agente.id}&slack=conectado`);

    const post = (corpo: unknown) => {
      const cru = Buffer.from(JSON.stringify(corpo));
      const ts = String(Math.floor(Date.now() / 1000));
      return fetch(`${s.url}${new URL(urlEventos).pathname}`, {
        method: "POST", headers: { "content-type": "application/json", "x-slack-request-timestamp": ts, "x-slack-signature": assinarSlackV0(appSlack?.signingSecret ?? "", ts, cru) }, body: cru,
      });
    };
    const mencao = (ev: string, ts: string) => ({ type: "event_callback", team_id: "T0001", event_id: ev, event: { type: "app_mention", user: "UDANIEL", channel: "C1", ts, text: "<@U0BOT> resume o canal" } });

    // C1: Daniel ainda não tem acesso (padrão: só a dona). O aviso sai na thread; a dona libera para o time.
    expect(await (await post(mencao("Ev1", "10.1"))).json()).toEqual({ codigo: "aceito" });
    await s.esperar(async () => slack.postadas.find((m) => m.threadTs === "10.1"), { nome: "aviso C1 na thread" });
    expect(slack.postadas.find((m) => m.threadTs === "10.1")?.texto).toBe(TEXTO_PEDI_LIBERACAO);
    expect((await s.chamar("POST", `slack/bots/${agente.id}/liberar`, { para: "time" })).status).toBe(200);

    // A menção vira turno; a máquina puxa (o plano é o do Slack: D8) e entrega; a fala volta na MESMA thread, em mrkdwn.
    expect(await (await post(mencao("Ev2", "20.2"))).json()).toEqual({ codigo: "aceito" });
    const plano = await s.esperar(async () => {
      const r = await pedir("puxar");
      if (r.status !== 200) return null;
      return ((await r.json()) as { plano?: PlanoTurno }).plano ?? null;
    }, { nome: "turno do Slack puxado pela máquina" });
    expect(plano.catalogo.ferramentas.map((f) => f.nome)).toEqual(["pedir_aprovacao"]);
    expect((plano.nativas ?? []).filter((n) => !["WebSearch", "WebFetch"].includes(n))).toEqual([]);
    criados.conversas.push(plano.conversaId);
    const sinais = { attempted: true, rejected: false, promptSubmitted: true, producedOutput: true };
    const fala = "**Resumo**: tudo certo";
    // Regressão de 03/12/2026: no executor local, a última volta pode sair pela renovação e já ficar na conversa;
    // a entrega final vem vazia para não duplicá-la. O gancho depoisDoCommit ainda precisa publicar essa fala no Slack.
    expect((await pedir("renovar", { turnoId: plano.turnoId, machineId: dados.id, sinais, eventos: [], falas: [{ seq: 1, texto: fala }] })).status).toBe(200);
    const entrega: Entrega = {
      turnoId: plano.turnoId, machineId: dados.id, seqLocal: 1, fala: { tipo: "texto", texto: "" },
      resultado: { desfecho: "sucesso", texto: "", sessaoCli: null, sinais, custoUsd: 0, tokens: { entrada: 0, saida: 0, cacheLeitura: 0, cacheCriacao: 0 }, ferramentasChamadas: [], negacoesPermissao: [] },
    };
    expect((await pedir("entregar", entrega)).status).toBe(200);
    const resposta = await s.esperar(async () => slack.postadas.find((m) => m.threadTs === "20.2"), { nome: "a fala na thread" });
    expect(resposta).toMatchObject({ canal: "C1", texto: "*Resumo*: tudo certo" });
    expect(resposta.botToken).toMatch(/^xoxb-falso-/);
    // Uma vez só: entregar de novo (a mesma seq) não posta outra.
    expect((await pedir("entregar", entrega)).status).toBe(200);
    expect(slack.postadas.filter((m) => m.threadTs === "20.2")).toHaveLength(1);
  }, 60_000);
});
