import { expect, it } from "vitest";
import type { Tx } from "../../src/shared/types.ts";
import { listarTimes } from "../../src/use-cases/acoes/times.ts";
import { gerirTimes } from "../../src/use-cases/gerir-times.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

async function montar(trx: Tx) {
  const d = depsSobreTrx(trx, MARLON);
  const bot = await agenteComConversa(trx, MARLON, { nome: "Faustino", modo: "manual" });
  const ids: Record<string, string> = {};
  for (const nome of ["Nara", "Bia"]) ids[nome] = (await agenteComConversa(trx, MARLON, { nome })).agenteId;
  await d.repos.agentes.mudarSecao([ids.Nara ?? ""], "Produção");
  const turno = async () => {
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" });
    if (!t) throw new Error("turno");
    return { turnoId: t.id, agenteId: bot.agenteId, conversaId: bot.conversaId };
  };
  return { d, ids, turno, conversaId: bot.conversaId };
}
const nomes = async (d: Deps) => (await executar(d, listarTimes, {})).data.times.map((t) => t.nome);

/**
 * QA-363 (r435): gerir_times repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout, ou manda chamadas
 * iguais em paralelo). Criar de novo recusava "já existe o time X" (o bot conclui que falhou e inventa outro nome); excluir
 * um time com bots abria outro card igual; mover repetia a linha "Pedido por … via bot" no chat. A repetição devolve a
 * resposta da primeira, sem refazer nada; o mesmo pedido em outro turno roda (ou recusa) como sempre.
 */
describeIntegracao("QA-363: gerir_times repetido no mesmo turno devolve a resposta da primeira", () => {
  it("criar repetido no mesmo turno não recusa como nome repetido", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const ctx = await m.turno();
      const acoes = [{ tipo: "criar" as const, time: "Fiscal", bots: ["Bia"] }];
      const r1 = await gerirTimes(m.d, { ...ctx, resumo: "Time Fiscal com a Bia", acoes });
      const r2 = await gerirTimes(m.d, { ...ctx, resumo: "Time Fiscal com a Bia", acoes });
      expect(r1.data).toMatchObject({ ok: true });
      expect(r2.data).toMatchObject({ ok: true });
      expect((await nomes(m.d)).filter((n) => n === "Fiscal")).toHaveLength(1);
      const linhas = await trx<{ n: number }[]>`select count(*)::int as n from mensagens where conversa_id = ${m.conversaId} and assunto = 'times.organizados'`;
      expect(linhas[0]?.n).toBe(1);
      // Em outro turno, o mesmo pedido segue recusado (o time já existe).
      const outro = await gerirTimes(m.d, { ...(await m.turno()), resumo: "Time Fiscal", acoes });
      expect(outro.data).toMatchObject({ ok: false, erro: "entrada_invalida" });
    });
  });

  it("excluir time com bots repetido 3x no mesmo turno abre um card só", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const ctx = await m.turno();
      const acoes = [{ tipo: "excluir" as const, time: "Produção" }];
      const rs = [];
      for (let i = 0; i < 3; i++) rs.push(await gerirTimes(m.d, { ...ctx, resumo: "Excluir Produção", acoes }));
      for (const r of rs) expect(r.data).toMatchObject({ ok: true, esperando: [0] });
      const cards = await trx<{ n: number }[]>`select count(*)::int as n from decisoes where conversa_id = ${m.conversaId} and tipo = 'lote_bots' and decidida_em is null`;
      expect(cards[0]?.n).toBe(1);
      expect(new Set(rs.map((r) => (r.data.ok ? r.data.decisao_id : null))).size).toBe(1);
    });
  });

  it("mover repetido no mesmo turno grava a linha do histórico uma vez", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const ctx = await m.turno();
      const acoes = [{ tipo: "mover" as const, time: "Produção", bots: ["Bia"] }];
      for (let i = 0; i < 3; i++) expect((await gerirTimes(m.d, { ...ctx, resumo: "Bia em Produção", acoes })).data).toMatchObject({ ok: true });
      const linhas = await trx<{ n: number }[]>`select count(*)::int as n from mensagens where conversa_id = ${m.conversaId} and assunto = 'times.organizados'`;
      expect(linhas[0]?.n).toBe(1);
    });
  });
});
