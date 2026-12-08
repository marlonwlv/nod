import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { criarTokenTurno } from "../../src/services/token-turno.ts";
import { abrirFrentes, mandarParaFrente } from "../../src/use-cases/frentes.ts";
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
  const dono = await turno();
  const r = await abrirFrentes(deps, { ...ctx(dono), frentes: [{ titulo: "Login no Safari", pedido: "Conserte o login no Safari." }] });
  if (!r.data.ok) throw new Error("abrir");
  const id = r.data.frentes[0]!.trabalho_id;
  const recados = async () => (await base.repos.turnos.doTrabalho(id)).filter((t) => t.entradaTexto?.startsWith("[nod] Recado")).length;
  const copias = async () => (await base.repos.mensagens.listarDaConversa(base.conversaId)).filter((x) => x.payload?.kind === "recado_a_frente").length;
  return { deps, ctx, turno, dono, id, recados, copias, randomUUID };
}

/**
 * QA-365 (r437): mandar_para_frente repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout, ou manda
 * chamadas iguais em paralelo) enfileirava o mesmo recado de novo na frente (outro turno, outro gasto, a frente faz duas
 * vezes) e repetia a linha "Recado para a tarefa" na conversa do dono. A repetição devolve a resposta da primeira.
 */
describeIntegracao("QA-365: mandar_para_frente repetido no mesmo turno entra uma vez", () => {
  it("3 em série + 3 em paralelo com o mesmo texto: 1 recado na frente e 1 cópia na conversa", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const turnoId = await m.turno();
      const input = { ...m.ctx(turnoId), trabalho_id: m.id, texto: "Teste também no iPhone" };
      for (let i = 0; i < 3; i++) expect((await mandarParaFrente(m.deps, input)).data).toMatchObject({ ok: true });
      const ps = await Promise.all([0, 1, 2].map(() => mandarParaFrente(m.deps, input)));
      for (const r of ps) expect(r.data).toMatchObject({ ok: true });
      expect(await m.recados()).toBe(1);
      expect(await m.copias()).toBe(1);
    });
  });

  it("texto diferente no mesmo turno e o mesmo texto em outro turno entram normalmente", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const t1 = await m.turno();
      await mandarParaFrente(m.deps, { ...m.ctx(t1), trabalho_id: m.id, texto: "Teste no iPhone" });
      await mandarParaFrente(m.deps, { ...m.ctx(t1), trabalho_id: m.id, texto: "E no Android" });
      await mandarParaFrente(m.deps, { ...m.ctx(await m.turno()), trabalho_id: m.id, texto: "Teste no iPhone" });
      expect(await m.recados()).toBe(3);
      expect(await m.copias()).toBe(3);
    });
  });
});
