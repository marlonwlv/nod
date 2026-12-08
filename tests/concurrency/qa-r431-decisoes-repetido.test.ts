import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarAgente } from "../../src/use-cases/criar-agente.ts";
import { decisoesNoChat } from "../../src/use-cases/decisoes-no-chat.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobreTrx, executar } from "../helpers/deps-l6.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

const ESCOPO = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
async function escopado<T>(fn: (trx: Tx) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => { await vincularEscopo(trx, ESCOPO); caixa.valor = await fn(trx); });
  return caixa.valor as T;
}
const conversas: string[] = [];
afterAll(async () => {
  const agentes = await escopado((trx) => trx<{ id: string }[]>`select id from agentes where owner_id = ${ESCOPO.pessoaId}`);
  await limparPessoaE2E(db, dbDono, ESCOPO, { agentes: agentes.map((a) => a.id), conversas });
});

async function preparar(nome: string) {
  return escopado(async (trx) => {
    const d = depsSobreTrx(trx, ESCOPO);
    const { agente, conversa } = (await executar(d, criarAgente, { dono: "pessoa", nome, descricao: "Você ajuda." })).data;
    conversas.push(conversa.id);
    for (let i = 0; i < 3; i++) await d.repos.trilha.registrar({ agenteId: agente.id, ferramenta: "github__create_issue", conectorId: null, kind: "tool_call", motivo: null, regra: "regra:clique", regraVersao: 1, em: Date.parse(`2026-11-13T1${i}:00:00Z`) });
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: conversa.id, agenteId: agente.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "exporte as decisões", entradaConfianca: "confiavel", modelo: "auto" });
    if (!t) throw new Error("turno");
    return { turnoId: t.id, agenteId: agente.id, conversaId: conversa.id };
  });
}
const chamar = (ctx: { turnoId: string; agenteId: string; conversaId: string }, acao: "consultar" | "exportar") =>
  escopado((trx) => executar(depsSobreTrx(trx, ESCOPO), decisoesNoChat, { ...ctx, acao, de: "2026-11-13", ate: "2026-11-13", fuso: "UTC", desfecho: "tudo" }));

describeIntegracao("QA-359: decisoes repetido no mesmo turno devolve o card que já abriu", () => {
  it("exportar 1+1 em série e 3 em paralelo no mesmo turno abre um card só", async () => {
    const ctx = await preparar("Bia R431 exp");
    const r = [await chamar(ctx, "exportar"), await chamar(ctx, "exportar"), ...(await Promise.all([1, 2, 3].map(() => chamar(ctx, "exportar"))))];
    const ids = new Set(r.map((x) => (x.data as { decisao_id?: string }).decisao_id));
    expect(ids.size).toBe(1);
    const pend = await escopado((trx) => depsSobreTrx(trx, ESCOPO).repos.propostas.pendentesDaConversa(ctx.conversaId));
    expect(pend.length).toBe(1);
  });
  it("consultar 1+1 em série e 3 em paralelo no mesmo turno põe um card só", async () => {
    const ctx = await preparar("Bia R431 cons");
    const r = [await chamar(ctx, "consultar"), await chamar(ctx, "consultar"), ...(await Promise.all([1, 2, 3].map(() => chamar(ctx, "consultar"))))];
    expect(r.every((x) => (x.data as { total?: number }).total === 3)).toBe(true);
    const msgs = await escopado((trx) => depsSobreTrx(trx, ESCOPO).repos.mensagens.listarDaConversa(ctx.conversaId));
    const cards = msgs.filter((m) => m.payload?.kind === "decisoes_resumo").length;
    expect(cards).toBe(1);
  });
});
