import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarRotinaPelaPessoa } from "../../src/use-cases/criar-rotina.ts";
import { atualizarRotinaPeloAgente } from "../../src/use-cases/rotinas-do-agente.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre, rotinaValida } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { planoDeTeste } from "../helpers/l5.ts";

/**
 * QA-367 (r439): a mesma atualizar_rotina repetida em paralelo no mesmo turno, no automático, com conexões de verdade
 * (no Postgres real cada chamada é uma transação). Antes, cada uma aplicava e deixava uma linha "Rotina atualizada" no
 * chat. Linhas COMMITADAS de uma pessoa nova, apagadas no afterEach.
 */
const PESSOA = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const AGORA = Date.parse("2026-09-16T12:00:00-03:00");
const agentes: string[] = [];

async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, PESSOA);
    await trx`set local lock_timeout = '10s'`;
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}

afterEach(async () => {
  await dbDono`delete from rotinas where agente_id in ${dbDono(agentes)}`.catch(() => undefined);
  await dbDono`delete from agentes where id in ${dbDono(agentes)}`.catch(() => undefined);
  agentes.length = 0;
});

describeIntegracao("QA r439: atualizar_rotina repetida em paralelo (conexões reais)", () => {
  it("automático: 3 chamadas iguais no mesmo turno aplicam uma vez e devolvem a mesma resposta", async () => {
    const fx = await escopado(async (trx) => {
      const { agenteId, conversaId, repos } = await agenteComConversa(trx, PESSOA, { nome: "Vera", modo: "automatico" });
      agentes.push(agenteId);
      const { deps } = depsSobre(trx, PESSOA, { agora: () => AGORA });
      const a = rotinaValida();
      const { data } = await criarRotinaPelaPessoa(deps, { agenteId, cron: a.cron, fusoIana: a.fuso_iana, instrucao: a.instrucao, fonte: a.fonte, entregavel: a.entregavel, limitesAprovacao: a.limites_aprovacao, politicaSemDado: a.politica_sem_dado });
      const turno = await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: AGORA + 1, profundidade: 0, entradaTexto: "mude para as 9h", entradaConfianca: "confiavel", modelo: "m" });
      if (!turno) throw new Error("turno");
      const antes = (await repos.mensagens.listarDaConversa(conversaId)).length;
      return { agenteId, conversaId, turnoId: turno.id, rotinaId: data.rotina.id, antes };
    });
    const plano = planoDeTeste({ tenantId: TENANT_PADRAO, turnoId: fx.turnoId, agenteId: fx.agenteId, conversaId: fx.conversaId, modoTurno: "conversa", confiancaEntrada: "confiavel" });
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), plano, rotina_id: fx.rotinaId, cron: "0 9 * * 1-5" };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => atualizarRotinaPeloAgente(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const novas = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.mensagens.listarDaConversa(fx.conversaId)).slice(fx.antes));
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(rs[0]!.data).toMatchObject({ aplicada: true });
    expect(novas.filter((m) => m.kind === "sistema")).toHaveLength(1);
  });
});

describeIntegracao("QA r439: atualizar_rotina repetida em paralelo no supervisionado (conexões reais)", () => {
  it("manual: 3 chamadas iguais no mesmo turno abrem um card só", async () => {
    const fx = await escopado(async (trx) => {
      const { agenteId, conversaId, repos } = await agenteComConversa(trx, PESSOA, { nome: "Vera" });
      agentes.push(agenteId);
      const { deps } = depsSobre(trx, PESSOA, { agora: () => AGORA });
      const a = rotinaValida();
      const { data } = await criarRotinaPelaPessoa(deps, { agenteId, cron: a.cron, fusoIana: a.fuso_iana, instrucao: a.instrucao, fonte: a.fonte, entregavel: a.entregavel, limitesAprovacao: a.limites_aprovacao, politicaSemDado: a.politica_sem_dado });
      const turno = await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: AGORA + 1, profundidade: 0, entradaTexto: "mude para as 9h", entradaConfianca: "confiavel", modelo: "m" });
      if (!turno) throw new Error("turno");
      return { agenteId, conversaId, turnoId: turno.id, rotinaId: data.rotina.id };
    });
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), rotina_id: fx.rotinaId, cron: "0 9 * * 1-5" };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => atualizarRotinaPeloAgente(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const pend = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.decisoes.pendentesDaConversa(fx.conversaId)).filter((d) => d.tipo === "rotina_atualizacao"));
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(pend).toHaveLength(1);
  });
});
