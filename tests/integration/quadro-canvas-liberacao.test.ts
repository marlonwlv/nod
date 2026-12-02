import { afterEach, expect, it } from "vitest";
import { vincularEscopo } from "../../src/db/tx.ts";
import { lerLiberacaoQuadros, lerLiberacaoQuadrosN, QUADROS_PARA_TODOS } from "../../src/domain/flag-quadros.ts";
import { configurarLiberacaoQuadros, configurarLiberacaoQuadrosN } from "../../src/repositories/raio-x.repo.ts";
import { publicar } from "../../src/use-cases/canvas.ts";
import { listarPaginas } from "../../src/use-cases/apps-do-bot.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { depsSobreTrx, MARLON as PESSOA_A, ANA as PESSOA_B } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

describeIntegracao("XUM-31: quadro e Canvas disponíveis sem allowlist, com isolamento", () => {
  afterEach(() => {
    configurarLiberacaoQuadros(QUADROS_PARA_TODOS);
    configurarLiberacaoQuadrosN(QUADROS_PARA_TODOS);
  });

  it("pessoa comum ativa Quadro, cria dois quadros e publica Canvas; outra pessoa não lê nem altera seus dados", async () => {
    const env = { NODE_ENV: "production", NOD_ADMINS: "admin@exemplo.com", NOD_QUADROS_PESSOAS: "piloto@exemplo.com" };
    configurarLiberacaoQuadros(lerLiberacaoQuadros(env));
    configurarLiberacaoQuadrosN(lerLiberacaoQuadrosN(env));
    await withRollback(PESSOA_A, async (trx) => {
      const a = depsSobreTrx(trx, PESSOA_A);
      const bot = await agenteComConversa(trx, PESSOA_A, { nome: "Bot de teste" });
      expect((await a.repos.preferencias.buscar()).quadroLiberado).toBe(true);
      expect((await a.repos.preferencias.gravar({ experimentos: { quadro: true } })).experimentos?.quadro).toBe(true);
      const criar = (nome?: string) => aplicarLoteQuadro(a, { autor: { tipo: "pessoa" }, anfitriaoId: bot.agenteId, executor: "catcher", ops: [{ tipo: "criar_quadro", meta: null, prazo: null, ...(nome ? { nome } : {}) }] });
      expect((await criar()).data).toMatchObject({ ok: true });
      expect((await criar("Segundo")).data).toMatchObject({ ok: true });
      const quadro = (await a.repos.quadros.doAgente(bot.agenteId))!;
      expect(await a.repos.canvas.nivelDe(bot.agenteId)).toBeNull();
      await a.repos.canvas.instalar();
      await a.repos.canvas.definirNivel(bot.agenteId, "criar_publicar");
      const c = await publicar(a, { agenteId: bot.agenteId, bruto: { titulo: "Privado", issue: "TEST-31", jornadas: [{ titulo: "Entrada", telas: [{ id: "J1-1", html: "<p>Conteúdo privado</p>" }] }] }, origemUrl: null, confianca: "confiavel" });
      expect(c).toMatchObject({ ok: true });
      const canvas = (await a.repos.canvas.porIssue(bot.agenteId, "TEST-31"))!;
      expect(await listarPaginas(a, { agenteId: bot.agenteId })).toMatchObject({ ok: true, paginas: { temCanvas: true, temTarefas: true } });

      await vincularEscopo(trx, PESSOA_B);
      const b = depsSobreTrx(trx, PESSOA_B);
      expect((await b.repos.preferencias.buscar()).quadroLiberado).toBe(true);
      await b.repos.preferencias.gravar({ experimentos: { quadro: true } });
      expect(await b.repos.quadros.buscar(quadro.id)).toBeNull();
      expect(await b.repos.canvas.buscar(canvas.id)).toBeNull();
      expect(await b.repos.canvas.nivelDe(bot.agenteId)).toBeNull();
      expect(await b.repos.canvas.subirVersao(canvas.id, { titulo: "Invadido", origemUrl: null })).toBeNull();
      expect((await aplicarLoteQuadro(b, { autor: { tipo: "pessoa" }, anfitriaoId: bot.agenteId, quadro: quadro.id, executor: "catcher", ops: [{ tipo: "criar_tarefa", titulo: "Invadida" }] })).data).toMatchObject({ ok: false });
      await vincularEscopo(trx, PESSOA_A);
      expect((await a.repos.canvas.buscar(canvas.id))?.titulo).toBe("Privado");
      expect(await a.repos.quadros.tarefas(quadro.id)).toEqual([]);
    });
  });
});
