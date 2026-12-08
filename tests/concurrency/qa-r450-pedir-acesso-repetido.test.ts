import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { pedirAcesso } from "../../src/use-cases/pedir-acesso.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { planoDeTeste } from "../helpers/l5.ts";

/**
 * QA-378 (r450): o mesmo pedir_acesso repetido no turno (retry depois de timeout, ou chamadas iguais em paralelo).
 * O dedupe de 2026-09-21 (pedidoRepetido) só lê os pendentes já commitados: em paralelo cada chamada abre outro card;
 * no automático a 1ª já sai concedida (decisão fechada), então a repetição não acha pendente e abre/concede de novo.
 * Linhas COMMITADAS de uma pessoa nova, em conexões separadas.
 */
const PESSOA = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const AGORA = Date.parse("2026-12-08T17:45:00Z");
const ARGS = { conector: "clickup", capacidades: ["CLICKUP_GET_TASKS"], nivel: "leitura" as const, nao_pedido: [] as string[] };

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
  const pessoaId = PESSOA.pessoaId;
  PESSOA.pessoaId = randomUUID();
  for (const t of ["nativas_idempotencia", "trilha_decisoes", "decisoes", "concessoes", "propostas", "mensagens", "turnos", "conectores", "conversas", "agentes"]) {
    await dbDono`delete from ${dbDono(t)} where tenant_id = ${PESSOA.tenantId} and owner_id = ${pessoaId}`.catch(() => undefined);
  }
});

async function conversa(modo: "automatico" | "manual") {
  return escopado(async (trx) => {
    const a = await agenteComConversa(trx, PESSOA, { nome: "Vera", modo });
    const { repos } = depsSobre(trx, PESSOA, { agora: () => AGORA });
    const c = await repos.conectores.criar({ nome: "ClickUp", slug: "clickup", transporte: "http", url: "https://example.com/mcp", declaracao: "nao-toca" });
    await repos.conectores.registrarSonda(c!.id, { ok: true, catalogo: [{ nome: "CLICKUP_GET_TASKS", descricao: "lê", schema: { type: "object" }, readOnlyHint: true }], agora: AGORA });
    await repos.conectores.habilitar(c!.id, true);
    const novoTurno = () => repos.turnos.enfileirar({ conversaId: a.conversaId, agenteId: a.agenteId, origem: "conversa", executor: "catcher", prazoEm: AGORA + 60_000, profundidade: 0, entradaTexto: "vê minhas tarefas do clickup", entradaConfianca: "confiavel", modelo: "m" });
    const turno = await novoTurno();
    const outro = await novoTurno();
    return { agenteId: a.agenteId, conversaId: a.conversaId, turnoId: turno!.id, outroTurnoId: outro!.id };
  });
}

const chamar = (fx: { agenteId: string; conversaId: string }, turnoId: string, args = ARGS) =>
  escopado((trx) =>
    pedirAcesso(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, {
      ...contexto(fx.agenteId, fx.conversaId, turnoId),
      plano: planoDeTeste({ turnoId, agenteId: fx.agenteId, conversaId: fx.conversaId, tenantId: PESSOA.tenantId }),
      ...args,
    }),
  );

const estado = (conversaId: string) =>
  escopado(async (trx) => {
    const props = await trx<{ n: number }[]>`select count(*)::int as n from propostas where conversa_id = ${conversaId} and payload->>'kind' = 'acesso'`;
    const pend = await trx<{ n: number }[]>`select count(*)::int as n from decisoes d join propostas p on p.id = d.id where p.conversa_id = ${conversaId} and d.estado in ('pendente','reaberta')`;
    const msgs = await trx<{ kind: string; n: number }[]>`select coalesce(payload->>'kind', kind::text) as kind, count(*)::int as n from mensagens where conversa_id = ${conversaId} group by 1 order by 1`;
    const turnos = await trx<{ n: number }[]>`select count(*)::int as n from turnos where conversa_id = ${conversaId}`;
    const trilha = await trx<{ n: number }[]>`select count(*)::int as n from decisoes d join propostas p on p.id = d.id where p.conversa_id = ${conversaId} and d.estado not in ('pendente','reaberta')`;
    return { turnos: turnos[0]!.n, fechadas: trilha[0]!.n, propostas: props[0]!.n, pendentes: pend[0]!.n, mensagens: Object.fromEntries(msgs.map((m) => [m.kind, m.n])) };
  });

describeIntegracao("QA r450: pedir_acesso repetido no mesmo turno (conexões reais)", () => {
  it("manual, 3 em paralelo: um card", async () => {
    const fx = await conversa("manual");
    const rs = await Promise.all([1, 2, 3].map(() => chamar(fx, fx.turnoId)));
    const e = await estado(fx.conversaId);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(e.pendentes).toBe(1);
  });

  it("automático, 3 em série: concede uma vez e devolve o mesmo resultado", async () => {
    const fx = await conversa("automatico");
    const rs = [];
    for (let i = 0; i < 3; i++) rs.push(await chamar(fx, fx.turnoId));
    const e = await estado(fx.conversaId);
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(e.propostas).toBe(1);
  });

  it("automático, 3 em paralelo: concede uma vez", async () => {
    const fx = await conversa("automatico");
    const rs = await Promise.allSettled([1, 2, 3].map(() => chamar(fx, fx.turnoId)));
    const e = await estado(fx.conversaId);
    for (const r of rs) expect(r.status).toBe("fulfilled");
    expect(e.propostas).toBe(1);
  });

  it("outro nível no mesmo turno, ou o mesmo pedido em outro turno, ainda viram pedido novo", async () => {
    const fx = await conversa("manual");
    await chamar(fx, fx.turnoId);
    await chamar(fx, fx.outroTurnoId);
    expect((await estado(fx.conversaId)).propostas).toBe(2);
  });

  it("manual: card recusado no meio do turno ainda deixa pedir de novo", async () => {
    const fx = await conversa("manual");
    const primeiro = await chamar(fx, fx.turnoId);
    await escopado((trx) => depsSobre(trx, PESSOA).repos.propostas.decidir((primeiro.data as { proposta_id: string }).proposta_id, "recusada"));
    const depois = await chamar(fx, fx.turnoId);
    expect((depois.data as { proposta_id: string }).proposta_id).not.toBe((primeiro.data as { proposta_id: string }).proposta_id);
  });
});
