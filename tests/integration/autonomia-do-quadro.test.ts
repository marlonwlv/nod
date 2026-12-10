import { afterEach, expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import { configurarAutonomia } from "../../src/shared/autonomia-ligada.ts";
import type { Tx } from "../../src/shared/types.ts";
import { verAutonomiaDoQuadro } from "../../src/use-cases/quadro-pessoas.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-205 (fase 1): a Autonomia do quadro conta cada tarefa que terminou e se a pessoa precisou entrar. A contagem
 * acontece na transação que move a tarefa; a leitura é uma linha de período e uma página de casos.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };

async function montar(trx: Tx) {
  const sufixo = Math.random().toString(36).slice(2, 7);
  const bot = await agenteComConversa(trx, MARLON, { nome: `Lia ${sufixo}` });
  const { deps, repos } = depsSobre(trx, MARLON);
  await repos.preferencias.gravar({ experimentos: { quadro: true } });
  const base = { anfitriaoId: bot.agenteId, executor: "catcher" as const };
  const lote = async (autor: "pessoa" | "bot", ops: OpQuadro[]) => {
    const r = await aplicarLoteQuadro(deps, { ...base, autor: autor === "pessoa" ? { tipo: "pessoa" } : { tipo: "agente", agenteId: bot.agenteId }, ops });
    if (!r.data.ok) throw new Error(r.data.detalhe);
    return r.data;
  };
  await lote("pessoa", [{ tipo: "criar_quadro" }, ...["A", "B", "C", "D", "E"].map((titulo): OpQuadro => ({ tipo: "criar_tarefa", titulo, status: "backlog", agente: `Lia ${sufixo}` }))]);
  const q = (await repos.quadros.doAgente(bot.agenteId))!;
  const mover = (autor: "pessoa" | "bot", tarefa: string, status: string) => lote(autor, [{ tipo: "mudar_tarefa", tarefa, status }]);
  const ler = async () => {
    const a = (await verAutonomiaDoQuadro(deps, { quadroId: q.id })).data.autonomia;
    if (!a.ligada) throw new Error("a Autonomia devia estar ligada");
    return a;
  };
  return { deps, repos, q, lote, mover, ler };
}

