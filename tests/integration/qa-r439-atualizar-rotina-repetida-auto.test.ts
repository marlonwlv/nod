import { expect, it } from "vitest";
import { criarRotinaPelaPessoa } from "../../src/use-cases/criar-rotina.ts";
import { mudarModoAprovacao } from "../../src/use-cases/mudar-modo-aprovacao.ts";
import { atualizarRotinaPeloAgente } from "../../src/use-cases/rotinas-do-agente.ts";
import { contexto, depsSobre, rotinaValida } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { planoDeTeste } from "../helpers/l5.ts";
import { withRollback } from "../helpers/with-rollback.ts";

const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const AGORA = Date.parse("2026-09-16T12:00:00-03:00");

describeIntegracao("QA r439: atualizar_rotina repetida no mesmo turno", () => {
  for (const paralelo of [false]) {
    it(`automático (${paralelo ? "paralelo na mesma conexão" : "série"}): a repetição devolve a resposta da primeira, sem segunda mudança nem segunda linha`, async () => {
      await withRollback(MARLON, async (trx) => {
        const { agenteId, conversaId } = await agenteComConversa(trx, MARLON, { nome: "Vera" });
        const { deps, repos } = depsSobre(trx, MARLON, { agora: () => AGORA });
        const a = rotinaValida();
        const { data } = await criarRotinaPelaPessoa(deps, { agenteId, cron: a.cron, fusoIana: a.fuso_iana, instrucao: a.instrucao, fonte: a.fonte, entregavel: a.entregavel, limitesAprovacao: a.limites_aprovacao, politicaSemDado: a.politica_sem_dado });
        await mudarModoAprovacao(deps, { agenteId, modo: "automatico" });
        const turno = await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: AGORA + 1, profundidade: 0, entradaTexto: "mude para as 9h", entradaConfianca: "confiavel", modelo: "m" });
        if (!turno) throw new Error("turno");
        const plano = planoDeTeste({ tenantId: TENANT_PADRAO, turnoId: turno.id, agenteId, conversaId, modoTurno: "conversa", confiancaEntrada: "confiavel" });
        const ctx = { ...contexto(agenteId, conversaId, turno.id), plano, rotina_id: data.rotina.id, cron: "0 9 * * 1-5" };
        const antes = (await repos.mensagens.listarDaConversa(conversaId)).length;
        const rs = paralelo
          ? await Promise.all([1, 2, 3].map(() => atualizarRotinaPeloAgente(deps, ctx)))
          : [await atualizarRotinaPeloAgente(deps, ctx), await atualizarRotinaPeloAgente(deps, ctx), await atualizarRotinaPeloAgente(deps, ctx)];
        const novas = (await repos.mensagens.listarDaConversa(conversaId)).slice(antes);
        const rotina = await repos.rotinas.buscar(data.rotina.id);
        expect(rotina?.cron).toBe("0 9 * * 1-5");
        for (const r of rs) expect(r.data).toEqual(rs[0]!.data);
        expect(rs[0]!.data).toMatchObject({ aplicada: true });
        expect(novas.filter((m) => m.kind === "sistema")).toHaveLength(1);
      });
    });
  }
});
