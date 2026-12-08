import { expect, it } from "vitest";
import type { CapacidadeConector } from "../../src/contracts/conector.ts";
import { gerirAcessos } from "../../src/use-cases/gerir-acessos.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

const cap = (nome: string, readOnlyHint: boolean): CapacidadeConector => ({ nome, descricao: nome.toLowerCase(), schema: { type: "object" }, readOnlyHint });
const CATALOGO = [cap("GMAIL_FETCH_EMAILS", true), cap("GMAIL_LIST_LABELS", true), cap("GMAIL_SEND_EMAIL", false)];
const AGORA = Date.parse("2026-11-19T18:00:00-03:00");
const conjunto = async (d: Deps, agenteId: string, conectorId: string) =>
  (await d.repos.concessoes.doAgente(agenteId)).filter((c) => c.conectorId === conectorId).map((c) => c.capacidade).sort();

async function cenario(trx: Parameters<Parameters<typeof withRollback>[1]>[0]) {
  const d = depsSobreTrx(trx, MARLON, { relogio: () => AGORA });
  const suf = Math.random().toString(36).slice(2, 7);
  const app = await d.repos.conectores.criar({ nome: `Gmail ${suf}`, slug: `gmail-${suf}`, transporte: "http", url: "https://example.com/mcp", declaracao: "nao-toca" });
  if (!app) throw new Error("conector");
  await d.repos.conectores.registrarSonda(app.id, { ok: true, catalogo: CATALOGO, agora: AGORA });
  const ana = await agenteComConversa(trx, MARLON, { nome: `Ana ${suf}` });
  const ator = await agenteComConversa(trx, MARLON, { nome: `Ator ${suf}` });
  for (const b of [ana, ator]) await d.repos.agentes.atualizarPerfil(b.agenteId, { confirmado: true, descricao: "faz" });
  await d.repos.agentes.definirModoAprovacao(ator.agenteId, "automatico");
  const turno = async () => {
    const t = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: ator.conversaId, agenteId: ator.agenteId, origem: "conversa", prazoEm: AGORA + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" });
    return t!.id;
  };
  const chat = async (turnoId: string, args: Record<string, unknown>) =>
    (await executar(d, gerirAcessos, { turnoId, ...ator, ...args } as never)).data as Record<string, unknown>;
  const recibos = async () => (await trx<{ texto: string }[]>`select texto from mensagens where conversa_id = ${ator.conversaId} and assunto = 'acessos.mudados'`).map((m) => m.texto);
  return { d, app, ana, ator, chat, turno, recibos };
}

/**
 * QA-366 (r438): gerir_acessos repetido NO MESMO TURNO no modo automático (o modelo chama de novo depois de um timeout,
 * ou em paralelo). O lote repetido respondia "Nada mudou: já estavam com Ler", sem lote_id (o bot conta que nada mudou
 * e perde o Desfazer), e o desfazer repetido respondia entrada_invalida "lote já desfeito" (o bot conta que falhou).
 * A repetição devolve a resposta da primeira; o mesmo pedido em outro turno roda como sempre.
 */
describeIntegracao("QA-366: gerir_acessos repetido no mesmo turno devolve a resposta da primeira", () => {
  it("lote repetido no mesmo turno devolve o mesmo lote_id e um recibo só", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await cenario(trx);
      const t = await m.turno();
      const args = { acao: "lote", app: m.app.nome, bots: [m.ana.agenteId], nivel: "leitura", resumo: "Ana com Ler" };
      const [r1, r2] = [await m.chat(t, args), await m.chat(t, args)];
      expect(r1).toMatchObject({ ok: true, esperando: false });
      expect(typeof r1.lote_id).toBe("string");
      expect(r2).toMatchObject({ ...r1, instrucao: expect.stringContaining(String(r1.instrucao)) });
      expect(await m.recibos()).toHaveLength(1);
      expect(await conjunto(m.d, m.ana.agenteId, m.app.id)).toHaveLength(2);
    });
  });

  it("desfazer repetido no mesmo turno não responde que falhou", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await cenario(trx);
      const r1 = await m.chat(await m.turno(), { acao: "lote", app: m.app.nome, bots: [m.ana.agenteId], nivel: "leitura", resumo: "Ana com Ler" });
      const t = await m.turno();
      const args = { acao: "desfazer", lote_id: r1.lote_id, resumo: "Desfazer" };
      const d1 = await m.chat(t, args);
      const d2 = await m.chat(t, args);
      expect(d1).toMatchObject({ ok: true });
      expect(d2).toMatchObject({ ...d1, instrucao: expect.stringContaining(String(d1.instrucao)) });
      expect(await conjunto(m.d, m.ana.agenteId, m.app.id)).toEqual([]);
      // Em outro turno, desfazer de novo segue recusado.
      const outro = await m.chat(await m.turno(), args);
      expect(outro).toMatchObject({ ok: false });
    });
  });

  it("lote igual em outro turno roda de novo (não vira repetição)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await cenario(trx);
      const args = { acao: "lote", app: m.app.nome, bots: [m.ana.agenteId], nivel: "leitura", resumo: "Ana com Ler" };
      await m.chat(await m.turno(), args);
      const r = await m.chat(await m.turno(), args);
      expect(r).toMatchObject({ ok: true, lote_id: null });
      expect(String(r.feito)).toContain("Nada mudou");
    });
  });
});
