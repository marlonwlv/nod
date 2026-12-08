import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { pedirAprovacaoFase1 } from "../../src/use-cases/pedir-aprovacao.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa, autoriaPessoa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { planoDeTeste } from "../helpers/l5.ts";

/**
 * QA-376 (r449): o mesmo pedir_aprovacao repetido no turno (retry depois de timeout, ou chamadas iguais em paralelo).
 * No automático, cada chamada abria outra decisão fechada por regra e devolvia outro lote para executar: o e-mail saía
 * uma vez por chamada, com uma fala "Fiz sem perguntar" cada. No manual em paralelo, cada chamada abria outro card (o
 * dedupe do QA-144 só valia em série). Linhas COMMITADAS de uma pessoa nova, em conexões separadas.
 */
const PESSOA = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const AGORA = Date.parse("2026-12-08T17:30:00Z");
const ITEM = { texto: "e-mail para a Ana com o relatório", destino: { conector: "email", ferramenta: "enviar", argumentos: { para: "ana@exemplo.com" } } };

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
  for (const t of ["nativas_idempotencia", "trilha_decisoes", "itens_aprovacao", "decisoes", "concessoes", "mensagens", "turnos", "conectores", "conversas", "agentes"]) {
    await dbDono`delete from ${dbDono(t)} where tenant_id = ${PESSOA.tenantId} and owner_id = ${pessoaId}`.catch(() => undefined);
  }
});

async function conversa(modo: "automatico" | "manual") {
  return escopado(async (trx) => {
    const a = await agenteComConversa(trx, PESSOA, { nome: "Vera", modo });
    const { repos } = depsSobre(trx, PESSOA, { agora: () => AGORA });
    const email = await repos.conectores.criar({ nome: "Email", slug: "email", transporte: "stdio", comando: "node", declaracao: "nao-toca" });
    await repos.conectores.registrarSonda(email!.id, { ok: true, catalogo: [{ nome: "enviar", descricao: "envia", schema: { type: "object" }, readOnlyHint: false }], agora: AGORA });
    await repos.conectores.habilitar(email!.id, true);
    const consentimento = await repos.mensagens.criar({ conversaId: a.conversaId, autoria: autoriaPessoa(PESSOA.pessoaId), kind: "consentimento", texto: "ok", confianca: "confiavel" });
    await repos.concessoes.conceder({ agenteId: a.agenteId, conectorId: email!.id, capacidade: "enviar", mensagemId: consentimento!.id });
    const novoTurno = () => repos.turnos.enfileirar({ conversaId: a.conversaId, agenteId: a.agenteId, origem: "conversa", executor: "catcher", prazoEm: AGORA + 60_000, profundidade: 0, entradaTexto: "manda o relatório para a Ana", entradaConfianca: "confiavel", modelo: "m" });
    const turno = await novoTurno();
    const outro = await novoTurno();
    return { agenteId: a.agenteId, conversaId: a.conversaId, turnoId: turno!.id, outroTurnoId: outro!.id, conectorId: email!.id };
  });
}

const chamar = (fx: { agenteId: string; conversaId: string; conectorId: string }, turnoId: string, item = ITEM) =>
  escopado((trx) => pedirAprovacaoFase1(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, { ...contexto(fx.agenteId, fx.conversaId, turnoId), plano: planoDeTeste({ turnoId, agenteId: fx.agenteId, conversaId: fx.conversaId, tenantId: PESSOA.tenantId, catalogo: { ferramentas: [{ nome: "email__enviar", nomeMcp: "mcp__nod__email__enviar", origem: "conector", conectorId: fx.conectorId, readOnlyHint: false, tocaDadoPessoal: false, schema: { type: "object" } }], servidores: [{ conectorId: fx.conectorId, nome: "email", trust: "untrusted", transporte: "stdio" }] } }), resumo: "enviar o relatório", itens: [item] }));

const decisoes = (turnoId: string) =>
  escopado(async (trx) => (await trx<{ n: number }[]>`select count(*)::int as n from decisoes where turno_id = ${turnoId} and tipo = 'aprovacao'`)[0]!.n);

describeIntegracao("QA r449: pedir_aprovacao repetido no mesmo turno (conexões reais)", () => {
  it("automático, 3 chamadas iguais em série: um lote para executar; as repetições devolvem o desfecho, sem outra decisão", async () => {
    const fx = await conversa("automatico");
    const rs = [];
    for (let i = 0; i < 3; i++) rs.push(await chamar(fx, fx.turnoId));
    expect(rs.filter((r) => "lote" in r)).toHaveLength(1);
    for (const r of rs.slice(1)) expect(r).toMatchObject({ saida: { data: { estado: "decidida", itens: [{ idx: 0 }] } } });
    expect(await decisoes(fx.turnoId)).toBe(1);
  });

  it("automático, 3 chamadas iguais em paralelo: um lote só", async () => {
    const fx = await conversa("automatico");
    const rs = await Promise.all([1, 2, 3].map(() => chamar(fx, fx.turnoId)));
    expect(rs.filter((r) => "lote" in r)).toHaveLength(1);
    expect(await decisoes(fx.turnoId)).toBe(1);
  });

  it("manual, 3 chamadas iguais em paralelo: um card só", async () => {
    const fx = await conversa("manual");
    const rs = await Promise.all([1, 2, 3].map(() => chamar(fx, fx.turnoId)));
    const ids = rs.map((r) => ("saida" in r && r.saida.data.estado === "pendente" ? r.saida.data.decisao_id : null));
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).not.toBeNull();
    expect(await decisoes(fx.turnoId)).toBe(1);
  });

  it("automático: outro lote no mesmo turno, ou o mesmo lote em outro turno, ainda executam", async () => {
    const fx = await conversa("automatico");
    expect("lote" in (await chamar(fx, fx.turnoId))).toBe(true);
    expect("lote" in (await chamar(fx, fx.turnoId, { ...ITEM, texto: "e-mail para o Bruno", destino: { ...ITEM.destino, argumentos: { para: "bruno@exemplo.com" } } }))).toBe(true);
    expect("lote" in (await chamar(fx, fx.outroTurnoId))).toBe(true);
  });
});
