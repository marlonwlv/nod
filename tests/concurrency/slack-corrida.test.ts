import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { criarSlackFalso } from "../../src/adapters/slack/falso.ts";
import { ErroSlack } from "../../src/adapters/slack/erro.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { abrirTurnoDoSlack, type TrabalhoDoSlack } from "../../src/use-cases/slack/receber-evento.ts";
import { guardarTokenDeConfiguracao, tokenDeConfiguracao } from "../../src/use-cases/slack/segredos.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E, limparTenantE2E, varrerSobrasDaPessoa } from "./limpeza-e2e.ts";

/**
 * ADR-200, revisão do PR: duas corridas do bot no Slack em duas transações reais (latch + pg_stat_activity, no molde de
 * apps-limite-corrida). A fila de 3 turnos por thread, quando dois eventos da mesma thread abrem turno ao mesmo tempo; e o
 * refresh do token de configuração (de uso único no Slack), quando dois "Levar ao Slack" o giram ao mesmo tempo.
 */
// Um tenant só do teste: a chave do cofre dele (embrulhada pela mestra daqui) commita e sai no fim, sem tocar o padrão.
const PESSOA: Escopo = { tenantId: randomUUID(), pessoaId: randomUUID() };
const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal(randomBytes(32).toString("hex")) });

async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, PESSOA);
    await trx`set local lock_timeout = '10s'`;
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}
const depsDe = (trx: Tx): Deps => depsSobre(trx, PESSOA).deps;

/** A segunda transação está parada numa trava do Postgres (de linha ou advisory). */
async function alguemEsperandoTrava(prazoMs = 5_000): Promise<boolean> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    const [l] = await db<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock' and (query ilike '%slack_threads%' or query ilike '%pg_advisory_xact_lock%')`;
    if ((l?.n ?? 0) > 0) return true;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  return false;
}

/** A primeira roda inteira e segura a tx aberta; a segunda começa. Sem trava, a segunda não vê o que a primeira gravou. */
async function corrida<A, B>(primeira: (d: Deps) => Promise<A>, segunda: (d: Deps) => Promise<B>): Promise<{ a: A; b: B | unknown; esperou: boolean }> {
  let soltar!: () => void;
  const segura = new Promise<void>((ok) => (soltar = ok));
  let foi!: (v: A) => void;
  let caiu!: (e: unknown) => void;
  const primeiraFoi = new Promise<A>((ok, erro) => ((foi = ok), (caiu = erro)));
  const t1 = escopado(async (trx) => {
    foi(await primeira(depsDe(trx)));
    await segura;
  }).catch((e: unknown) => caiu(e));
  const a = await primeiraFoi;
  const t2 = escopado((trx) => segunda(depsDe(trx))).catch((e: unknown) => e);
  const esperou = await Promise.race([alguemEsperandoTrava(), t2.then(() => false)]);
  soltar();
  await t1;
  return { a, b: await t2, esperou };
}

