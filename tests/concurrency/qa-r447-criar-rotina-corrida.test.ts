import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarRotina, criarRotinaPelaPessoa } from "../../src/use-cases/criar-rotina.ts";
import { excluirRotinaPeloAgente, executarRotinaPeloAgente } from "../../src/use-cases/rotinas-do-agente.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre, rotinaValida } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { planoDeTeste } from "../helpers/l5.ts";

/**
 * QA r447: a mesma criar_rotina repetida em PARALELO no mesmo turno (retry após timeout, chamadas iguais), com conexões
 * de verdade. A proteção do r113 (devolve o card aberto / a rotina ativa igual) é ler-e-depois-gravar: em série funciona,
 * mas transações simultâneas não veem as linhas umas das outras. Linhas COMMITADAS de uma pessoa nova, apagadas no afterEach.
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

async function preparar(modo?: "automatico") {
  return escopado(async (trx) => {
    const { agenteId, conversaId, repos } = await agenteComConversa(trx, PESSOA, modo ? { nome: "Vera", modo } : { nome: "Vera" });
    agentes.push(agenteId);
    const turno = await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: AGORA + 1, profundidade: 0, entradaTexto: "todo dia útil às 8h me manda o resumo", entradaConfianca: "confiavel", modelo: "m" });
    if (!turno) throw new Error("turno");
    const antes = (await repos.mensagens.listarDaConversa(conversaId)).length;
    return { agenteId, conversaId, turnoId: turno.id, antes };
  });
}

describeIntegracao("QA r447: criar_rotina repetida em paralelo (conexões reais)", () => {
  it("automático: 3 chamadas iguais no mesmo turno criam UMA rotina ativa", async () => {
    const fx = await preparar("automatico");
    const plano = planoDeTeste({ tenantId: TENANT_PADRAO, turnoId: fx.turnoId, agenteId: fx.agenteId, conversaId: fx.conversaId, modoTurno: "conversa", confiancaEntrada: "confiavel" });
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), plano, ...rotinaValida() };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => criarRotina(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const { ativas } = await escopado(async (trx) => {
      const r = depsSobre(trx, PESSOA).repos;
      return { ativas: (await r.rotinas.listarDoAgente(fx.agenteId)).filter((x) => x.estado === "ativa") };
    });
    expect(ativas).toHaveLength(1);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
  });

  it("supervisionado: 3 chamadas iguais no mesmo turno abrem UM card", async () => {
    const fx = await preparar();
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), ...rotinaValida() };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => criarRotina(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const pend = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.decisoes.pendentesDaConversa(fx.conversaId)).filter((d) => d.tipo === "rotina"));
    expect(pend).toHaveLength(1);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
  });
});


async function comRotina(modo?: "automatico") {
  const fx = await preparar(modo);
  const rotinaId = await escopado(async (trx) => {
    const { deps } = depsSobre(trx, PESSOA, { agora: () => AGORA });
    const a = rotinaValida();
    const { data } = await criarRotinaPelaPessoa(deps, { agenteId: fx.agenteId, cron: a.cron, fusoIana: a.fuso_iana, instrucao: a.instrucao, fonte: a.fonte, entregavel: a.entregavel, limitesAprovacao: a.limites_aprovacao, politicaSemDado: a.politica_sem_dado });
    return data.rotina.id;
  });
  return { ...fx, rotinaId };
}

describeIntegracao("QA r447: executar/excluir rotina repetidos em paralelo (conexões reais)", () => {
  it("executar_rotina: 3 chamadas iguais no mesmo turno abrem UM card Rodar agora", async () => {
    const fx = await comRotina();
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), rotina_id: fx.rotinaId };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => executarRotinaPeloAgente(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const pend = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.decisoes.pendentesDaConversa(fx.conversaId)));
    expect(pend).toHaveLength(1);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
  });

  it("excluir_rotina manual: 3 chamadas iguais no mesmo turno abrem UM card", async () => {
    const fx = await comRotina();
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), rotina_id: fx.rotinaId };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => excluirRotinaPeloAgente(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const pend = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.decisoes.pendentesDaConversa(fx.conversaId)));
    expect(pend).toHaveLength(1);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
  });

  it("excluir_rotina automático: 3 chamadas iguais (série) respondem igual e deixam uma linha no chat", async () => {
    const fx = await comRotina("automatico");
    const plano = planoDeTeste({ tenantId: TENANT_PADRAO, turnoId: fx.turnoId, agenteId: fx.agenteId, conversaId: fx.conversaId, modoTurno: "conversa", confiancaEntrada: "confiavel" });
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), plano, rotina_id: fx.rotinaId };
    const rs = [];
    for (let i = 0; i < 3; i++) rs.push(await escopado((trx) => excluirRotinaPeloAgente(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx)));
    const novas = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.mensagens.listarDaConversa(fx.conversaId)).slice(fx.antes));
    expect(novas.filter((m) => m.kind === "sistema" && m.texto.startsWith("Rotina excluída"))).toHaveLength(1);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
  });

  it("excluir_rotina automático: 3 chamadas iguais em paralelo respondem igual e deixam uma linha \"Rotina excluída\"", async () => {
    const fx = await comRotina("automatico");
    const plano = planoDeTeste({ tenantId: TENANT_PADRAO, turnoId: fx.turnoId, agenteId: fx.agenteId, conversaId: fx.conversaId, modoTurno: "conversa", confiancaEntrada: "confiavel" });
    const ctx = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), plano, rotina_id: fx.rotinaId };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => excluirRotinaPeloAgente(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, ctx))));
    const novas = await escopado(async (trx) => (await depsSobre(trx, PESSOA).repos.mensagens.listarDaConversa(fx.conversaId)).slice(fx.antes));
    expect(novas.filter((m) => m.kind === "sistema" && m.texto.startsWith("Rotina excluída"))).toHaveLength(1);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
  });
});
