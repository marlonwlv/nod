import { afterAll, beforeAll, expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { criarRotasSlack, TEXTO_FILA_CHEIA, TEXTO_PEDI_LIBERACAO, type DepsRotasSlack } from "../../src/adapters/http/rotas/slack.ts";
import { criarSlackFalso, type SlackFalso } from "../../src/adapters/slack/falso.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import { assinarSlackV0, cunharTokenSlack } from "../../src/services/token-slack.ts";
import { POR_IP } from "../../src/adapters/http/rotas/webhook.ts";
import { CORPO_MAX_WEBHOOK } from "../../src/domain/rotina-webhook.ts";
import type { Escopo, Transacao, Tx } from "../../src/shared/types.ts";
import { guardarBotToken, guardarCredenciaisDoApp } from "../../src/use-cases/slack/segredos.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_ANA, PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorDeTeste, type ServidorDeTeste } from "../helpers/servidor-de-teste.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-200 pela rota pública de verdade, no Postgres: `POST /api/slack/eventos/<token>`. Assinatura v0, desafio de
 * verificação, dedupe dos reenvios, a menção que vira conversa e turno não confiável, o acesso (C1), o modo
 * só-menções, a fila cheia e o interruptor da flag.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const CREDENCIAL = "78".repeat(32);
const BOT = "U0BOT";
const DONO = "U0DONO";
const SEGREDO = "segredo-de-assinatura-de-teste";

let trxAtual: Tx | null = null;
const txPara = (escopo: Escopo): Transacao => async (fn) => {
  if (!trxAtual) throw new Error("teste sem transação aberta");
  await vincularEscopo(trxAtual, escopo);
  return fn(trxAtual);
};

describeIntegracao("rota pública de eventos do Slack (ADR-200)", () => {
  let srv: ServidorDeTeste;
  let slack: SlackFalso;
  let ligado = true;
  const pendentes: Promise<void>[] = [];
  const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal(CREDENCIAL) });

  beforeAll(async () => {
    slack = criarSlackFalso();
    const semTrx = depsSobre({} as never, MARLON);
    const deps: DepsRotasSlack = {
      txPara, services: semTrx.deps.services, useCases: semTrx.deps.useCases, agora: () => Date.now(), chaves, cliente: slack,
      ligadoPara: () => ligado, modo: "compartilhado", urlPublica: "https://nod.exemplo", aoProcessar: (p) => void pendentes.push(p),
    };
    srv = await servidorDeTeste(criarRotasSlack(deps));
  });
  afterAll(() => srv.close());

  async function esperar() {
    while (pendentes.length) await pendentes.shift();
  }

  async function appConectado(trx: Tx, extra: { quemFala?: "time" | "escolhidas" | "so_eu"; modo?: "so_mencoes" | "seguir_thread" } = {}) {
    const { agenteId, conversaId } = await agenteComConversa(trx, MARLON, { nome: "Elis" });
    const repos = criarRepos(trx, MARLON);
    const id = crypto.randomUUID();
    const c = cunharTokenSlack(MARLON, id);
    await repos.slack.criarApp({ id, agenteId, prefixo: c.prefixo, hash: c.hash }, Date.now());
    await repos.slack.mudarApp(id, { estado: "conectado", teamId: "T0001", botUserId: BOT, instaladoPor: DONO, quemFala: extra.quemFala ?? "time", modoResposta: extra.modo ?? "so_mencoes" });
    const dc = { repos, escopo: MARLON, agora: () => Date.now() };
    await guardarCredenciaisDoApp(dc, chaves, agenteId, { clientId: "c", clientSecret: "cs", signingSecret: SEGREDO });
    await guardarBotToken(dc, chaves, agenteId, "xoxb-teste");
    return { repos, appId: id, agenteId, conversaPrincipal: conversaId, token: c.token };
  }

  const post = (token: string, corpo: unknown, o: { segredo?: string; ts?: number; h?: Record<string, string> } = {}) => {
    const cru = Buffer.from(JSON.stringify(corpo));
    const ts = String(Math.floor((o.ts ?? Date.now()) / 1000));
    return fetch(`${srv.url}/api/slack/eventos/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-slack-request-timestamp": ts, "x-slack-signature": assinarSlackV0(o.segredo ?? SEGREDO, ts, cru), ...o.h },
      body: cru,
    });
  };
  const mencao = (eventId: string, texto: string, extra: Record<string, unknown> = {}) => ({
    type: "event_callback", team_id: "T0001", event_id: eventId,
    event: { type: "app_mention", user: "UDANIEL", channel: "C1", ts: "100.1", text: `<@${BOT}> ${texto}`, ...extra },
  });

  it("a menção válida vira conversa da thread e turno NÃO confiável, emoldurado, com a linha na conversa", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      slack.usuarios.set("UDANIEL", "Daniel");
      slack.canais.set("C1", { nome: "produto", proposito: "Discutir o produto", topico: "", privado: false });
      const m = await appConectado(trx);
      const r = await post(m.token, mencao("Ev1", "resume o canal"));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ codigo: "aceito" });
      await esperar();
      const thread = await m.repos.slack.thread(m.appId, "C1", "100.1");
      expect(thread).toMatchObject({ canalNome: "produto", dm: false });
      expect(thread?.conversaId).not.toBe(m.conversaPrincipal);
      const [turno] = await trx<{ entrada_confianca: string; entrada_texto: string; origem: string }[]>`select entrada_confianca, entrada_texto, origem from turnos where conversa_id = ${thread?.conversaId ?? ""}`;
      expect(turno).toMatchObject({ entrada_confianca: "nao_confiavel", origem: "conversa" });
      expect(turno?.entrada_texto).toMatch(/^Você está respondendo no Slack/);
      expect(turno?.entrada_texto).toMatch(/origem="slack"[\s\S]*Daniel escreveu no canal #produto[\s\S]*resume o canal/);
      expect(turno?.entrada_texto).not.toContain(`<@${BOT}>`);
      const linhas = await trx<{ texto: string; assunto: string }[]>`select texto, assunto from mensagens where conversa_id = ${thread?.conversaId ?? ""} and kind = 'sistema'`;
      expect(linhas).toEqual([{ texto: "Daniel (#produto): resume o canal", assunto: "slack.mensagem" }]);
    });
  });

  it("o reenvio do Slack (mesmo event_id) não abre outro turno; a segunda menção na thread usa a mesma conversa", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      expect((await post(m.token, mencao("Ev2", "oi"))).status).toBe(200);
      const repetido = await post(m.token, mencao("Ev2", "oi"), { h: { "x-slack-retry-num": "1" } });
      expect(await repetido.json()).toEqual({ codigo: "duplicado" });
      await esperar();
      expect((await post(m.token, mencao("Ev3", "e mais?", { ts: "105.5", thread_ts: "100.1" }))).status).toBe(200);
      await esperar();
      const threads = await m.repos.slack.threadsDoApp(m.appId);
      expect(threads).toHaveLength(1);
      const [n] = await trx<{ n: number }[]>`select count(*)::int as n from turnos where conversa_id = ${threads[0]?.conversaId ?? ""}`;
      expect(n?.n).toBe(2);
    });
  });

  it("assinatura errada, timestamp velho, token de outro e corpo de navegador são recusados antes de qualquer efeito", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      expect((await post(m.token, mencao("Ev4", "x"), { segredo: "errado" })).status).toBe(401);
      expect((await post(m.token, mencao("Ev5", "x"), { ts: Date.now() - 10 * 60_000 })).status).toBe(401);
      const outro = cunharTokenSlack(MARLON, m.appId).token;
      expect((await post(outro, mencao("Ev6", "x"))).status).toBe(401);
      expect((await post("sk_lixo", mencao("Ev7", "x"))).status).toBe(401);
      expect((await post(m.token, mencao("Ev8", "x"), { h: { origin: "https://site.qualquer" } })).status).toBe(403);
      const [n] = await trx<{ n: number }[]>`select count(*)::int as n from slack_eventos where app_id = ${m.appId}`;
      expect(n?.n).toBe(0);
    });
  });

  it("o desafio de verificação responde no app recém-criado (sem segredo ainda) e, depois, só assinado", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Nova" });
      const repos = criarRepos(trx, MARLON);
      const id = crypto.randomUUID();
      const c = cunharTokenSlack(MARLON, id);
      await repos.slack.criarApp({ id, agenteId, prefixo: c.prefixo, hash: c.hash }, Date.now());
      const r = await fetch(`${srv.url}/api/slack/eventos/${c.token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "url_verification", challenge: "abc123" }) });
      expect(await r.json()).toEqual({ challenge: "abc123" });
      const m = await appConectado(trx);
      const semAssinar = await fetch(`${srv.url}/api/slack/eventos/${m.token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "url_verification", challenge: "x" }) });
      expect(semAssinar.status).toBe(401);
      expect(await (await post(m.token, { type: "url_verification", challenge: "zz" })).json()).toEqual({ challenge: "zz" });
    });
  });

  it("QA do PR: o desafio sem assinatura vale só para o app em criação; sem segredo em outro estado (erro), recusa", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Falhou" });
      const repos = criarRepos(trx, MARLON);
      const id = crypto.randomUUID();
      const c = cunharTokenSlack(MARLON, id);
      await repos.slack.criarApp({ id, agenteId, prefixo: c.prefixo, hash: c.hash }, Date.now());
      await repos.slack.mudarApp(id, { estado: "erro" });
      const r = await fetch(`${srv.url}/api/slack/eventos/${c.token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "url_verification", challenge: "abc123" }) });
      expect(r.status).toBe(401);
    });
  });

  it("QA do PR: com a flag desligada a menção válida num app conectado responde 200 sem efeito (nem dedupe, nem turno, nem aviso)", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      slack.postadas.length = 0;
      const m = await appConectado(trx);
      ligado = false;
      try {
        const r = await post(m.token, mencao("Eoff", "oi"));
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ codigo: "desligado" });
      } finally {
        ligado = true;
      }
      await esperar();
      const [n] = await trx<{ n: number }[]>`select count(*)::int as n from slack_eventos where app_id = ${m.appId}`;
      expect(n?.n).toBe(0);
      expect(await m.repos.slack.threadsDoApp(m.appId)).toEqual([]);
      expect(slack.postadas).toEqual([]);
    });
  });

  it("QA do PR: seguir_thread responde sem menção só na thread que é do bot; quem não tem acesso ali não recebe o C1 a cada mensagem", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      slack.postadas.length = 0;
      const m = await appConectado(trx, { quemFala: "so_eu", modo: "seguir_thread" });
      const doDono = (id: string) => ({ ...mencao(id, "abre a thread"), event: { ...mencao(id, "abre a thread").event, user: DONO } });
      const naThread = (id: string, user: string, thread: string, ts: string) => ({ type: "event_callback", team_id: "T0001", event_id: id, event: { type: "message", user, channel: "C1", channel_type: "channel", ts, thread_ts: thread, text: "e agora?" } });
      expect(await (await post(m.token, doDono("Et1"))).json()).toEqual({ codigo: "aceito" });
      await esperar();
      // Sem menção, na thread que já é conversa do bot: responde (abre o segundo turno na mesma conversa).
      expect(await (await post(m.token, naThread("Et2", DONO, "100.1", "100.2"))).json()).toEqual({ codigo: "aceito" });
      await esperar();
      // Sem menção, numa thread que o bot não conhece: nada.
      expect(await (await post(m.token, naThread("Et3", DONO, "900.1", "900.2"))).json()).toEqual({ codigo: "ignorado" });
      // Daniel conversa com a dona na thread do bot, sem falar com o bot: o bot não pede liberação nem avisa na thread.
      expect(await (await post(m.token, naThread("Et4", "UDANIEL", "100.1", "100.3"))).json()).toEqual({ codigo: "ignorado" });
      await esperar();
      expect(slack.postadas).toEqual([]);
      expect(await m.repos.slack.pedidosDeLiberacao(m.appId)).toEqual([]);
      const threads = await m.repos.slack.threadsDoApp(m.appId);
      expect(threads).toHaveLength(1);
      const [n] = await trx<{ n: number }[]>`select count(*)::int as n from turnos where conversa_id = ${threads[0]?.conversaId ?? ""}`;
      expect(n?.n).toBe(2);
    });
  });

  it("QA do PR: em 'alguns canais', a menção fora da lista não responde nem pede nada (canal_fora)", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      slack.postadas.length = 0;
      const m = await appConectado(trx);
      await m.repos.slack.mudarApp(m.appId, { ondeFala: "alguns_canais" });
      expect(await (await post(m.token, mencao("Ec1", "oi"))).json()).toEqual({ codigo: "ignorado" });
      await esperar();
      const [ev] = await trx<{ desfecho: string }[]>`select desfecho from slack_eventos where app_id = ${m.appId} and event_id = 'Ec1'`;
      expect(ev?.desfecho).toBe("canal_fora");
      expect(slack.postadas).toEqual([]);
      expect(await m.repos.slack.threadsDoApp(m.appId)).toEqual([]);
    });
  });

  it("quem não tem acesso recebe o aviso C1 na thread e nenhum turno abre", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      slack.postadas.length = 0;
      const m = await appConectado(trx, { quemFala: "so_eu" });
      expect((await post(m.token, mencao("Ev9", "me ajuda"))).status).toBe(200);
      await esperar();
      expect(slack.postadas).toMatchObject([{ canal: "C1", threadTs: "100.1", texto: TEXTO_PEDI_LIBERACAO }]);
      expect(await m.repos.slack.threadsDoApp(m.appId)).toEqual([]);
      const [ev] = await trx<{ desfecho: string; quem: string | null }[]>`select desfecho, quem from slack_eventos where app_id = ${m.appId} and event_id = 'Ev9'`;
      expect(ev).toEqual({ desfecho: "pedir_liberacao", quem: "UDANIEL" });
      expect(await m.repos.slack.pedidosDeLiberacao(m.appId)).toEqual([expect.objectContaining({ slackUserId: "UDANIEL" })]);
    });
  });

  it("mensagem de bot, do próprio bot e de canal sem menção no so_mencoes não abrem turno", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      const msg = (id: string, e: Record<string, unknown>) => ({ type: "event_callback", team_id: "T0001", event_id: id, event: { type: "message", channel: "C1", channel_type: "channel", ts: "300.1", thread_ts: "100.1", text: "oi", ...e } });
      for (const [id, e] of [["Eb1", { user: "UX", bot_id: "B1" }], ["Eb2", { user: BOT }], ["Eb3", { user: "UX" }]] as const) {
        expect(await (await post(m.token, msg(id, e))).json()).toEqual({ codigo: "ignorado" });
      }
      await esperar();
      expect(await m.repos.slack.threadsDoApp(m.appId)).toEqual([]);
    });
  });

  it("três turnos abertos na thread: a quarta menção recebe o aviso de fila e não abre turno", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      slack.postadas.length = 0;
      const m = await appConectado(trx);
      for (let i = 0; i < 4; i++) {
        expect((await post(m.token, mencao(`Ef${i}`, `pedido ${i}`, { ts: `10${i}.9`, thread_ts: "100.1" }))).status).toBe(200);
        await esperar();
      }
      const [t] = await m.repos.slack.threadsDoApp(m.appId);
      const [n] = await trx<{ n: number }[]>`select count(*)::int as n from turnos where conversa_id = ${t?.conversaId ?? ""}`;
      expect(n?.n).toBe(3);
      expect(slack.postadas).toMatchObject([{ texto: TEXTO_FILA_CHEIA, threadTs: "100.1" }]);
    });
  });

  it("app_uninstalled marca o app como removido no Slack; a flag desligada responde sem efeito", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      expect((await post(m.token, { type: "event_callback", team_id: "T0001", event_id: "Eu1", event: { type: "app_uninstalled" } })).status).toBe(200);
      expect((await m.repos.slack.appVivoPorId(m.appId))?.estado).toBe("removido_no_slack");
      ligado = false;
      try {
        expect(await (await post(m.token, mencao("Eu2", "x"))).json()).toEqual({ codigo: "desligado" });
      } finally {
        ligado = true;
      }
    });
  });

  it("revisão: o segredo colado no Slack sai redigido também da linha que fica na conversa (e volta no histórico)", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      const segredo = `xoxb-${"1".repeat(12)}-${"a".repeat(24)}`;
      expect((await post(m.token, mencao("Es1", `usa o token ${segredo}`))).status).toBe(200);
      await esperar();
      const thread = await m.repos.slack.thread(m.appId, "C1", "100.1");
      const linhas = await trx<{ texto: string }[]>`select texto from mensagens where conversa_id = ${thread?.conversaId ?? ""} and kind = 'sistema'`;
      expect(linhas).toHaveLength(1);
      expect(linhas[0]?.texto).not.toContain(segredo);
      const [turno] = await trx<{ entrada_texto: string }[]>`select entrada_texto from turnos where conversa_id = ${thread?.conversaId ?? ""}`;
      expect(turno?.entrada_texto).not.toContain(segredo);
    });
  });

  it("revisão: a poda do dedupe roda também nos eventos ignorados (o app recebe toda mensagem do canal)", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      await m.repos.slack.registrarEvento(m.appId, "Evelho", "ignorado", Date.now() - 4 * 24 * 3_600_000);
      const msg = { type: "event_callback", team_id: "T0001", event_id: "Eignorado", event: { type: "message", user: "UX", channel: "C1", channel_type: "channel", ts: "300.1", text: "conversa do canal" } };
      expect(await (await post(m.token, msg)).json()).toEqual({ codigo: "ignorado" });
      const ids = await trx<{ event_id: string }[]>`select event_id from slack_eventos where app_id = ${m.appId} order by event_id`;
      expect(ids.map((x) => x.event_id)).toEqual(["Eignorado"]);
    });
  });

  it("RLS: o token alega a Ana mas o hash é do app do Marlon — recusado", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      const forjado = cunharTokenSlack({ tenantId: TENANT_PADRAO, pessoaId: PESSOA_ANA }, m.appId).token;
      expect((await post(forjado, mencao("Er1", "x"))).status).toBe(401);
    });
  });

  it("QA do PR: corpo acima de 256 KB é 413 sem efeito; rajada de tokens malformados do mesmo IP vira 429 com Retry-After", async () => {
    await withRollback(MARLON, async (trx) => {
      trxAtual = trx;
      const m = await appConectado(trx);
      const grande = await post(m.token, mencao("Egrande", "x".repeat(CORPO_MAX_WEBHOOK)));
      expect(grande.status).toBe(413);
      const [n] = await trx<{ n: number }[]>`select count(*)::int as n from slack_eventos where app_id = ${m.appId}`;
      expect(n?.n).toBe(0);
      // Por último no arquivo: esgota o balde do IP para token malformado (o bem formado tem outro balde).
      let ultimo: Response | null = null;
      for (let i = 0; i <= POR_IP; i++) ultimo = await post(`sk_lixo${i}`, mencao(`El${i}`, "x"));
      expect(ultimo?.status).toBe(429);
      expect(ultimo?.headers.get("retry-after")).toBe("60");
    });
  });
});