describeIntegracao("bot no Slack sob corrida (ADR-200, revisão)", () => {
  beforeAll(async () => {
    await dbDono`insert into tenants (id, nome) values (${PESSOA.tenantId}, 'Slack sob corrida')`;
    await dbDono`insert into pessoas (tenant_id, id, nome, iniciais) values (${PESSOA.tenantId}, ${PESSOA.pessoaId}, 'Dona do teste', 'DT')`;
  });
  afterEach(async () => {
    await varrerSobrasDaPessoa(db, dbDono, PESSOA);
  });
  afterAll(async () => {
    await limparPessoaE2E(db, dbDono, PESSOA, { agentes: [], conversas: [] });
    // O dono só apaga a chave do tenant pela policy da purga (o GUC do tenant, como em minha-conta-purga): com o escopo
    // de pessoa, o DELETE do dono via 0 linha sob FORCE RLS e a chave ficava no banco de teste depois de cada rodada.
    const apagadas = await dbDono.begin(async (trx) => {
      await trx`select set_config('nod.purga_tenant', ${PESSOA.tenantId}, true)`;
      return trx`delete from cofre_chaves_tenant where tenant_id = ${PESSOA.tenantId}`;
    });
    expect(apagadas.count).toBe(1);
    await limparTenantE2E(dbDono, PESSOA.tenantId);
  });

  it("dois eventos da mesma thread com 2 turnos abertos: um abre o 3º, o outro recebe a fila cheia", async () => {
    const { appId, agenteId } = await escopado(async (trx) => {
      const d = depsDe(trx);
      const agenteId = randomUUID();
      await d.repos.agentes.criar({ id: agenteId, nome: `Slack ${agenteId.slice(0, 6)}`, dono: "pessoa", forma: "shape-hex", cor: "c-purple", modelo: "m", confirmado: true });
      const app = await d.repos.slack.criarApp({ agenteId, prefixo: "corrida1", hash: randomBytes(32) }, Date.now());
      await d.repos.slack.mudarApp(app!.id, { estado: "conectado", teamId: "T0001", botUserId: "U0BOT", instaladoPor: "U0DONO", quemFala: "time" });
      const conversaId = randomUUID();
      await d.repos.conversas.criar({ id: conversaId, tipo: "propria", agenteId, visibility: "privado" });
      await d.repos.slack.ligarThread({ appId: app!.id, canalId: "C1", chaveThread: "100.1", conversaId, dm: false, canalNome: "produto" });
      for (let i = 0; i < 2; i++) await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: `aberto ${i}`, entradaConfianca: "nao_confiavel", modelo: "m" });
      return { appId: app!.id, agenteId };
    });
    const trabalho = (eventId: string): TrabalhoDoSlack => ({
      tipo: "turno", appId, agenteId, eventId, teamId: "T0001", agente: false,
      roteamento: { tipo: "responder", origem: "mencao", canal: "C1", dm: false, chaveThread: "100.1", responderEm: "100.1", quem: "UDANIEL", texto: "mais um", ts: `10${eventId}.5`, temAnexo: false, exigeThreadConhecida: false },
    });
    const contexto = { quem: { id: "UDANIEL", nome: "Daniel" }, canal: { id: "C1", nome: "produto", proposito: "", topico: "", dm: false }, anteriores: [], texto: "mais um", temAnexo: false, linkDaMensagem: null };
    const abrir = (eventId: string) => (d: Deps) => abrirTurnoDoSlack(d, { trabalho: trabalho(eventId), contexto, emoldurado: "<moldura>", executor: "catcher" });
    const { a, b, esperou } = await corrida(abrir("1"), abrir("2"));
    expect(a.data.tipo).toBe("aberto");
    expect(esperou).toBe(true);
    expect(b).toMatchObject({ data: { tipo: "fila_cheia" } });
    const vivos = await escopado(async (trx) => {
      const t = await depsDe(trx).repos.slack.thread(appId, "C1", "100.1");
      return (await depsDe(trx).repos.turnos.vivosDaConversa(t!.conversaId)).length;
    });
    expect(vivos).toBe(3);
  });

  it("dois 'Levar ao Slack' com o token vencido: um gira o refresh (de uso único), o outro espera e usa o par novo", async () => {
    const slack = criarSlackFalso();
    const usados = new Set<string>();
    const original = slack.rotacionarTokenDeConfiguracao.bind(slack);
    // O Slack invalida o refresh assim que ele é usado: girar o mesmo de novo é recusado.
    slack.rotacionarTokenDeConfiguracao = async (refresh, agora) => {
      if (usados.has(refresh)) throw new ErroSlack("invalid_refresh_token");
      usados.add(refresh);
      return original(refresh, agora);
    };
    await escopado((trx) => guardarTokenDeConfiguracao(depsDe(trx), chaves, { token: "xoxe.xoxp-vencido", refreshToken: "xoxe-1-velho", expiraEm: Date.now() - 1 }));
    const girar = (d: Deps) => tokenDeConfiguracao(d, chaves, slack);
    const { a, b, esperou } = await corrida(girar, girar);
    expect(esperou).toBe(true);
    expect(b).toBe(a);
    expect(slack.chamadas.filter((c) => c === "rotacionarTokenDeConfiguracao")).toHaveLength(1);
  });
});
