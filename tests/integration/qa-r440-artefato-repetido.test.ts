import { expect, it } from "vitest";
import { publicarArtefato } from "../../src/use-cases/artefatos.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

type Trx = Parameters<Parameters<typeof withRollback>[1]>[0];
const HTML = '<ul><li><label><input type="checkbox" data-id="a"> Responder o Jonas</label></li></ul>';

async function cenario(trx: Trx) {
  const { repos, agenteId, conversaId } = await agenteComConversa(trx, MARLON, { nome: "Ada" });
  const deps = depsSobreTrx(trx, MARLON);
  const turno = async () => {
    const t = await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 60_000, profundidade: 0, entradaTexto: "minha checklist", entradaConfianca: "confiavel", modelo: "m" });
    if (!t) throw new Error("turno não criado");
    return t.id;
  };
  const publicar = (turnoId: string, html = HTML, artefatoId?: string) => executar(deps, publicarArtefato, { turnoId, agenteId, conversaId, titulo: "Checklist", html, ...(artefatoId ? { artefato_id: artefatoId } : {}) });
  const artefatos = async () => (await trx<{ n: number }[]>`select count(*)::int as n from artefatos where conversa_id = ${conversaId}`)[0]!.n;
  const versoes = async (id: string) => (await trx<{ n: number }[]>`select count(*)::int as n from artefato_versoes where artefato_id = ${id}`)[0]!.n;
  const cartoes = async () => (await repos.mensagens.listarDaConversa(conversaId)).filter((m) => m.kind === "artefato").length;
  return { turno, publicar, artefatos, versoes, cartoes };
}

/**
 * QA-368 (r440): publicar_artefato repetido NO MESMO TURNO (o modelo chama de novo depois de um timeout, ou manda chamadas
 * iguais em paralelo) criava outro artefato com outro cartão na conversa — a pessoa marcava num e o bot lia o outro. Com
 * artefato_id, cada repetição virava uma versão nova idêntica. A repetição devolve a resposta da primeira.
 */
describeIntegracao("QA-368: publicar_artefato repetido no mesmo turno publica uma vez", () => {
  it("3 em série + 3 em paralelo sem artefato_id: 1 artefato, 1 cartão, mesmo id", async () => {
    await withRollback(MARLON, async (trx) => {
      const c = await cenario(trx);
      const t = await c.turno();
      const rs = [];
      for (let i = 0; i < 3; i++) rs.push(await c.publicar(t));
      rs.push(...(await Promise.all([0, 1, 2].map(() => c.publicar(t)))));
      const ids = new Set(rs.map((r) => ("artefato_id" in r.data ? r.data.artefato_id : r.data.erro)));
      expect(ids.size).toBe(1);
      expect(await c.artefatos()).toBe(1);
      expect(await c.cartoes()).toBe(1);
    });
  });

  it("nova versão repetida no mesmo turno vira uma versão só; HTML diferente e outro turno seguem publicando", async () => {
    await withRollback(MARLON, async (trx) => {
      const c = await cenario(trx);
      const v1 = await c.publicar(await c.turno());
      if (!("artefato_id" in v1.data)) throw new Error("v1");
      const id = v1.data.artefato_id;
      const t2 = await c.turno();
      const a = await c.publicar(t2, `${HTML}<p>v2</p>`, id);
      const b = await c.publicar(t2, `${HTML}<p>v2</p>`, id);
      expect(a.data).toEqual(b.data);
      expect(await c.versoes(id)).toBe(2);
      await c.publicar(t2, `${HTML}<p>v3</p>`, id);
      expect(await c.versoes(id)).toBe(3);
      await c.publicar(await c.turno());
      expect(await c.artefatos()).toBe(2);
      expect(await c.cartoes()).toBe(4);
    });
  });
});
