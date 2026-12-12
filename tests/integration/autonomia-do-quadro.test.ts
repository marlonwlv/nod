import { afterEach, expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import { configurarAutonomia } from "../../src/shared/autonomia-ligada.ts";
import type { Tx } from "../../src/shared/types.ts";
import { balancosFechados, dispensarBalanco } from "../../src/use-cases/autonomia.ts";
import { listarSuaVez } from "../../src/use-cases/listar-sua-vez.ts";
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
  return { deps, repos, q, lote, mover, ler, bot: `Lia ${sufixo}` };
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

  it("um período passado é contado direto dos casos, pela cadência de agora, e a lista traz os últimos períodos", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      for (const t of ["A", "B", "C"]) {
        await m.mover("bot", t, "fazendo");
        await m.mover(t === "C" ? "pessoa" : "bot", t, "feito");
      }
      const agora = await m.ler();
      expect(agora.passado).toBeUndefined();
      expect(agora.periodos).toBeUndefined();
      // Duas das três terminaram na semana anterior (o relógio do teste não volta: o caso é que muda de data).
      const [a, b] = agora.casos.filter((c) => c.titulo === "A" || c.titulo === "B");
      await trx`update autonomia_casos set terminado_em = terminado_em - interval '7 days' where id in (${a!.id}, ${b!.id})`;
      const ler = async (pedido: { em?: number; comPeriodos?: boolean }) => {
        const r = (await verAutonomiaDoQuadro(m.deps, { quadroId: m.q.id, ...pedido })).data.autonomia;
        if (!r.ligada) throw new Error("a Autonomia devia estar ligada");
        return r;
      };
      const passada = await ler({ em: agora.atual.inicio - 1, comPeriodos: true });
      expect(passada.passado).toBe(true);
      expect(passada.atual.fim).toBe(agora.atual.inicio);
      expect(passada.atual.totais).toEqual({ sozinha: 2, conferida: 0, corrigida: 0, falhou: 0 });
      expect(passada.casos.map((c) => c.titulo).sort()).toEqual(["A", "B"]);
      expect(passada.anterior).toBeNull();
      // A lista vem do em curso ao mais antigo, com os mesmos limites que a leitura de cada um usa.
      expect(passada.periodos).toHaveLength(6);
      expect(passada.periodos?.[0]).toMatchObject({ inicio: agora.atual.inicio, fim: agora.atual.fim });
      expect(passada.periodos?.[1]).toEqual({ inicio: passada.atual.inicio, fim: passada.atual.fim, total: 2, sozinhas: 2 });
      expect(passada.periodos?.slice(2).every((p) => p.total === 0)).toBe(true);
      // Um instante dentro do período em curso, ou no futuro, é o em curso.
      expect((await ler({ em: agora.atual.inicio })).passado).toBeUndefined();
      expect((await ler({ em: agora.atual.fim + 1 })).passado).toBeUndefined();
      // Outra cadência, outro corte: no mês, as três caem no mesmo período ou em dois, mas nenhuma some.
      await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "mes" } }]);
      const meses = (await ler({ comPeriodos: true })).periodos ?? [];
      expect(meses.reduce((n, p) => n + p.total, 0)).toBe(3);
    });
  });

  it("o balanço que fechou vira um cartão em Sua vez, só do período anterior, até a pessoa tirar da tela", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      await m.mover("bot", "A", "fazendo");
      await m.mover("bot", "A", "feito");
      await m.mover("bot", "B", "fazendo");
      await m.mover("pessoa", "B", "feito");
      // Período em curso não é balanço fechado.
      expect(await balancosFechados(m.deps)).toEqual([]);
      expect((await listarSuaVez(m.deps, { marcarVista: false })).data.balancos).toBeUndefined();
      // O mesmo período, uma semana antes: os casos e a linha do período vão juntos (o relógio do teste não volta).
      const atual = (await m.ler()).atual;
      await trx`update autonomia_casos set terminado_em = terminado_em - interval '7 days', periodo_inicio = periodo_inicio - interval '7 days' where quadro_id = ${m.q.id}`;
      await trx`update autonomia_periodos set inicio = inicio - interval '7 days', fim = fim - interval '7 days' where quadro_id = ${m.q.id}`;
      const [cartao] = await balancosFechados(m.deps);
      expect(cartao).toMatchObject({ quadroId: m.q.id, cadencia: { tipo: "semana", dia: 5 }, fim: atual.inicio, totais: { sozinha: 1, conferida: 1, corrigida: 0, falhou: 0 }, anterior: null });
      expect((await listarSuaVez(m.deps, { marcarVista: false })).data.balancos).toHaveLength(1);
      // Uma linha de outro corte que fechou depois (sobra de uma cadência antiga) não esconde o cartão.
      await m.repos.autonomia.somar(m.q.id, { inicio: atual.inicio - 3 * 3_600_000, fim: atual.inicio - 2 * 3_600_000 + 1 }, "sozinha", 1);
      expect(await balancosFechados(m.deps)).toHaveLength(1);
      // A cadência mudou: aquela linha deixou de ser "o período anterior" de agora e o cartão some sem ser dispensado.
      await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "dia", hora: 18 } }]);
      expect(await balancosFechados(m.deps)).toEqual([]);
      await m.lote("pessoa", [{ tipo: "desfazer" }]);
      expect(await balancosFechados(m.deps)).toHaveLength(1);
      // Tirar da tela vale uma vez; repetir não muda nada.
      expect(await dispensarBalanco(m.deps, cartao!.id)).toEqual({ dispensado: true });
      expect(await dispensarBalanco(m.deps, cartao!.id)).toEqual({ dispensado: false });
      expect(await balancosFechados(m.deps)).toEqual([]);
      // Flag desligada: nenhum cartão, nem consulta.
      configurarAutonomia(() => false);
      expect(await balancosFechados(m.deps)).toEqual([]);
    });
  });

  it("a cada N tarefas: o balanço fecha pela contagem, sem linha de período, e os blocos passados saem dos casos", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      await m.lote("pessoa", ["F", "G"].map((titulo): OpQuadro => ({ tipo: "criar_tarefa", titulo, status: "backlog", agente: m.bot })));
      await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "casos", n: 5 } }]);
      const terminar = async (t: string, quem: "pessoa" | "bot" = "bot") => { await m.mover("bot", t, "fazendo"); await m.mover(quem, t, "feito"); };
      for (const t of ["A", "B", "C"]) await terminar(t);
      const tres = await m.ler();
      expect(tres.cadencia).toEqual({ tipo: "casos", n: 5 });
      expect(tres.atual.totais).toEqual({ sozinha: 3, conferida: 0, corrigida: 0, falhou: 0 });
      expect(tres.casos).toHaveLength(3);
      expect(tres.anterior).toBeNull();
      expect(tres.sugestao).toBeNull();
      // Nenhuma linha de período nasce na contagem: a conta vem dos casos.
      expect(await trx`select 1 from autonomia_periodos where quadro_id = ${m.q.id}`).toHaveLength(0);
      // Os casos ganham instantes distintos e em ordem (o relógio do teste pode dar o mesmo milissegundo a dois).
      const espalhar = () => trx`update autonomia_casos c set terminado_em = o.quando from (select id, now() - interval '1 hour' + (row_number() over (order by terminado_em, id)) * interval '1 minute' as quando from autonomia_casos where quadro_id = ${m.q.id}) o where c.id = o.id`;
      await terminar("D", "pessoa");
      await terminar("E");
      await espalhar();
      // A quinta fechou o bloco: o em curso zera e o anterior é o bloco fechado.
      const fechou = await m.ler();
      expect(fechou.atual.totais).toEqual({ sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 });
      expect(fechou.casos).toEqual([]);
      expect(fechou.anterior?.totais).toEqual({ sozinha: 4, conferida: 1, corrigida: 0, falhou: 0 });
      await terminar("F");
      await terminar("G");
      await espalhar();
      const ler = async (pedido: { em?: number; comPeriodos?: boolean }) => {
        const r = (await verAutonomiaDoQuadro(m.deps, { quadroId: m.q.id, ...pedido })).data.autonomia;
        if (!r.ligada) throw new Error("a Autonomia devia estar ligada");
        return r;
      };
      const sete = await ler({ comPeriodos: true });
      expect(sete.atual.totais.sozinha).toBe(2);
      expect(sete.casos.map((c) => c.titulo).sort()).toEqual(["F", "G"]);
      expect(sete.periodos?.map((p) => [p.total, p.sozinhas])).toEqual([[2, 2], [5, 4]]);
      // O bloco passado abre pelo início dele, com os cinco casos e sem bloco antes.
      const passado = await ler({ em: sete.periodos![1]!.inicio });
      expect(passado.passado).toBe(true);
      expect(passado.casos.map((c) => c.titulo).sort()).toEqual(["A", "B", "C", "D", "E"]);
      expect(passado.anterior).toBeNull();
      // A contagem não vira cartão de balanço; voltar ao relógio refaz as linhas com os sete casos.
      expect(await balancosFechados(m.deps)).toEqual([]);
      await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "mes" } }]);
      const mes = await ler({ comPeriodos: true });
      expect(mes.periodos?.reduce((n, p) => n + p.total, 0)).toBe(7);
    });
  });

  it("a cada N tarefas: um lote que termina várias de uma vez não mistura os casos de blocos vizinhos (QA-493)", async () => {
    await withRollback(MARLON, async (trx) => {
      configurarAutonomia(() => true);
      const m = await montar(trx);
      await m.lote("pessoa", ["F", "G"].map((titulo): OpQuadro => ({ tipo: "criar_tarefa", titulo, status: "backlog", agente: m.bot })));
      await m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "casos", n: 5 } }]);
      const todas = ["A", "B", "C", "D", "E", "F", "G"];
      // "Mova tudo para Feito": as sete terminam no mesmo lote, no mesmo instante, sem espalhar o relógio.
      await m.lote("bot", todas.map((tarefa): OpQuadro => ({ tipo: "mudar_tarefa", tarefa, status: "fazendo" })));
      await m.lote("bot", todas.map((tarefa): OpQuadro => ({ tipo: "mudar_tarefa", tarefa, status: "feito" })));
      const r = (await verAutonomiaDoQuadro(m.deps, { quadroId: m.q.id, comPeriodos: true })).data.autonomia;
      if (!r.ligada) throw new Error("a Autonomia devia estar ligada");
      expect(r.periodos?.map((p) => p.total)).toEqual([2, 5]);
      expect(r.atual.totais.sozinha).toBe(2);
      // A lista do bloco em curso tem as duas tarefas dele, não as sete do lote.
      expect(r.casos).toHaveLength(2);
      const passado = (await verAutonomiaDoQuadro(m.deps, { quadroId: m.q.id, em: r.periodos![1]!.inicio })).data.autonomia;
      if (!passado.ligada) throw new Error("a Autonomia devia estar ligada");
      expect(passado.passado).toBe(true);
      expect(passado.atual.totais.sozinha).toBe(5);
      expect(passado.casos).toHaveLength(5);
    });
  });

  it("QA-490: com a Autonomia desligada, a cadência é recusada e nada é gravado", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await expect(m.lote("pessoa", [{ tipo: "editar_quadro", cadencia: { tipo: "hora" } }])).rejects.toThrow(/Autonomia/);
      expect(await m.repos.autonomia.cadencia(m.q.id)).toBeNull();
    });
  });

  it("a cadência fora do contrato é recusada no parse do lote", async () => {
    const { lerOp } = await import("../../src/domain/quadro.ts");
    expect(lerOp({ tipo: "editar_quadro", cadencia: { tipo: "dia", hora: 30 } })).toMatchObject({ erro: expect.stringContaining("cadencia inválida") });
    expect(lerOp({ tipo: "editar_quadro", cadencia: { tipo: "semana", dia: 1 } })).toEqual({ tipo: "editar_quadro", cadencia: { tipo: "semana", dia: 1 } });
    // QA-490: campo que não é do tipo não some calado (a cada 2 horas, todo dia 5, sexta às 18h).
    for (const c of [{ tipo: "hora", n: 2 }, { tipo: "mes", dia: 5 }, { tipo: "semana", dia: 5, hora: 18 }, { tipo: "dia", hora: 18, n: 3 }]) {
      expect(lerOp({ tipo: "editar_quadro", cadencia: c })).toMatchObject({ erro: expect.stringContaining("cadencia") });
    }
  });
});
