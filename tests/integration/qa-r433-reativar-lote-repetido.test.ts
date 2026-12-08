import { expect, it } from "vitest";
import type { PlanoTurno } from "../../src/contracts/plano-turno.ts";
import type { Tx } from "../../src/shared/types.ts";
import { pausarTodasAsRotinas } from "../../src/use-cases/pausa-em-lote.ts";
import { reativarLoteRotinasPeloAgente } from "../../src/use-cases/rotinas-do-agente.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa, autoriaPessoa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * QA-361 (r433): `reativar_lote_rotinas` sem `lote_id` pega "a pausa em lote mais recente que ainda tem rotina marcada".
 * Depois de desfazer o lote de hoje, o mais recente passa a ser um lote ANTIGO, que a pessoa deixou pausado de propósito.
 * O modelo repete a mesma chamada no mesmo turno (timeout, retry) e a 2ª religa esse lote antigo, que ninguém pediu.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const ONTEM = Date.parse("2026-12-07T12:00:00Z");
const HOJE = Date.parse("2026-12-08T11:40:00Z");

function plano(): PlanoTurno {
  return {
    tenantId: TENANT_PADRAO, turnoId: "t", conversaId: "c", agenteId: "a", localidade: "local", machineId: "m", executor: "catcher", superficie: "maquina_da_pessoa",
    decididoPor: "regra:montagem-ferramentas", autoria: autoriaPessoa(PESSOA_MARLON), confiancaEntrada: "confiavel", profundidade: 0, catalogo: { ferramentas: [], servidores: [] },
    promptSistema: "", entrada: { texto: "", sessaoCli: null, modelo: "m" }, politicaExecucao: { prazoMs: 1, orcamentoResultadoChars: 8000 }, semprePermitir: [], tokenDeTurno: "tok", expiraEm: HOJE + 60_000,
  };
}

const turnoReal = async (repos: { turnos: { enfileirar: (x: never) => Promise<{ id: string } | null> } }, bot: { agenteId: string; conversaId: string }) => {
  const t = await repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" } as never);
  if (!t) throw new Error("turno");
  return t.id;
};

describeIntegracao("QA-361: reativar_lote_rotinas sem lote_id repetido no turno não religa um lote antigo", () => {
  async function montar(trx: Tx) {
    const bot = await agenteComConversa(trx, MARLON, { nome: "Lia" });
    const ontem = depsSobre(trx, MARLON, { agora: () => ONTEM });
    const hoje = depsSobre(trx, MARLON, { agora: () => HOJE });
    const nova = async (nome: string) => (await hoje.repos.rotinas.criar({ agenteId: bot.agenteId, conversaId: bot.conversaId, cron: "0 9 * * 1-5", fusoIana: "America/Sao_Paulo", instrucao: nome, fonte: "f", entregavel: "e", limitesAprovacao: "l", politicaSemDado: "p", proximaExecucao: HOJE + 3_600_000, estado: "ativa" }))?.id ?? "";
    // Ontem: a pessoa pausou tudo (2 rotinas) e deixou assim, de propósito.
    const velha1 = await nova("velha1");
    const velha2 = await nova("velha2");
    await pausarTodasAsRotinas(ontem.deps, {});
    // Hoje: duas rotinas novas, pausadas de novo com "pausa tudo".
    const nova1 = await nova("nova1");
    const nova2 = await nova("nova2");
    const { data } = await pausarTodasAsRotinas(hoje.deps, {});
    const estado = async () => Object.fromEntries(await Promise.all(Object.entries({ velha1, velha2, nova1, nova2 }).map(async ([n, id]) => [n, (await hoje.repos.rotinas.buscar(id))?.estado])));
    return { deps: hoje.deps, loteHoje: data.lote?.id, estado, novoTurno: () => turnoReal(hoje.repos as never, bot), ctx: { agenteId: bot.agenteId, conversaId: bot.conversaId, turnoId: await turnoReal(hoje.repos as never, bot), plano: plano() } };
  }

  it("a mesma chamada repetida no turno devolve o desfazer de hoje e deixa o lote de ontem pausado", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const r1 = await reativarLoteRotinasPeloAgente(m.deps, { ...m.ctx });
      expect(r1.data).toMatchObject({ lote_id: m.loteHoje, reativadas: 2 });
      const r2 = await reativarLoteRotinasPeloAgente(m.deps, { ...m.ctx });
      expect(r2.data).toMatchObject({ lote_id: m.loteHoje, reativadas: 2 });
      expect(await m.estado()).toEqual({ velha1: "pausada", velha2: "pausada", nova1: "ativa", nova2: "ativa" });
    });
  });

  it("em outro turno, sem lote_id, o pedido segue valendo para o lote mais recente que sobrou", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await reativarLoteRotinasPeloAgente(m.deps, { ...m.ctx });
      const r = await reativarLoteRotinasPeloAgente(m.deps, { ...m.ctx, turnoId: await m.novoTurno() });
      expect(r.data).toMatchObject({ reativadas: 2 });
      expect(await m.estado()).toEqual({ velha1: "ativa", velha2: "ativa", nova1: "ativa", nova2: "ativa" });
    });
  });
});
