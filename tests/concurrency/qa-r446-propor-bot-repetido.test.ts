import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Tx } from "../../src/shared/types.ts";
import { proporBot } from "../../src/use-cases/onboarding.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";

/**
 * QA-373 (r446): o mesmo propor_bot repetido no turno da ligação de onboarding (retry depois de timeout, ou chamadas
 * iguais em paralelo). Antes, em série cada repetição recusava a proposta anterior em nome da pessoa e, em paralelo
 * (cada chamada é uma transação), ficavam 3 cards "Novo bot" pendentes em Sua vez. Linhas COMMITADAS de uma pessoa
 * nova, apagadas no afterEach.
 */
// Uma pessoa nova por teste: a ligação viva da anterior (uma por pessoa) não atrapalha a seguinte.
const PESSOA = { tenantId: TENANT_PADRAO, pessoaId: randomUUID() };
const AGORA = Date.parse("2026-12-08T16:30:00Z");
const ARGS = { nome: "Atendente", descricao: "Lê os e-mails de clientes e escreve rascunhos no meu tom." };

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
  for (const t of ["nativas_idempotencia", "decisoes", "propostas", "mensagens", "turnos", "ligacoes", "conversas", "agentes", "preferencias"]) {
    await dbDono`delete from ${dbDono(t)} where tenant_id = ${PESSOA.tenantId} and owner_id = ${pessoaId}`.catch(() => undefined);
  }
});

async function ligacaoDeOnboarding() {
  return escopado(async (trx) => {
    const guia = await agenteComConversa(trx, PESSOA, { nome: "Nod" });
    const { repos } = depsSobre(trx, PESSOA, { agora: () => AGORA });
    const ligacao = await repos.ligacoes.criar({ iniciadaPor: "produto", harness: null, modelo: null, provedorStt: "falso", provedorTts: "falso", voz: "padrao", agenteId: guia.agenteId, conversaId: guia.conversaId });
    const novoTurno = () => repos.turnos.enfileirar({ conversaId: guia.conversaId, agenteId: guia.agenteId, origem: "ligacao", ligacaoId: ligacao!.id, executor: "catcher", prazoEm: AGORA + 60_000, profundidade: 0, entradaTexto: "oi", entradaConfianca: "confiavel", modelo: "m" });
    const turno = await novoTurno();
    const outroTurno = await novoTurno();
    await trx`insert into preferencias (tenant_id, owner_id, onboarding_etapa, onboarding_guia_id) values (${PESSOA.tenantId}, ${PESSOA.pessoaId}, 'configurando', ${guia.agenteId})
              on conflict (tenant_id, owner_id) do update set onboarding_etapa = 'configurando', onboarding_guia_id = ${guia.agenteId}, onboarding_bot_id = null`;
    return { agenteId: guia.agenteId, conversaId: guia.conversaId, turnoId: turno!.id, outroTurnoId: outroTurno!.id };
  });
}

const estado = (conversaId: string) =>
  escopado(async (trx) => {
    const props = await trx<{ estado: string }[]>`select estado from propostas where conversa_id = ${conversaId} and payload->>'kind' = 'bot' order by criado_em`;
    const pelaPessoa = await trx<{ n: number }[]>`select count(*)::int as n from decisoes where conversa_id = ${conversaId} and tipo = 'bot' and decidida_por = ${PESSOA.pessoaId}`;
    const suaVez = (await depsSobre(trx, PESSOA).repos.decisoes.listarSuaVez(AGORA)).filter((d) => d.tipo === "bot" && d.conversaId === conversaId);
    return { propostas: props.map((p) => p.estado), pelaPessoa: pelaPessoa[0]!.n, suaVez: suaVez.length };
  });

describeIntegracao("QA r446: propor_bot repetido no mesmo turno (conexões reais)", () => {
  it("3 chamadas iguais em série: uma proposta, nenhuma recusa em nome da pessoa", async () => {
    const fx = await ligacaoDeOnboarding();
    const input = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), ...ARGS };
    const rs = [];
    for (let i = 0; i < 3; i++) rs.push(await escopado((trx) => proporBot(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, input)));
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(await estado(fx.conversaId)).toEqual({ propostas: ["pendente"], pelaPessoa: 0, suaVez: 1 });
  });

  it("3 chamadas iguais em paralelo: um card só em Sua vez", async () => {
    const fx = await ligacaoDeOnboarding();
    const input = { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), ...ARGS };
    const rs = await Promise.all([1, 2, 3].map(() => escopado((trx) => proporBot(depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, input))));
    for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
    expect(await estado(fx.conversaId)).toEqual({ propostas: ["pendente"], pelaPessoa: 0, suaVez: 1 });
  });

  it("outro nome no mesmo turno, ou o mesmo pedido em outro turno, ainda trocam o card", async () => {
    const fx = await ligacaoDeOnboarding();
    const deps = (trx: Tx) => depsSobre(trx, PESSOA, { agora: () => AGORA }).deps;
    await escopado((trx) => proporBot(deps(trx), { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), ...ARGS }));
    await escopado((trx) => proporBot(deps(trx), { ...contexto(fx.agenteId, fx.conversaId, fx.turnoId), ...ARGS, nome: "Recepção" }));
    await escopado((trx) => proporBot(deps(trx), { ...contexto(fx.agenteId, fx.conversaId, fx.outroTurnoId), ...ARGS, nome: "Recepção" }));
    const e = await estado(fx.conversaId);
    expect(e.propostas).toEqual(["recusada", "recusada", "pendente"]);
    expect(e.suaVez).toBe(1);
  });
});
