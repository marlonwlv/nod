import { afterEach, expect, it } from "vitest";
import { lerLiberacaoQuadros, lerLiberacaoQuadrosN, QUADROS_PARA_TODOS } from "../../src/domain/flag-quadros.ts";
import { configurarLiberacaoQuadros, configurarLiberacaoQuadrosN } from "../../src/repositories/raio-x.repo.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

const escopo = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };

describeIntegracao("XUM-31: liberação geral sem ampliar permissões", () => {
  afterEach(() => {
    configurarLiberacaoQuadros(QUADROS_PARA_TODOS);
    configurarLiberacaoQuadrosN(QUADROS_PARA_TODOS);
  });

  for (const existente of [false, true]) it(`conta ${existente ? "existente" : "nova"} fora das listas ativa e usa quadros e Canvas`, async () => {
    await withRollback(escopo, async (trx) => {
      const { repos, agenteId } = await agenteComConversa(trx, escopo);
      if (existente) await repos.preferencias.gravar({ experimentos: { quadro: false } });
      const env = { NODE_ENV: "production", NOD_ADMINS: "admin@exemplo.com", NOD_QUADROS_PESSOAS: "piloto@exemplo.com" };
      configurarLiberacaoQuadros(lerLiberacaoQuadros(env));
      configurarLiberacaoQuadrosN(lerLiberacaoQuadrosN(env));
      expect((await repos.preferencias.buscar()).quadroLiberado).toBe(true);
      expect((await repos.preferencias.gravar({ experimentos: { quadro: true } })).experimentos?.quadro).toBe(true);
      expect(await repos.preferencias.quadrosNLiberado()).toBe(true);
      const { deps } = depsSobre(trx, escopo);
      for (const nome of ["Primeiro", "Segundo"]) {
        const r = await aplicarLoteQuadro(deps, { autor: { tipo: "pessoa" }, anfitriaoId: agenteId, executor: "catcher", ops: [{ tipo: "criar_quadro", nome, meta: null, prazo: null }] });
        expect(r.data).toMatchObject({ ok: true });
      }
      expect(await repos.quadros.vinculadosAo(agenteId)).toHaveLength(2);
      expect(await repos.canvas.nivelDe(agenteId)).toBeNull();
      await repos.canvas.instalar();
      await repos.canvas.definirNivel(agenteId, "ver_comentar");
      expect(await repos.canvas.nivelDe(agenteId)).toBe("ver_comentar");
      await repos.canvas.definirNivel(agenteId, null);
      expect(await repos.canvas.nivelDe(agenteId)).toBeNull();
      expect((await repos.preferencias.gravar({ experimentos: { quadro: false } })).experimentos?.quadro).toBe(false);
    });
  });
});
