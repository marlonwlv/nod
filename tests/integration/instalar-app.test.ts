import { expect, it } from "vitest";
import type { PaginasDto } from "../../src/contracts/apps.ts";
import { EXECUTORES_APPS, permitirAppPelaTela, verPaginas, verTelaDoApp } from "../../src/use-cases/acoes/apps.ts";
import { concluirInstalarApp, conferirInstalarApp } from "../../src/use-cases/instalar-app.ts";
import { editarApp } from "../../src/use-cases/apps-do-bot.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { depsSobreTrx, esperarErro, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import type { Tx } from "../../src/shared/types.ts";

/**
 * ADA-351 (ADR-164, passo 1 do estudo dos mods): instalar um app de terceiro de um repositório pelo chat. A fase 1 confere,
 * a fase 2 abre o card Instalar (o card 'app' com o pacote); o Instalar cria a página html sem permissão nenhuma; a tela
 * sai só pela rota dela; a faixa dá só o que o pacote pede; o app instalado não vira app de retrato.
 */
const inbox = {
  formato: 1, tipo: "app", slug: "marlonwlv/inbox", nome: "Inbox", descricao: "As pendências.", autor: { nome: "Marlon" }, versao: "1.0.0", nodMinimo: "1.0.0-rc.1", preco: { modelo: "gratis" },
  permissoes: [{ id: "conversa.ler", motivo: "Listar." }, { id: "conversa.escrever", motivo: "Responder." }], apps_conectados: [], ferramentas: [],
  telas: [{ id: "principal", titulo: "Inbox", html: "<p>inbox</p>" }],
};

describeIntegracao("instalar app de terceiro (ADA-351)", () => {
  async function montar(trx: Tx) {
    const d = depsSobreTrx(trx, MARLON);
    await d.repos.preferencias.gravar({ experimentos: { quadro: true } });
    const bot = await agenteComConversa(trx, MARLON, { nome: `Ada ${Math.random().toString(36).slice(2, 7)}` });
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "instala o app marlonwlv/nod-app-inbox", entradaConfianca: "confiavel", modelo: "auto" });
    return { d, bot, ctx: { turnoId: t!.id, agenteId: bot.agenteId, conversaId: bot.conversaId } };
  }
  const paginas = async (d: Deps, agenteId: string): Promise<PaginasDto> => (await executar(d, verPaginas, { agenteId })).data.paginas;

  it("do repo ao card, do card à página; a tela, a faixa e o turno sujo", async () => {
    await withRollback(MARLON, async (trx) => {
      const { d, bot, ctx } = await montar(trx);
      const f1 = await conferirInstalarApp(d, { ...ctx, op: "instalar", repo: "https://github.com/marlonwlv/nod-app-inbox" });
      expect(f1).toEqual({ url: "https://raw.githubusercontent.com/marlonwlv/nod-app-inbox/HEAD/nod-pacote.json", repo: "marlonwlv/nod-app-inbox" });
      const f2 = await concluirInstalarApp(d, { ...ctx, op: "instalar", repo: "marlonwlv/nod-app-inbox" }, "marlonwlv/nod-app-inbox", { ok: true, bruto: inbox, versaoNod: "1.0.0-rc.17" });
      if (!f2.data.ok || !f2.data.proposta_id) throw new Error(JSON.stringify(f2.data));
      expect(f2.data.instrucao).toContain("Instalar / Agora não");
      expect(await d.repos.turnos.contaminado(ctx.turnoId)).toBe(true);
      const proposta = await d.repos.propostas.buscar(f2.data.proposta_id);
      expect(proposta?.payload).toMatchObject({ kind: "app", fonte: "pacote", forma: "html", pacote: { slug: "marlonwlv/inbox", hash: expect.stringMatching(/^[0-9a-f]{64}$/) } });
      expect((await paginas(d, bot.agenteId)).apps).toEqual([]);

      const r = await executar(d, EXECUTORES_APPS["paginas.criar_app"], { decisaoId: f2.data.proposta_id, recusar: false });
      expect(r.data.criado).toMatchObject({ nome: "Inbox", fonte: "pacote", forma: "html", estado: "pronto", pacote: { slug: "marlonwlv/inbox", repo: "marlonwlv/nod-app-inbox", dadas: [] } });
      const appId = r.data.criado!.id;
      // O card decidido não carrega mais o pacote inteiro.
      expect((await d.repos.propostas.buscar(f2.data.proposta_id))?.payload).toMatchObject({ pacote: { conteudo: {} }, appId });
      // A leitura das páginas não traz o HTML; a rota da tela traz.
      expect(JSON.stringify(await paginas(d, bot.agenteId))).not.toContain("<p>inbox</p>");
      const tela = await executar(d, verTelaDoApp, { agenteId: bot.agenteId, app: appId });
      expect(tela.data.tela).toMatchObject({ appId, html: "<p>inbox</p>", titulo: "Inbox" });

      const p = await executar(d, permitirAppPelaTela, { agenteId: bot.agenteId, app: appId, permitir: ["conversa.escrever"] });
      expect(p.data.app.pacote?.dadas).toEqual(["conversa.escrever", "conversa.ler"]);
      await esperarErro(() => executar(d, permitirAppPelaTela, { agenteId: bot.agenteId, app: appId, permitir: ["arquivos.ler"] }), "entrada_invalida");
      const sem = await executar(d, permitirAppPelaTela, { agenteId: bot.agenteId, app: appId, revogar: true });
      expect(sem.data.app.pacote?.dadas).toEqual([]);

      // O app instalado só muda de nome e ícone.
      const e = await editarApp(d, { agenteId: bot.agenteId, autor: { tipo: "pessoa" }, app: appId, forma: "lista" });
      expect(e.data).toMatchObject({ ok: false, erro: "entrada_invalida" });
      const n = await editarApp(d, { agenteId: bot.agenteId, autor: { tipo: "pessoa" }, app: appId, nome: "Pendências" });
      expect(n.data).toMatchObject({ ok: true, app: { nome: "Pendências", forma: "html" } });
    });
  });

  it("recusas: repo inválido, pacote inválido, busca que falhou, e o Agora não", async () => {
    await withRollback(MARLON, async (trx) => {
      const { d, ctx } = await montar(trx);
      expect(await conferirInstalarApp(d, { ...ctx, op: "instalar", repo: "https://gitlab.com/a/b" })).toMatchObject({ data: { ok: false, erro: "entrada_invalida" } });
      expect((await concluirInstalarApp(d, { ...ctx, op: "instalar" }, "a/b", { ok: false, erro: "não achei" })).data).toMatchObject({ ok: false });
      expect((await concluirInstalarApp(d, { ...ctx, op: "instalar" }, "a/b", { ok: true, bruto: { ...inbox, tipo: "bot" }, versaoNod: "1.0.0" })).data).toMatchObject({ ok: false });
      const f2 = await concluirInstalarApp(d, { ...ctx, op: "instalar" }, "a/b", { ok: true, bruto: inbox, versaoNod: "1.0.0" });
      if (!f2.data.ok || !f2.data.proposta_id) throw new Error(JSON.stringify(f2.data));
      const r = await executar(d, EXECUTORES_APPS["paginas.criar_app"], { decisaoId: f2.data.proposta_id, recusar: true });
      expect(r.data.criado).toBeNull();
      expect((await paginas(d, ctx.agenteId)).apps).toEqual([]);
    });
  });
});
