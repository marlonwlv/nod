import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { criarAgente } from "../../src/use-cases/criar-agente.ts";
import { criarBots } from "../../src/use-cases/criar-bots.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobreTrx, executar } from "../helpers/deps-l6.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA-356 (r428): a mesma chamada de criar_bots repetida NO MESMO TURNO (o modelo chama de novo depois de um timeout ou
 * manda duas chamadas iguais em paralelo) recusava com "já existe um bot chamado X; escolha outro nome" — e a instrução
 * manda corrigir e chamar de novo, o que leva o modelo a criar um "X 2" que a pessoa não pediu. A repetição do mesmo
 * turno devolve os bots que ele já criou (ok, sem criar de novo); outro turno com o mesmo nome segue recusando.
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

afterAll(async () => {
  const agentes = await escopado((trx) => trx<{ id: string }[]>`select id from agentes where owner_id = ${ESCOPO.pessoaId}`);
  await limparPessoaE2E(db, dbDono, ESCOPO, { agentes: agentes.map((a) => a.id), conversas: [] });
});

async function turnoNovo(nome: string) {
  return escopado(async (trx) => {
    const d = depsSobreTrx(trx, ESCOPO);
    const { agente, conversa } = (await executar(d, criarAgente, { dono: "pessoa", nome, descricao: "Você orquestra." })).data;
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: conversa.id, agenteId: agente.id, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "crie o fiscal e o financeiro", entradaConfianca: "confiavel", modelo: "auto" });
    if (!t) throw new Error("turno");
    return { turnoId: t.id, agenteId: agente.id, conversaId: conversa.id };
  });
}

const PEDIDO = [
  { nome: "Fiscal R428", descricao: "Você cuida das notas." },
  { nome: "Financeiro R428", descricao: "Você cuida do caixa." },
];

async function contar(): Promise<Record<string, number>> {
  const linhas = await escopado((trx) => trx<{ nome: string; total: number }[]>`select nome, count(*)::int as total from agentes where owner_id = ${ESCOPO.pessoaId} and excluido_em is null and nome ilike '%R428%' group by nome`);
  return Object.fromEntries(linhas.map((l) => [l.nome, l.total]));
}

describeIntegracao("QA-356: criar_bots repetido no mesmo turno devolve o que já criou", () => {
  it("de novo em sequência e 3× em paralelo no mesmo turno: ok com os mesmos bots, um de cada", async () => {
    const ctx = await turnoNovo("Nina R428");
    const primeiro = await escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots: PEDIDO }));
    expect(primeiro.data.ok).toBe(true);
    const ids = primeiro.data.ok ? primeiro.data.criados.map((c) => c.bot_id).sort() : [];

    const repetidos = [
      await escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots: PEDIDO })),
      ...(await Promise.all([0, 1, 2].map(() => escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots: PEDIDO }))))),
    ];
    for (const r of repetidos) {
      expect(r.data).toMatchObject({ ok: true });
      if (r.data.ok) expect(r.data.criados.map((c) => c.bot_id).sort()).toEqual(ids);
    }
    expect(await contar()).toMatchObject({ "Fiscal R428": 1, "Financeiro R428": 1 });
  });

  it("primeira vez em paralelo no mesmo turno: um de cada, todas ok", async () => {
    const ctx = await turnoNovo("Bia R428");
    const bots = [{ nome: "Copy R428", descricao: "Você escreve." }];
    const rs = await Promise.all([0, 1, 2, 3].map(() => escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots }))));
    for (const r of rs) expect(r.data).toMatchObject({ ok: true });
    expect((await contar())["Copy R428"]).toBe(1);
  });

  it("outro turno com o mesmo nome segue recusando (não é repetição)", async () => {
    const ctx = await turnoNovo("Lia R428");
    const r = await escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots: [PEDIDO[0]!] }));
    expect(r.data).toMatchObject({ ok: false, erro: "entrada_invalida" });
  });

  it("repetição com um bot a mais no mesmo turno: devolve o já criado e cria só o novo", async () => {
    const ctx = await turnoNovo("Rui R428");
    const a = { nome: "Jurídico R428", descricao: "Você revisa contratos." };
    const b = { nome: "RH R428", descricao: "Você cuida das pessoas." };
    const r1 = await escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots: [a] }));
    const r2 = await escopado((trx) => criarBots(depsSobreTrx(trx, ESCOPO), { ...ctx, bots: [a, b] }));
    expect(r1.data.ok && r2.data.ok).toBe(true);
    if (r1.data.ok && r2.data.ok) expect(r2.data.criados.map((c) => c.bot_id)).toContain(r1.data.criados[0]!.bot_id);
    const n = await contar();
    expect([n["Jurídico R428"], n["RH R428"]]).toEqual([1, 1]);
  });
});
