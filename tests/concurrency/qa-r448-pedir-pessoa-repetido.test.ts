import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { pedirAPessoa } from "../../src/use-cases/pedir-a-pessoa.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * QA-375 (r448): o mesmo pedir_a_pessoa repetido no turno (retry depois de timeout, ou chamadas iguais em paralelo).
 * Antes, cada chamada criava outra decisão e outro balão de pergunta: a conversa mostrava a mesma pergunta N vezes,
 * Sua vez ganhava N cards e, respondida uma, as outras ficavam pendentes até vencer em 24 h. Linhas COMMITADAS de uma
 * pessoa nova, apagadas no afterEach.
 */
const PESSOA = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const AGORA = Date.parse("2026-12-08T17:00:00Z");
const ARGS = { tipo: "pergunta" as const, texto: "Mando o relatório para o time todo ou só para a diretoria?", opcoes: ["Time todo", "Só diretoria"] };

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
  for (const t of ["nativas_idempotencia", "decisoes", "mensagens", "turnos", "conversas", "agentes"]) {
    await dbDono`delete from ${dbDono(t)} where tenant_id = ${PESSOA.tenantId} and owner_id = ${pessoaId}`.catch(() => undefined);
  }
});

async function conversa() {
  return escopado(async (trx) => {
    const a = await agenteComConversa(trx, PESSOA, { nome: "Vera" });
    const { repos } = depsSobre(trx, PESSOA, { agora: () => AGORA });
    const novoTurno = () => repos.turnos.enfileirar({ conversaId: a.conversaId, agenteId: a.agenteId, origem: "mensagem", executor: "catcher", prazoEm: AGORA + 60_000, profundidade: 0, entradaTexto: "manda o relatório", entradaConfianca: "confiavel", modelo: "m" });
    const turno = await novoTurno();
    const outro = await novoTurno();
    return { agenteId: a.agenteId, conversaId: a.conversaId, turnoId: turno!.id, outroTurnoId: outro!.id };
  });
}

const estado = (conversaId: string) =>
  escopado(async (trx) => {
    const dec = await trx<{ n: number }[]>`select count(*)::int as n from decisoes where conversa_id = ${conversaId} and tipo = 'pergunta' and estado = 'pendente'`;
    const msgs = await trx<{ n: number }[]>`select count(*)::int as n from mensagens where conversa_id = ${conversaId} and payload->>'kind' = 'pedido_a_pessoa'`;
    const suaVez = (await depsSobre(trx, PESSOA).repos.decisoes.listarSuaVez(AGORA)).filter((d) => d.conversaId === conversaId);
    return { pendentes: dec[0]!.n, baloes: msgs[0]!.n, suaVez: suaVez.length };
  });

const chamar = (fx: { agenteId: string; conversaId: string }, turnoId: string, args: typeof ARGS) =>
  escopado((trx) => pedirAPessoa(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, { ...contexto(fx.agenteId, fx.conversaId, turnoId), ...args }));

describeIntegracao("QA r448: pedir_a_pessoa repetido no mesmo turno (conexões reais)", () => {
  it("3 chamadas iguais em série: uma pergunta, um balão, um card", async () => {
    const fx = await conversa();
    const rs = [];
    for (let i = 0; i < 3; i++) rs.push(await chamar(fx, fx.turnoId, ARGS));
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(await estado(fx.conversaId)).toEqual({ pendentes: 1, baloes: 1, suaVez: 1 });
  });

  it("3 chamadas iguais em paralelo: uma pergunta, um balão, um card", async () => {
    const fx = await conversa();
    const rs = await Promise.all([1, 2, 3].map(() => chamar(fx, fx.turnoId, ARGS)));
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(await estado(fx.conversaId)).toEqual({ pendentes: 1, baloes: 1, suaVez: 1 });
  });

  it("outra pergunta no mesmo turno, ou a mesma em outro turno, ainda viram pergunta nova", async () => {
    const fx = await conversa();
    await chamar(fx, fx.turnoId, ARGS);
    await chamar(fx, fx.turnoId, { ...ARGS, texto: "E envio hoje ou amanhã?" });
    await chamar(fx, fx.outroTurnoId, ARGS);
    expect(await estado(fx.conversaId)).toEqual({ pendentes: 3, baloes: 3, suaVez: 3 });
  });
});
