import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarAgente } from "../../src/use-cases/criar-agente.ts";
import { iniciarTarefa, TAREFAS_POR_LIGACAO } from "../../src/use-cases/ferramentas-ligacao.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobreTrx, executar } from "../helpers/deps-l6.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA-357 (r429): `iniciar_tarefa` conta as tarefas da ligação e depois enfileira, sem trava. Chamadas paralelas no mesmo
 * turno de voz (o modelo manda várias de uma vez) furavam o teto de 3 por ligação; a mesma chamada repetida (timeout, ou
 * duas iguais em paralelo) abria duas tarefas iguais e duas linhas "Pedido na ligação".
 */
const ESCOPO = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };

async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, ESCOPO);
    caixa.valor = await fn(trx);
  });
  return caixa.valor as T;
}

const agentes: string[] = [];
afterAll(async () => {
  await limparPessoaE2E(db, dbDono, ESCOPO, { agentes, conversas: [] });
});

async function turnoDeLigacao(nome: string) {
  return escopado(async (trx) => {
    const d = depsSobreTrx(trx, ESCOPO);
    const { agente, conversa } = (await executar(d, criarAgente, { dono: "pessoa", nome, descricao: "Você atende." })).data;
    agentes.push(agente.id);
    const viva = await d.repos.ligacoes.viva();
    if (viva) await d.repos.ligacoes.encerrar(viva.id, { motivo: "pessoa_desligou", agora: Date.now() });
    const ligacao = await d.repos.ligacoes.criar({ agenteId: agente.id, conversaId: conversa.id, iniciadaPor: "pessoa", harness: null, modelo: null, provedorStt: "x", provedorTts: "x", voz: "x" });
    if (!ligacao) throw new Error("ligacao");
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: conversa.id, agenteId: agente.id, origem: "ligacao", ligacaoId: ligacao.id, prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "revisa os PRs", entradaConfianca: "confiavel", modelo: "auto" });
    if (!t) throw new Error("turno");
    return { turnoId: t.id, conversaId: conversa.id, ligacaoId: ligacao.id };
  });
}

async function contar(ligacaoId: string, conversaId: string) {
  return escopado(async (trx) => {
    const [t] = await trx<{ n: number }[]>`select count(*)::int as n from turnos where ligacao_id = ${ligacaoId} and origem <> 'ligacao'`;
    const [m] = await trx<{ n: number }[]>`select count(*)::int as n from mensagens where conversa_id = ${conversaId} and texto like 'Pedido na ligação:%'`;
    return { tarefas: t!.n, linhas: m!.n };
  });
}

const chamar = (ctx: { turnoId: string }, pedido: string) => escopado((trx) => iniciarTarefa(depsSobreTrx(trx, ESCOPO), { ...ctx, pedido } as never));

describeIntegracao("QA-357: iniciar_tarefa em paralelo respeita o teto e não duplica", () => {
  it("6 pedidos diferentes em paralelo na mesma ligação: no máximo 3 tarefas", async () => {
    const ctx = await turnoDeLigacao("Voz A R429");
    const rs = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => chamar(ctx, `revisar o PR ${i}`)));
    const ok = rs.filter((r) => r.data.ok).length;
    const n = await contar(ctx.ligacaoId, ctx.conversaId);
    expect({ ok, ...n }).toEqual({ ok: TAREFAS_POR_LIGACAO, tarefas: TAREFAS_POR_LIGACAO, linhas: TAREFAS_POR_LIGACAO });
  });

  it("o mesmo pedido repetido (em série e em paralelo) no mesmo turno vira uma tarefa só", async () => {
    const ctx = await turnoDeLigacao("Voz B R429");
    const primeiro = await chamar(ctx, "revisar o PR 42");
    const repetidos = [await chamar(ctx, "revisar o PR 42"), ...(await Promise.all([0, 1].map(() => chamar(ctx, " revisar o PR 42 "))))];
    expect(primeiro.data.ok).toBe(true);
    const id = primeiro.data.ok ? primeiro.data.tarefa_id : "";
    for (const r of repetidos) expect(r.data).toMatchObject({ ok: true, tarefa_id: id });
    expect(await contar(ctx.ligacaoId, ctx.conversaId)).toEqual({ tarefas: 1, linhas: 1 });
  });
});
