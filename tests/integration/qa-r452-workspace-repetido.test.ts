import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { ResultadoGerirWorkspace } from "../../src/contracts/ferramentas-workspace-time.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import { gerirWorkspace } from "../../src/use-cases/gerir-workspace.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import { mundoWs, pessoaComConta, type MundoWs } from "../helpers/workspaces-mundo.ts";

/**
 * QA-380 (r452): o bot que repete o reenviar_convite no mesmo turno (timeout, chamadas iguais) mandava um e-mail por chamada
 * à pessoa convidada, cada um com token novo: só o último link valia. O mesmo vale para o clique duplo em Reenviar na tela
 * (o serviço é um só). Montagem igual à da paridade tela × chat (paridade-workspace.test.ts).
 */

const SUFIXO = randomUUID().slice(0, 6);
const ENDERECO = `leapy-par-${SUFIXO}`;
const BIA = `bia-${SUFIXO}@empresa-teste.com.br`;

describeIntegracao("QA-380: reenviar_convite repetido não manda outro e-mail nem mata o link anterior", () => {
  /**
   * O mesmo começo dos dois lados: o Leapy do Marlon (dono), a Rafa como membro, um convite aberto para a Bia e o bot
   * Faustino do Marlon, no Leapy, numa conversa com ele. O aviso do Nod troca o escopo da transação de teste (SET LOCAL num
   * savepoint fica): o serviço do chat volta o escopo do turno depois de cada chamada.
   */
  async function montar(trx: Tx, o: { confianca?: "confiavel" | "nao_confiavel" } = {}) {
    const m = mundoWs(trx);
    const marlon = await pessoaComConta(m, "Marlon");
    const rafa = await pessoaComConta(m, "Rafa");
    const criado = await m.w.criar(marlon, { nome: "Leapy", endereco: ENDERECO });
    const escopo = criado.sessao.escopo;
    await m.w.convidar(escopo, { emails: [rafa.email], papel: "membro" });
    const sel = await m.w.seletor(rafa, []);
    const convite = sel.contas[0]?.convites.find((c) => c.tenantId === escopo.tenantId);
    if (!convite) throw new Error("sem convite da Rafa");
    const entrou = await m.w.aceitar(rafa, { conviteId: convite.id });
    const rafaNoLeapy = entrou.sessao.escopo;
    await m.w.convidar(escopo, { emails: [BIA], papel: "admin" });
    const bot = await botNo(trx, escopo, "Faustino", o.confianca ?? "confiavel");
    return { m, escopo, rafaNoLeapy, rafaEmail: rafa.email, marlonEmail: marlon.email, bot, d: chat(trx, m, escopo) };
  }

  async function botNo(trx: Tx, escopo: Escopo, nome: string, confianca: "confiavel" | "nao_confiavel") {
    await vincularEscopo(trx, escopo);
    const bot = await agenteComConversa(trx, escopo, { nome });
    const turno = await depsSobreTrx(trx, escopo).repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: confianca, modelo: "auto" });
    if (!turno) throw new Error("turno");
    return { turnoId: turno.id, agenteId: bot.agenteId, conversaId: bot.conversaId };
  }

  /** Os deps do turno, com o serviço da tela em `services.workspaceDoTime` (volta o escopo do turno depois do aviso do Nod). */
  function chat(trx: Tx, m: MundoWs, escopo: Escopo) {
    const d = depsSobreTrx(trx, escopo);
    const s = m.w;
    const comEscopo = <T,>(p: Promise<T>): Promise<T> => p.finally(() => vincularEscopo(trx, escopo));
    d.services.workspaceDoTime = {
      estado: (e) => comEscopo(s.estado(e)),
      historico: (e) => comEscopo(s.historico(e)),
      convidar: (e, x) => comEscopo(s.convidar(e, x)),
      reenviar: (e, id) => comEscopo(s.reenviar(e, id)),
      cancelar: (e, id, desfazer) => comEscopo(s.cancelar(e, id, desfazer)),
      criarLink: (e, x) => comEscopo(s.criarLink(e, x)),
      desligarLink: (e) => comEscopo(s.desligarLink(e)),
      mudarPapel: (e, alvo, x) => comEscopo(s.mudarPapel(e, alvo, x)),
      ajustar: (e, x) => comEscopo(s.ajustar(e, x)),
    };
    return d;
  }

  it("QA-380: reenviar_convite repetido no mesmo turno manda um e-mail só e o link do primeiro continua valendo", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const caixa = m.m.caixa.mensagens;
      const antes = caixa.length;
      const ctx = { turnoId: m.bot.turnoId, agenteId: m.bot.agenteId, conversaId: m.bot.conversaId };
      const rs: ResultadoGerirWorkspace[] = [];
      for (let i = 0; i < 3; i++) rs.push((await executar(m.d, gerirWorkspace, { ...ctx, acao: "reenviar_convite", convite: BIA })).data as ResultadoGerirWorkspace);
      const emailsBia = caixa.slice(antes).filter((e) => JSON.stringify(e).includes(BIA));
      expect(rs.every((r) => r.ok)).toBe(true);
      expect(emailsBia.length).toBe(1);
    });
  });

  it("QA-380: passado o minuto, reenviar de novo manda outro e-mail (o reenvio de verdade continua)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const caixa = m.m.caixa.mensagens;
      const ctx = { turnoId: m.bot.turnoId, agenteId: m.bot.agenteId, conversaId: m.bot.conversaId };
      const antes = caixa.length;
      await executar(m.d, gerirWorkspace, { ...ctx, acao: "reenviar_convite", convite: BIA });
      await trx`update convites set reenviado_em = clock_timestamp() - interval '2 minutes' where lower(email) = lower(${BIA})`;
      const r = (await executar(m.d, gerirWorkspace, { ...ctx, acao: "reenviar_convite", convite: BIA })).data as ResultadoGerirWorkspace;
      expect(r.ok).toBe(true);
      expect(caixa.slice(antes).filter((e) => JSON.stringify(e).includes(BIA)).length).toBe(2);
    });
  });
});
