import { expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import type { Tx } from "../../src/shared/types.ts";
import { gerirQuadro } from "../../src/use-cases/gerir-quadro.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };

async function montar(trx: Tx) {
  const s = Math.random().toString(36).slice(2, 7);
  const ana = await agenteComConversa(trx, MARLON, { nome: `Ana ${s}` });
  const { deps, repos } = depsSobre(trx, MARLON);
  await repos.preferencias.gravar({ experimentos: { quadro: true } });
  await aplicarLoteQuadro(deps, { autor: { tipo: "pessoa" }, anfitriaoId: ana.agenteId, executor: "catcher", ops: [{ tipo: "criar_quadro", meta: null, prazo: null }] as OpQuadro[] });
  return { ana: ana.agenteId, conversa: ana.conversaId, deps, repos };
}

async function turnoDe(d: Deps, agenteId: string, conversaId: string) {
  const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" });
  if (!t) throw new Error("turno");
  return { turnoId: t.id, agenteId, conversaId };
}

/**
 * QA-362 (r434): gerir_quadro repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout ou manda chamadas
 * iguais em paralelo) criava outra tarefa igual e outro comentário igual (que aciona o responsável de novo). A
 * repetição devolve a resposta da primeira, sem refazer nada; o mesmo pedido em outro turno roda de novo.
 */
describeIntegracao("QA-362: gerir_quadro repetido no mesmo turno devolve a resposta da primeira", () => {
  it("criar_tarefa repetido 3x no mesmo turno → quantas tarefas?", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const ctx = await turnoDe(m.deps, m.ana, m.conversa);
      const acoes = [{ tipo: "criar_tarefa", titulo: "Revisar contrato" }];
      const rs = [];
      for (let i = 0; i < 3; i++) rs.push(await gerirQuadro(m.deps, { ...ctx, acoes } as never));
      for (const r of rs) expect(r.data).toMatchObject({ ok: true });
      const q = (await m.repos.quadros.vinculadosAo(m.ana))[0]!;
      const ts = (await m.repos.quadros.tarefas(q.id)).filter((t) => t.titulo === "Revisar contrato");
      expect(ts).toHaveLength(1);
    });
  });

  it("comentar repetido 3x no mesmo turno → quantos comentários?", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const c0 = await turnoDe(m.deps, m.ana, m.conversa);
      await gerirQuadro(m.deps, { ...c0, acoes: [{ tipo: "criar_tarefa", titulo: "Site" }] } as never);
      const ctx = await turnoDe(m.deps, m.ana, m.conversa);
      const q = (await m.repos.quadros.vinculadosAo(m.ana))[0]!;
      const t = (await m.repos.quadros.tarefas(q.id))[0]!;
      const acoes = [{ tipo: "comentar", tarefa: t.id, texto: "PR aberto, falta revisão" }];
      for (let i = 0; i < 3; i++) await gerirQuadro(m.deps, { ...ctx, acoes } as never);
      const n = await trx<{ n: number }[]>`select count(*)::int as n from quadro_comentarios where tarefa_id = ${t.id} and texto = 'PR aberto, falta revisão'`;
      expect(n[0]?.n).toBe(1);
    });
  });

  it("o mesmo criar_tarefa em outro turno cria de novo (é outro pedido)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const acoes = [{ tipo: "criar_tarefa", titulo: "Ligar para o banco" }];
      await gerirQuadro(m.deps, { ...(await turnoDe(m.deps, m.ana, m.conversa)), acoes } as never);
      await gerirQuadro(m.deps, { ...(await turnoDe(m.deps, m.ana, m.conversa)), acoes } as never);
      const q = (await m.repos.quadros.vinculadosAo(m.ana))[0]!;
      expect((await m.repos.quadros.tarefas(q.id)).filter((t) => t.titulo === "Ligar para o banco")).toHaveLength(2);
    });
  });
});
