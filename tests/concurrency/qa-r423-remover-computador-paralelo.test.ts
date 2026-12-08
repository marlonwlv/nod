import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { removerComputadorPeloChat } from "../../src/use-cases/remover-computador.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA r423 (QA-350): o bot chama remover_computador várias vezes em paralelo com o mesmo pedido (chamadas paralelas do
 * modelo, retry depois de timeout). Cada chamada roda na própria transação; o anti-repetição da r139 lia "nenhum card
 * aberto" nas duas antes de qualquer commit e cada uma abria o seu "Remover o nod de Mac?". Em conexões de verdade.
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

describeIntegracao("QA r423: remover_computador em paralelo", () => {
  afterEach(async () => {
    await escopado((trx) => trx`delete from preferencias where owner_id = ${PESSOA.pessoaId}`.catch(() => undefined));
    await limparPessoaE2E(db, dbDono, PESSOA, ids);
    await escopado((trx) => trx`delete from maquina_tokens where owner_id = ${PESSOA.pessoaId}`);
  });

  it("quatro chamadas iguais ao mesmo tempo abrem um card só, e todas devolvem o mesmo", async () => {
    const ctx = await escopado(async (trx) => {
      const { deps: d, repos } = depsSobre(trx, PESSOA);
      for (const nome of ["Notebook", "Mac"]) await repos.maquinaTokens.criar({ nome, prefixo: randomBytes(4).toString("hex"), hash: randomBytes(32) });
      const bot = await agenteComConversa(trx, PESSOA, { nome: "Faustino" });
      ids.agentes.push(bot.agenteId);
      ids.conversas.push(bot.conversaId);
      const turno = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "tira o nod do mac", entradaConfianca: "confiavel", modelo: "auto" });
      return { turnoId: turno!.id, agenteId: bot.agenteId, conversaId: bot.conversaId };
    });
    const pedido = { ...ctx, resumo: "Tirar o nod do Mac", computador: "Mac" };
    // As quatro leem "nenhum card" antes de qualquer uma gravar: cada transação espera as outras chegarem ao mesmo ponto.
    let soltar: () => void = () => {};
    const largada = new Promise<void>((ok) => { soltar = ok; });
    let prontas = 0;
    const rs = await Promise.all([1, 2, 3, 4].map(() => escopado(async (trx) => {
      const d = depsSobre(trx, PESSOA).deps;
      const pendentes = d.repos.propostas.pendentesDaConversa.bind(d.repos.propostas);
      d.repos.propostas.pendentesDaConversa = async (c: string) => { const r = await pendentes(c); if (++prontas === 4) soltar(); await Promise.race([largada, new Promise((ok) => setTimeout(ok, 500))]); return r; };
      return removerComputadorPeloChat(d, pedido);
    })));
    const decisoes = new Set(rs.map((r) => (r.data.ok ? r.data.decisao_id : r.data.erro)));
    const cards = await escopado(async (trx) => (await depsSobre(trx, PESSOA).deps.repos.decisoes.pendentesDaConversa(ctx.conversaId)).filter((x) => x.tipo === "lote_bots"));
    expect(cards).toHaveLength(1);
    expect([...decisoes]).toEqual([cards[0]!.id]);
  });
});
