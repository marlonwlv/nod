import { expect, it } from "vitest";
import { criarTokenTurno } from "../../src/services/token-turno.ts";
import { abrirFrentes } from "../../src/use-cases/frentes.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { depsSobre, servicosDeTeste } from "../helpers/l5.ts";
import { withRollback } from "../helpers/with-rollback.ts";

const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
type Trx = Parameters<Parameters<typeof withRollback>[1]>[0];

async function montar(trx: Trx) {
  const agora = () => Date.now();
  const base = await agenteComConversa(trx, MARLON, { nome: "Ada" });
  await base.repos.agentes.atualizarPerfil(base.agenteId, { confirmado: true });
  const deps = depsSobre(base.repos, MARLON, { services: servicosDeTeste({ agora, tokens: criarTokenTurno({ agora }) }), agora, trx });
  const turno = async () => {
    const t = await base.repos.turnos.enfileirar({ executor: "catcher", conversaId: base.conversaId, agenteId: base.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "sonnet", harness: "claude-cli", trabalhoId: null });
    if (!t) throw new Error("turno");
    return t.id;
  };
  const ctx = (turnoId: string) => ({ turnoId, agenteId: base.agenteId, conversaId: base.conversaId });
  const frentes = async () => (await base.repos.trabalhos.abertosDoAgente(base.agenteId)).length;
  const linhas = async () => (await base.repos.mensagens.listarDaConversa(base.conversaId)).filter((x) => x.payload?.kind === "frentes_abertas").length;
  return { deps, ctx, turno, frentes, linhas };
}

/**
 * QA-370 (r442): abrir_frentes repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout, ou manda chamadas
 * iguais em paralelo) abria outro lote com as mesmas frentes: cada uma é outro turno, outro gasto, outro PR. A repetição
 * devolve o lote da primeira chamada.
 */
describeIntegracao("QA-370: abrir_frentes repetido no mesmo turno abre um lote só", () => {
  it("3 em série + 3 em paralelo com o mesmo lote: 2 frentes e 1 linha na conversa, mesmo lote_id", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const turnoId = await m.turno();
      const input = { ...m.ctx(turnoId), frentes: [{ titulo: "Login no Safari", pedido: "Conserte o login no Safari." }, { titulo: "Testes do login", pedido: "Escreva os testes." }] };
      const lotes = new Set<string>();
      for (let i = 0; i < 3; i++) {
        const r = await abrirFrentes(m.deps, input);
        expect(r.data).toMatchObject({ ok: true });
        if (r.data.ok) lotes.add(r.data.lote_id);
      }
      const ps = await Promise.all([0, 1, 2].map(() => abrirFrentes(m.deps, input)));
      for (const r of ps) {
        expect(r.data).toMatchObject({ ok: true });
        if (r.data.ok) lotes.add(r.data.lote_id);
      }
      expect(await m.frentes()).toBe(2);
      expect(await m.linhas()).toBe(1);
      expect(lotes.size).toBe(1);
    });
  });

  it("outro lote no mesmo turno e o mesmo lote em outro turno abrem normalmente", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const t1 = await m.turno();
      await abrirFrentes(m.deps, { ...m.ctx(t1), frentes: [{ titulo: "A", pedido: "Faça A." }] });
      await abrirFrentes(m.deps, { ...m.ctx(t1), frentes: [{ titulo: "B", pedido: "Faça B." }] });
      await abrirFrentes(m.deps, { ...m.ctx(await m.turno()), frentes: [{ titulo: "A", pedido: "Faça A." }] });
      expect(await m.frentes()).toBe(3);
    });
  });
});
