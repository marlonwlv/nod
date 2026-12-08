import { expect, it } from "vitest";
import { criarSala } from "../../src/use-cases/criar-sala.ts";
import { encaminhar } from "../../src/use-cases/encaminhar.ts";
import { postarNaSala } from "../../src/use-cases/postar-na-sala.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const relogio = Date.parse("2026-09-16T15:00:00Z");

describeIntegracao("QA-372 (r445): encaminhar repetido no mesmo turno não gasta o orçamento da rodada", () => {
  it("3 chamadas iguais da Vera no mesmo turno viram 1 handoff; o handoff seguinte do Tuca passa; outro motivo ainda encaminha", async () => {
    await withRollback(MARLON, async (trx) => {
      const vera = await agenteComConversa(trx, MARLON, { nome: "Vera" });
      const tuca = await agenteComConversa(trx, MARLON, { nome: "Tuca" });
      const bia = await agenteComConversa(trx, MARLON, { nome: "Bia" });
      const { deps, repos } = depsSobre(trx, MARLON, { agora: () => relogio });
      const s = await criarSala(deps, { nome: "h", agenteIds: [vera.agenteId, tuca.agenteId, bia.agenteId] });
      const conversaId = s.data.conversa.id;
      const post = await postarNaSala(deps, { salaId: s.data.sala.id, texto: "@Vera vai" });
      const turnoVera = post.data.turnos[0]?.id ?? "";
      for (let i = 0; i < 3; i++) await encaminhar(deps, { ...contexto(vera.agenteId, conversaId, turnoVera), para_agente: "Tuca", motivo: "ele conhece o PR" });
      const msgs = await repos.mensagens.listarDaConversa(conversaId);
      const vivos = await repos.turnos.vivosDaConversa(conversaId);
      const orc = (await repos.salas.buscar(s.data.sala.id))?.orcamento;
      // um handoff legítimo depois, do Tuca para a Bia
      const turnoTuca = vivos.find((t) => t.agenteId === tuca.agenteId)?.id ?? "";
      await encaminhar(deps, { ...contexto(tuca.agenteId, conversaId, turnoTuca), para_agente: "Bia", motivo: "ela revisa" });
      const depois = await repos.mensagens.listarDaConversa(conversaId);
      const out = {
        handoffs: msgs.filter((m) => m.kind === "handoff").length,
        turnosTuca: vivos.filter((t) => t.agenteId === tuca.agenteId).length,
        handoffsNaRodada: orc?.handoffsNaRodada,
        tucaParaBia: depois.filter((m) => m.kind === "handoff").length - msgs.filter((m) => m.kind === "handoff").length,
        negacaoTeto: depois.filter((m) => m.kind === "negacao").map((m) => m.texto),
        turnosBia: (await repos.turnos.vivosDaConversa(conversaId)).filter((t) => t.agenteId === bia.agenteId).length,
      };
      expect(out).toMatchObject({ handoffs: 1, turnosTuca: 1, handoffsNaRodada: 1, tucaParaBia: 1, negacaoTeto: [], turnosBia: 1 });
      // Outro motivo no mesmo turno é outro pedido: encaminha como sempre.
      await encaminhar(deps, { ...contexto(vera.agenteId, conversaId, turnoVera), para_agente: "Tuca", motivo: "e também o deploy" });
      expect((await repos.mensagens.listarDaConversa(conversaId)).filter((m) => m.kind === "handoff")).toHaveLength(3);
    });
  });
});
