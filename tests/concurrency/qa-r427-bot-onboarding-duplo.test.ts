import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { criarBotDoOnboarding } from "../../src/use-cases/onboarding.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA r427 (QA-355): o card "Novo bot" do onboarding sem voz (POST onboarding/bot) enviado duas vezes ao mesmo tempo
 * — duas abas, ou o clique de novo depois de um timeout com o primeiro ainda rodando. Cada pedido lia
 * `onboarding_bot_id` vazio antes de o outro gravar e os dois criavam o bot: a pessoa ficava com dois "Faustino" e só
 * o segundo era o bot do onboarding. Em conexões de verdade.
 */
const PESSOA: Escopo = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const ids = { agentes: [] as string[], conversas: [] as string[] };

async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, PESSOA);
    await trx`set local lock_timeout = '10s'`;
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}

describeIntegracao("QA r427: bot do onboarding criado duas vezes ao mesmo tempo", () => {
  afterEach(async () => {
    const ags = await escopado((trx) => trx<{ id: string }[]>`select id from agentes where owner_id = ${PESSOA.pessoaId}`);
    ids.agentes.push(...ags.map((a) => a.id));
    await escopado((trx) => trx`delete from preferencias where owner_id = ${PESSOA.pessoaId}`);
    await limparPessoaE2E(db, dbDono, PESSOA, ids);
  });

  it("dois pedidos simultâneos criam um bot só; o outro recusa com 'já criou'", async () => {
    await escopado(async (trx) => {
      const { repos } = depsSobre(trx, PESSOA);
      await repos.onboarding.definirEtapa("configurando");
      await repos.onboarding.anotar("objetivo", "Atender clientes por e-mail");
    });
    // Os dois leem o onboarding antes de qualquer um gravar: cada transação espera a outra chegar ao mesmo ponto.
    let soltar: () => void = () => {};
    const largada = new Promise<void>((ok) => { soltar = ok; });
    let prontas = 0;
    const esperarOutra = async () => { if (++prontas === 2) soltar(); await Promise.race([largada, new Promise((ok) => setTimeout(ok, 500))]); };
    const criar = () => escopado(async (trx) => {
      const d = depsSobre(trx, PESSOA).deps;
      const o = d.repos.onboarding;
      const buscar = o.buscar.bind(o);
      const buscarTravando = o.buscarTravando.bind(o);
      o.buscar = async () => { const r = await buscar(); await esperarOutra(); return r; };
      o.buscarTravando = async () => { const r = await buscarTravando(); await esperarOutra(); return r; };
      return criarBotDoOnboarding(d, { nome: "Faustino", descricao: "Lê os meus e-mails e responde clientes." });
    });
    const rs = await Promise.allSettled([criar(), criar()]);
    const bots = await escopado((trx) => trx<{ id: string }[]>`select id from agentes where owner_id = ${PESSOA.pessoaId} and excluido_em is null`);
    const [pref] = await escopado((trx) => trx<{ onboarding_bot_id: string }[]>`select onboarding_bot_id from preferencias where owner_id = ${PESSOA.pessoaId}`);
    expect(bots).toHaveLength(1);
    expect(pref?.onboarding_bot_id).toBe(bots[0]!.id);
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const recusa = rs.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((recusa.reason as { code?: string; message?: string }).message ?? "").toMatch(/estado_invalido/);
  });
});
