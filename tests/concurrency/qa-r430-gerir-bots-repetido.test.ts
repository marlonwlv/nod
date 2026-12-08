import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import type { AcaoLote } from "../../src/contracts/ferramentas-do-nod.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarAgente } from "../../src/use-cases/criar-agente.ts";
import { gerirBots } from "../../src/use-cases/gerir-bots.ts";
import { garantirNod } from "../../src/use-cases/onboarding.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobreTrx, executar } from "../helpers/deps-l6.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA-358 (r430): gerir_bots repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout ou manda chamadas
 * iguais em paralelo). No manual, cada chamada abria um card igual; no automático, cada uma duplicava o bot de novo e
 * criava outra rotina igual (que roda em dobro). A repetição devolve a resposta da primeira, sem refazer nada; o mesmo
 * lote em outro turno roda de novo (é outro pedido).
 */
const ESCOPO = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };

async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, ESCOPO);
    await trx`set local lock_timeout = '10s'`;
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}

afterAll(async () => {
  const agentes = await escopado((trx) => trx<{ id: string }[]>`select id from agentes where owner_id = ${ESCOPO.pessoaId}`);
  await limparPessoaE2E(db, dbDono, ESCOPO, { agentes: agentes.map((a) => a.id), conversas: [] });
});

async function preparar(modo: "manual" | "automatico", nomeBot: string) {
  return escopado(async (trx) => {
    const d = depsSobreTrx(trx, ESCOPO);
    const { nod } = (await executar(d, garantirNod, {})).data;
    await d.repos.agentes.definirModoAprovacao(nod.id, modo);
    await executar(d, criarAgente, { dono: "pessoa", nome: nomeBot, descricao: "trabalha." });
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: nod.conversaId, agenteId: nod.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" });
    if (!t) throw new Error("turno");
    return { turnoId: t.id, agenteId: nod.id, conversaId: nod.conversaId };
  });
}

const chamar = (ctx: Awaited<ReturnType<typeof preparar>>, acoes: AcaoLote[]) => escopado((trx) => gerirBots(depsSobreTrx(trx, ESCOPO), { ...ctx, resumo: "Pedido", acoes }));

describeIntegracao("QA-358: gerir_bots repetido no mesmo turno devolve a resposta da primeira", () => {
  it("manual: duplicar repetido 1+1 em série + 3 em paralelo → quantos cards?", async () => {
    const ctx = await preparar("manual", "Vera R430");
    const acoes: AcaoLote[] = [{ tipo: "duplicar", bot: "Vera R430" }];
    const rs = [await chamar(ctx, acoes), await chamar(ctx, acoes), ...(await Promise.all([0, 1, 2].map(() => chamar(ctx, acoes))))];
    const ids = new Set(rs.map((r) => (r.data.ok ? r.data.decisao_id : "erro")));
    expect(ids.size).toBe(1);
    const cards = await escopado((trx) => trx<{ n: number }[]>`select count(*)::int as n from propostas where conversa_id = ${ctx.conversaId} and payload->>'kind' = 'lote_bots' and estado = 'pendente'`);
    expect(cards[0]?.n).toBe(1);
  });

  it("automatico: duplicar e criar_rotina repetidos 1+1 em série + 3 em paralelo → quantas cópias/rotinas?", async () => {
    const ctx = await preparar("automatico", "Lia R430");
    const acoes: AcaoLote[] = [{ tipo: "duplicar", bot: "Lia R430" }, { tipo: "criar_rotina", bot: "Lia R430", cron: "0 9 * * *", fuso_iana: "America/Sao_Paulo", instrucao: "Resumo do dia." }];
    const rs = [await chamar(ctx, acoes), await chamar(ctx, acoes), ...(await Promise.all([0, 1, 2].map(() => chamar(ctx, acoes))))];
    for (const r of rs) expect(r.data).toMatchObject({ ok: true, falhas: [] });
    const copias = await escopado((trx) => trx<{ nome: string }[]>`select nome from agentes where owner_id = ${ESCOPO.pessoaId} and excluido_em is null and nome ilike 'Lia R430%'`);
    const rotinas = await escopado((trx) => trx<{ n: number }[]>`select count(*)::int as n from rotinas r join agentes a on a.id = r.agente_id where a.owner_id = ${ESCOPO.pessoaId} and a.nome = 'Lia R430'`);
    expect(copias.length).toBe(2);
    expect(rotinas[0]?.n).toBe(1);
  });

  it("o mesmo lote em outro turno roda de novo (é outro pedido)", async () => {
    const ctx = await preparar("automatico", "Rui R430");
    const acoes: AcaoLote[] = [{ tipo: "duplicar", bot: "Rui R430" }];
    await chamar(ctx, acoes);
    const outro = await escopado(async (trx) => {
      const t = await depsSobreTrx(trx, ESCOPO).repos.turnos.enfileirar({ executor: "catcher", conversaId: ctx.conversaId, agenteId: ctx.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "de novo", entradaConfianca: "confiavel", modelo: "auto" });
      if (!t) throw new Error("turno");
      return t.id;
    });
    await chamar({ ...ctx, turnoId: outro }, acoes);
    const copias = await escopado((trx) => trx<{ nome: string }[]>`select nome from agentes where owner_id = ${ESCOPO.pessoaId} and excluido_em is null and nome ilike 'Rui R430%'`);
    expect(copias.length).toBe(3);
  });
});
