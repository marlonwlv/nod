import { expect, it } from "vitest";
import { mostrarCartoes } from "../../src/use-cases/mostrar-cartoes.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

type Trx = Parameters<Parameters<typeof withRollback>[1]>[0];
const voo = (numero: string, destino: string) => ({ tipo: "voo", companhia: "Aérea", numero, origem: "GRU", destino, partida: "2026-12-20T07:10", chegada: "2026-12-20T19:25", paradas: 0, preco: { centavos: 421000, moeda: "BRL" }, link: "https://exemplo.com/voo?id=1" });
const CARTOES = [voo("AT 1", "LIS"), voo("AT 2", "OPO")];

async function cenario(trx: Trx) {
  const { repos, agenteId, conversaId } = await agenteComConversa(trx, MARLON, { nome: "Ada" });
  const deps = depsSobreTrx(trx, MARLON);
  const turno = async () => {
    const t = await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 60_000, profundidade: 0, entradaTexto: "voos para Lisboa", entradaConfianca: "confiavel", modelo: "m" });
    if (!t) throw new Error("turno não criado");
    return t.id;
  };
  const mostrar = (turnoId: string, resumo = "Achei 2 voos", cartoes: unknown[] = CARTOES) => executar(deps, mostrarCartoes, { turnoId, agenteId, conversaId, resumo, cartoes } as never);
  const falas = async () => (await repos.mensagens.listarDaConversa(conversaId)).filter((m) => (m.payload as { kind?: string } | null)?.kind === "cartoes").length;
  return { turno, mostrar, falas };
}

/**
 * QA-369 (r441): mostrar_cartoes repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout, ou manda chamadas
 * iguais em paralelo) gravava outra fala com os mesmos cartões. A repetição devolve a resposta da primeira.
 */
describeIntegracao("QA-369: mostrar_cartoes repetido no mesmo turno mostra uma vez", () => {
  it("3 em série + 3 em paralelo: 1 fala, mesmo mensagem_id", async () => {
    await withRollback(MARLON, async (trx) => {
      const c = await cenario(trx);
      const t = await c.turno();
      const rs = [];
      for (let i = 0; i < 3; i++) rs.push(await c.mostrar(t));
      rs.push(...(await Promise.all([0, 1, 2].map(() => c.mostrar(t)))));
      const ids = new Set(rs.map((r) => ("mensagem_id" in r.data ? r.data.mensagem_id : r.data.erro)));
      expect([...ids][0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(ids.size).toBe(1);
      expect(await c.falas()).toBe(1);
    });
  });

  it("cartões diferentes no mesmo turno e o mesmo pedido em outro turno seguem mostrando", async () => {
    await withRollback(MARLON, async (trx) => {
      const c = await cenario(trx);
      const t = await c.turno();
      await c.mostrar(t);
      await c.mostrar(t, "Achei 1 voo", [CARTOES[0]]);
      expect(await c.falas()).toBe(2);
      await c.mostrar(await c.turno());
      expect(await c.falas()).toBe(3);
    });
  });
});
