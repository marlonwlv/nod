import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { LeituraPrVigiado } from "../../src/domain/pr-vigiado.ts";
import type { Tx } from "../../src/shared/types.ts";
import { assentarTurno } from "../../src/use-cases/assentar-turno.ts";
import { processarPrsVigiados, vigiarPr } from "../../src/use-cases/prs-vigiados.ts";
import { criarTrabalho, pararTrabalho } from "../../src/use-cases/trabalhos.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { db } from "../helpers/db.ts";
import { dbDono } from "../helpers/db-dono.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { pessoaDeTeste } from "../helpers/pessoa-de-teste.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * XUM-45, revisão do PR #505: o Parar da task × o laço dos PRs vigiados, em transações reais. O laço trava a vigia, cria a
 * volta e só então trava o trabalho (vigia → turnos → trabalho). O Parar que listava os turnos abertos antes de encerrar a
 * vigia não via a volta ainda sem commit: ela ficava pendente na task parada e rodava depois do Parar. Agora o Parar
 * encerra a vigia primeiro (a mesma ordem do laço): espera o laço, vê a volta e a interrompe. Linhas commitam; pessoa
 * própria deste arquivo e limpeza por dona.
 */
const P = pessoaDeTeste("prs-vigiados-parar-corrida");
const PESSOA = P.escopo;
const PR = "https://github.com/gamefik/app/pull/845";
const AGORA = Date.parse("2026-12-09T10:00:00Z");
const SINAIS = { attempted: true, rejected: false, promptSubmitted: true, producedOutput: true };
const SUCESSO = { desfecho: "sucesso" as const, texto: "ok", sessaoCli: null, sinais: SINAIS, custoUsd: 0, tokens: { entrada: 1, saida: 1, cacheLeitura: 0, cacheCriacao: 0 }, ferramentasChamadas: [], negacoesPermissao: [] };
const lendo = (o: Partial<LeituraPrVigiado> = {}): LeituraPrVigiado => ({ estado: "aberto", headSha: "a1", conflito: false, checks: [{ nome: "unit", estado: "pendente" }], observacoes: [], viewer: "bot", ...o });

async function escopado<T>(fn: (trx: Tx, pid: number) => Promise<T>): Promise<T> {
  const caixa: { valor?: T } = {};
  await db.begin(async (trx) => {
    await vincularEscopo(trx, PESSOA);
    await trx`set local lock_timeout = '10s'`;
    const [linha] = await trx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    caixa.valor = await fn(trx, linha!.pid);
  });
  return caixa.valor as T;
}

const depsDe = (trx: Tx): Deps => ({ ...depsSobre(trx, PESSOA, { agora: () => AGORA }).deps, vigiaDePr: new Set([PESSOA.tenantId.toLowerCase()]) });

/** O backend `pid` está esperando uma trava (sem relógio: pergunta ao Postgres). */
async function esperandoTrava(pid: number, prazoMs = 10_000): Promise<boolean> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    const [l] = await db<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`;
    if ((l?.n ?? 0) > 0) return true;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  return false;
}

beforeAll(async () => {
  await P.criar();
  // Pessoa de id fixo: uma execução que caiu no meio não deixa linha para esta.
  await limparPessoaE2E(db, dbDono, PESSOA, { agentes: [], conversas: [] });
});

afterEach(async () => {
  await limparPessoaE2E(db, dbDono, PESSOA, { agentes: [], conversas: [] });
});

describeIntegracao("vigia de PR × Parar da task ao mesmo tempo (XUM-45, revisão do PR #505)", () => {
  it("o laço cria a volta e segura a transação; o Parar espera, vê a volta e a interrompe (nada roda depois do Parar)", async () => {
    const machineId = randomUUID();
    const { trabalhoId } = await escopado(async (trx) => {
      const deps = depsDe(trx);
      const base = await agenteComConversa(trx, PESSOA, { nome: "Ada" });
      const { trabalho } = await criarTrabalho(deps, { agenteId: base.agenteId, conversaId: base.conversaId, titulo: "Lançar o PR", origem: "pessoa" });
      await deps.repos.turnos.enfileirar({ executor: "catcher", conversaId: base.conversaId, agenteId: base.agenteId, origem: "conversa", prazoEm: AGORA + 600_000, profundidade: 0, entradaTexto: "faça", entradaConfianca: "confiavel", modelo: "sonnet", harness: "claude-cli", trabalhoId: trabalho.id });
      const t = await deps.repos.turnos.reivindicar({ machineId, agora: AGORA + 1 });
      if (!t) throw new Error("turno");
      const r = await vigiarPr(deps, { turnoId: t.id, agenteId: base.agenteId, conversaId: base.conversaId, pr_url: PR, motivo: "lançar o PR" });
      if (!r.data.ok) throw new Error(r.data.erro);
      await assentarTurno(deps, { turnoId: t.id, machineId, seqLocal: 1, fala: { tipo: "texto", texto: "feito" }, resultado: SUCESSO, executor: "catcher" });
      return { trabalhoId: trabalho.id };
    });
    await escopado(async (trx) => {
      await processarPrsVigiados(depsDe(trx), { leituras: new Map([[PR, lendo()]]) });
    });

    let soltarLaco: () => void = () => undefined;
    const portao = new Promise<void>((ok) => { soltarLaco = ok; });
    let lacoCriou: () => void = () => undefined;
    const criou = new Promise<void>((ok) => { lacoCriou = ok; });
    let acordadas = -1;
    const laco = escopado(async (trx) => {
      try {
        acordadas = (await processarPrsVigiados(depsDe(trx), { leituras: new Map([[PR, lendo({ checks: [{ nome: "unit", estado: "ok" }] })]]) })).data.acordadas;
      } finally {
        lacoCriou();
      }
      await portao;
    });
    await criou;
    expect(acordadas).toBe(1);
    let pidParar = 0;
    const parar = escopado(async (trx, pid) => {
      pidParar = pid;
      await pararTrabalho(depsDe(trx), { trabalhoId });
    });
    // O Parar chegou à trava que o laço segura (a vigia, com a correção; o trabalho, sem ela).
    while (pidParar === 0) await new Promise((ok) => setTimeout(ok, 5));
    expect(await esperandoTrava(pidParar)).toBe(true);
    soltarLaco();
    await laco;
    await parar;

    const turnos = await escopado(async (trx) => trx<{ estado: string; origem: string }[]>`select estado, origem from turnos where trabalho_id = ${trabalhoId} order by criado_em`);
    expect(turnos.filter((t) => t.origem === "retomada")).toEqual([{ estado: "interrompido", origem: "retomada" }]);
    const [vigia] = await escopado(async (trx) => trx<{ motivo_fim: string | null }[]>`select motivo_fim from prs_vigiados where trabalho_id = ${trabalhoId}`);
    expect(vigia!.motivo_fim).not.toBeNull();
  });
});