describeIntegracao("ADR-205: a Autonomia do quadro mede o que saiu sem a pessoa", () => {
  afterEach(() => configurarAutonomia(() => false));

  it("flag desligada: nada é contado e a leitura diz que está desligada", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await m.mover("bot", "A", "fazendo");
      await m.mover("bot", "A", "feito");
      expect((await verAutonomiaDoQuadro(m.deps, { quadroId: m.q.id })).data.autonomia).toEqual({ ligada: false });
      configurarAutonomia(() => true);
      expect((await m.ler()).atual.totais).toEqual({ sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 });
      expect((await m.ler()).casos).toEqual([]);
    });
  });

  it("conta cada resultado no período em curso e lista os casos do mais novo ao mais antigo", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia((quem) => quem.pessoaId === PESSOA_MARLON);
      const m = await montar(trx);
      // A: o bot levou sozinho.
      await m.mover("bot", "A", "fazendo");
      await m.mover("bot", "A", "feito");
      // B: a pessoa tirou da revisão.
      await m.mover("bot", "B", "fazendo");
      await m.mover("bot", "B", "revisao");
      await m.mover("pessoa", "B", "feito");
      // C: a pessoa devolveu e depois aprovou.
      await m.mover("bot", "C", "fazendo");
      await m.mover("bot", "C", "revisao");
      await m.mover("pessoa", "C", "fazendo");
      await m.mover("bot", "C", "revisao");
      await m.mover("pessoa", "C", "feito");
      // D: cancelada sem a pessoa.
      await m.mover("bot", "D", "fazendo");
      await m.lote("bot", [{ tipo: "mudar_tarefa", tarefa: "D", status: "cancelado", motivo: "o pedido não se aplica mais" }]);
      // E: criada e dada como pronta sem ter andado não é caso.
      await m.mover("pessoa", "E", "feito");

      const a = await m.ler();
      expect(a.cadencia).toEqual({ tipo: "semana", dia: 5 });
      expect(a.atual.totais).toEqual({ sozinha: 1, conferida: 1, corrigida: 1, falhou: 1 });
      expect(a.anterior).toBeNull();
      expect(a.casos.map((c) => [c.titulo, c.resultado])).toEqual([["D", "falhou"], ["C", "corrigida"], ["B", "conferida"], ["A", "sozinha"]]);
      expect(a.casos[0]!.codigo).toMatch(/^[A-Z]+-\d+$/);
      expect(a.atual.inicio).toBeLessThanOrEqual(m.deps.agora());
      expect(a.atual.fim).toBeGreaterThan(m.deps.agora());
    });
  });

  it("reabrir a tarefa pronta vira `corrigida` no caso anterior, e terminar de novo é um caso novo", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      await m.mover("bot", "A", "fazendo");
      await m.mover("bot", "A", "feito");
      expect((await m.ler()).atual.totais).toMatchObject({ sozinha: 1, corrigida: 0 });
      await m.mover("pessoa", "A", "afazer");
      expect((await m.ler()).atual.totais).toEqual({ sozinha: 0, conferida: 0, corrigida: 1, falhou: 0 });
      // A tarefa com responsável volta a andar sozinha ao entrar em A fazer (a regra move); o bot termina de novo.
      await m.mover("bot", "A", "feito");
      const a = await m.ler();
      expect(a.atual.totais).toEqual({ sozinha: 1, conferida: 0, corrigida: 1, falhou: 0 });
      expect(a.casos.map((c) => c.resultado)).toEqual(["sozinha", "corrigida"]);
      const tarefa = (await m.repos.quadros.tarefas(m.q.id)).find((t) => t.titulo === "A")!;
      expect((await m.repos.autonomia.ultimoDaTarefa(tarefa.id))?.sequencia).toBe(2);
    });
  });

  it("o Desfazer de um lote que terminou a tarefa conta como a pessoa reabrindo", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      await m.mover("bot", "A", "fazendo");
      await m.mover("bot", "A", "feito");
      await m.lote("pessoa", [{ tipo: "desfazer" }]);
      expect((await m.ler()).atual.totais).toEqual({ sozinha: 0, conferida: 0, corrigida: 1, falhou: 0 });
    });
  });

  it("a mesma sequência não é contada duas vezes", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      const tarefa = (await m.repos.quadros.tarefas(m.q.id))[0]!;
      const caso = { quadroId: m.q.id, tarefaId: tarefa.id, sequencia: 1, resultado: "sozinha" as const, agenteId: null, periodoInicio: 0, terminadoEm: 1000 };
      expect(await m.repos.autonomia.registrar(caso)).not.toBeNull();
      expect(await m.repos.autonomia.registrar(caso)).toBeNull();
    });
  });

  it("o contador nunca fica negativo e a linha do período nasce na primeira soma", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const p = { inicio: Date.parse("2026-12-05T03:00:00Z"), fim: Date.parse("2026-12-12T03:00:00Z") };
      expect(await m.repos.autonomia.periodo(m.q.id, p.inicio)).toBeNull();
      await m.repos.autonomia.somar(m.q.id, p, "conferida", -1);
      await m.repos.autonomia.somar(m.q.id, p, "conferida", 1);
      await m.repos.autonomia.somar(m.q.id, p, "sozinha", 1);
      await m.repos.autonomia.somar(m.q.id, p, "sozinha", 1);
      expect(await m.repos.autonomia.periodo(m.q.id, p.inicio)).toEqual({ ...p, totais: { sozinha: 2, conferida: 1, corrigida: 0, falhou: 0 } });
    });
  });

  it("a cadência muda pelo editar_quadro, a conta não zera e o Desfazer devolve a de antes", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      await m.mover("bot", "A", "fazendo");
      await m.mover("bot", "A", "feito");
      expect((await m.ler()).cadencia).toEqual({ tipo: "semana", dia: 5 });
      const r = await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "mes" } }]);
      expect(r.lote?.resumo).toContain("balanço");
      const mensal = await m.ler();
      expect(mensal.cadencia).toEqual({ tipo: "mes" });
      // O período mudou de limites; a linha nova foi refeita a partir dos casos.
      expect(mensal.atual.totais.sozinha).toBe(1);
      expect(mensal.casos).toHaveLength(1);
      // O caso seguinte soma na linha refeita, e reabrir ainda acha o período do caso.
      await m.mover("bot", "B", "fazendo");
      await m.mover("bot", "B", "feito");
      expect((await m.ler()).atual.totais.sozinha).toBe(2);
      // Pedir a mesma cadência não cria lote.
      expect((await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "mes" } }])).lote ?? null).toBeNull();
      await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "hora" } }]);
      expect((await m.ler()).cadencia).toEqual({ tipo: "hora" });
      await m.lote("pessoa", [{ tipo: "desfazer" }]);
      const devolta = await m.ler();
      expect(devolta.cadencia).toEqual({ tipo: "mes" });
      expect(devolta.atual.totais.sozinha).toBe(2);
    });
  });

  it("a cadência fora do contrato é recusada no parse do lote", async () => {
    const { lerOp } = await import("../../src/domain/quadro.ts");
    expect(lerOp({ tipo: "editar_quadro", cadencia: { tipo: "dia", hora: 30 } })).toMatchObject({ erro: expect.stringContaining("cadencia inválida") });
    expect(lerOp({ tipo: "editar_quadro", cadencia: { tipo: "semana", dia: 1 } })).toEqual({ tipo: "editar_quadro", cadencia: { tipo: "semana", dia: 1 } });
  });
});
