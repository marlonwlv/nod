import { expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import { codigoDaTarefa } from "../../src/domain/codigo-tarefa.ts";
import { autoriaPessoa } from "../../src/use-cases/autoria-evento.ts";
import { gerirQuadro } from "../../src/use-cases/gerir-quadro.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { autoriaDoAgente } from "../../src/use-cases/registrar-negacao.ts";
import { decidirExclusaoDeTarefas } from "../../src/use-cases/tarefas-exclusao.ts";
import type { Tx } from "../../src/shared/types.ts";
import { ANA, depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

// Regression: QA do PR #436 (NOD-516) — mutantes que sobreviviam à suíte: os filtros de falasRecentesDaConversa, a
// proveniência e as recusas do juntar_tarefas, o cartão de excluir (lote misturado, tarefa fora da fala, card obsoleto) e
// a instrução sem contexto que não pode mandar pedir o código.
// Found by /qa on 2026-12-02
describeIntegracao("quadro pelo contexto da conversa — QA do PR #436 (NOD-516)", () => {
  async function montar(trx: Tx) {
    const d = depsSobreTrx(trx, MARLON);
    await d.repos.preferencias.gravar({ experimentos: { quadro: true } });
    const sufixo = Math.random().toString(36).slice(2, 7);
    const nomeEng = `EngQa ${sufixo}`;
    const eng = await agenteComConversa(trx, MARLON, { nome: nomeEng });
    const ada = await agenteComConversa(trx, MARLON, { nome: `AdaQa ${sufixo}` });
    const pessoa = (ops: OpQuadro[]) => executar(d, aplicarLoteQuadro, { autor: { tipo: "pessoa" }, anfitriaoId: eng.agenteId, executor: "catcher", ops });
    expect((await pessoa([{ tipo: "criar_quadro" }])).data.ok).toBe(true);
    const quadro = (await d.repos.quadros.doAgente(eng.agenteId))!;
    const criar = async (titulo: string, descricao = "") => {
      const r = await pessoa([{ tipo: "criar_tarefa", titulo, descricao, agente: nomeEng } as OpQuadro]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      const t = (await d.repos.quadros.tarefas(quadro.id)).find((x) => x.titulo === titulo)!;
      return { id: t.id, codigo: codigoDaTarefa(quadro.prefixo, t) };
    };
    const tarefa = async (id: string) => (await d.repos.quadros.tarefas(quadro.id)).find((t) => t.id === id) ?? null;
    const fala = async (texto: string) =>
      (await d.repos.mensagens.criar({ conversaId: ada.conversaId, autoria: autoriaPessoa(d.escopo), kind: "texto", texto, payload: null, confianca: "confiavel" }))!;
    const respostaDaAda = async (texto: string) =>
      (await d.repos.mensagens.criar({ conversaId: ada.conversaId, autoria: autoriaDoAgente(d.escopo, ada.agenteId), kind: "texto", texto, payload: null, confianca: "confiavel" }))!;
    const turno = async (mensagemId: string | null, extra: { entradaConfianca?: "confiavel" | "nao_confiavel"; sobProcuracaoDe?: string } = {}) =>
      (await d.repos.turnos.enfileirar({
        executor: "catcher", conversaId: ada.conversaId, agenteId: ada.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000,
        profundidade: 0 as never, entradaTexto: "fala", entradaConfianca: extra.entradaConfianca ?? "confiavel", modelo: "auto", mensagemOrigemId: mensagemId,
        ...(extra.sobProcuracaoDe ? { sobProcuracaoDe: extra.sobProcuracaoDe } : {}),
      }))!;
    const gerir = (turnoId: string, acoes: unknown[]) => executar(d, gerirQuadro, { turnoId, agenteId: ada.agenteId, conversaId: ada.conversaId, acoes, quadro: nomeEng } as never);
    const lerQuadro = async (turnoId: string) => {
      expect((await gerir(turnoId, [])).data).toMatchObject({ ok: true });
      await d.repos.turnos.contaminar(turnoId, Date.now(), "quadro");
    };
    const propostas = async () => (await trx<{ n: number }[]>`select count(*)::int as n from propostas where kind = 'tarefas_exclusao' and agente_id = ${ada.agenteId}`)[0]!.n;
    return { d, trx, eng, ada, quadro, pessoa, criar, tarefa, fala, respostaDaAda, turno, gerir, lerQuadro, propostas };
  }

  it("falasRecentesDaConversa: só a pessoa dona (sem procuração) e este bot, de turno confiável dela, nesta conversa", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const criar = (conversaId: string, autoria: ReturnType<typeof autoriaPessoa>, texto: string, extra: { turnoId?: string; confianca?: "confiavel" | "nao_confiavel" } = {}) =>
        m.d.repos.mensagens.criar({ conversaId, ...(extra.turnoId ? { turnoId: extra.turnoId } : {}), autoria, kind: "texto", texto, payload: null, confianca: extra.confianca ?? "confiavel" });
      const daPessoa = autoriaPessoa(m.d.escopo);
      const daAda = autoriaDoAgente(m.d.escopo, m.ada.agenteId);
      await criar(m.ada.conversaId, daPessoa, "fala boa");
      await criar(m.ada.conversaId, daAda, "bot bom");
      await criar(m.ada.conversaId, autoriaDoAgente(m.d.escopo, m.eng.agenteId), "X1 outro bot na conversa");
      await criar(m.ada.conversaId, { ...daPessoa, sob_procuracao_de: ANA.pessoaId }, "X2 fala sob procuração");
      await criar(m.ada.conversaId, autoriaPessoa(ANA), "X3 outra pessoa da sala");
      await criar(m.ada.conversaId, daAda, "X5 bot não confiável", { confianca: "nao_confiavel" });
      const naoConfiavel = await m.turno(null, { entradaConfianca: "nao_confiavel" });
      await criar(m.ada.conversaId, daAda, "X6 turno de entrada não confiável", { turnoId: naoConfiavel.id });
      const procuracao = await m.turno(null, { sobProcuracaoDe: ANA.pessoaId });
      await criar(m.ada.conversaId, daAda, "X7 turno sob procuração de outra pessoa", { turnoId: procuracao.id });
      await criar(m.eng.conversaId, daAda, "X8 outra conversa");
      const recentes = await m.d.repos.mensagens.falasRecentesDaConversa(m.ada.conversaId, m.ada.agenteId, 50);
      expect(recentes.map((f) => f.texto)).toEqual(["fala boa", "bot bom"]);
    });
  });

  it("juntar_tarefas: a que entra de fora (ou com comentário de fora) deixa a que fica de fora", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Fica");
      const b = await m.criar("Entra de fora");
      await trx`update quadro_tarefas set de_fora = true where id = ${b.id}`;
      const c = await m.criar("Fica 2");
      const e = await m.criar("Entra com comentário de fora");
      await m.d.repos.quadroComentarios.inserir({ quadroId: m.quadro.id, tarefaId: e.id, autor: { tipo: "pessoa" }, texto: "colado de uma página", deFora: true });
      for (const [fica, entra] of [[a, b], [c, e]] as const) {
        await m.respostaDaAda(`Criei a ${fica.codigo} e a ${entra.codigo}.`);
        const f = await m.fala("junta as duas em uma só");
        const t = await m.turno(f.id);
        await m.lerQuadro(t.id);
        const r = await m.gerir(t.id, [{ tipo: "juntar_tarefas", tarefa: fica.codigo, juntar: [entra.codigo], pela_fala: true }]);
        expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
        expect((await m.tarefa(fica.id))!.deFora).toBe(true);
      }
    });
  });

  it("juntar_tarefas: sem pela_fala num turno que leu o quadro, ou com uma já cancelada → recusa, nada muda", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Alvo A");
      const b = await m.criar("Alvo B");
      const z = await m.criar("Já cancelada");
      expect((await m.pessoa([{ tipo: "mudar_tarefa", tarefa: z.id, status: "cancelado" } as OpQuadro])).data).toMatchObject({ ok: true });
      await m.respostaDaAda(`Criei a ${a.codigo} e a ${b.codigo}; a ${z.codigo} está cancelada.`);
      const f = await m.fala("junta as duas em uma só");
      const t = await m.turno(f.id);
      await m.lerQuadro(t.id);
      expect((await m.gerir(t.id, [{ tipo: "juntar_tarefas", tarefa: a.codigo, juntar: [b.codigo] }])).data).toMatchObject({ ok: false });
      // Turno limpo (controle total): mesmo assim não junta a que já está cancelada.
      const f2 = await m.fala(`junta a ${z.codigo} na ${a.codigo}`);
      const t2 = await m.turno(f2.id);
      expect((await m.gerir(t2.id, [{ tipo: "juntar_tarefas", tarefa: a.codigo, juntar: [z.codigo] }])).data).toMatchObject({ ok: false });
      expect((await m.tarefa(a.id))!.descricao).toBe("");
      expect((await m.tarefa(b.id))!.status).not.toBe("cancelado");
    });
  });

  it("excluir pela conversa: misturado com outro passo, ou de tarefa que a fala não aponta → recusa, sem cartão", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Citada");
      const b = await m.criar("Fora da fala");
      await m.respostaDaAda(`Abri a ${a.codigo}.`);
      // Turno limpo: excluir junto com outro passo não vira cartão (o outro passo se perderia).
      const f1 = await m.fala(`exclui a ${a.codigo} e move a ${b.codigo} para A fazer`);
      const t1 = await m.turno(f1.id);
      const r1 = await m.gerir(t1.id, [{ tipo: "mudar_tarefa", tarefa: a.codigo, excluir: true }, { tipo: "mudar_tarefa", tarefa: b.codigo, status: "afazer" }]);
      expect(r1.data).toMatchObject({ ok: false });
      expect(await m.propostas()).toBe(0);
      // Depois de ler o quadro, "exclui essa" aponta a citada: a outra tarefa não vira cartão.
      const f2 = await m.fala("exclui essa");
      const t2 = await m.turno(f2.id);
      await m.lerQuadro(t2.id);
      const r2 = await m.gerir(t2.id, [{ tipo: "mudar_tarefa", tarefa: b.codigo, excluir: true }]);
      expect(r2.data).toMatchObject({ ok: false });
      expect(await m.propostas()).toBe(0);
      expect(await m.tarefa(a.id)).not.toBeNull();
      expect(await m.tarefa(b.id)).not.toBeNull();
    });
  });

  it("cartão de excluir: a tarefa mudou depois do pedido → o clique não exclui", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Muda depois");
      const f = await m.fala(`exclui a ${a.codigo}`);
      const t = await m.turno(f.id);
      const r = await m.gerir(t.id, [{ tipo: "mudar_tarefa", tarefa: a.codigo, excluir: true }]);
      const propostaId = (r.data as { proposta_id?: string }).proposta_id;
      expect(propostaId, JSON.stringify(r.data)).toBeTruthy();
      await trx`update quadro_tarefas set mudado_em = mudado_em + interval '1 second' where id = ${a.id}`;
      const dec = await executar(m.d, decidirExclusaoDeTarefas, { decisaoId: propostaId!, recusar: false, executor: "catcher" });
      expect(dec.data).toMatchObject({ aplicado: false, obsoleta: true });
      expect(await m.tarefa(a.id)).not.toBeNull();
    });
  });

  it("depois de ler uma página, a recusa sem contexto pergunta com as opções, nunca manda pedir o código", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Alvo");
      await m.respostaDaAda(`Abri a ${a.codigo}.`);
      const f = await m.fala("cancela essa");
      const t = await m.turno(f.id);
      await m.d.repos.turnos.contaminar(t.id, Date.now(), "outra");
      const r = await m.gerir(t.id, [{ tipo: "mudar_tarefa", tarefa: a.codigo, status: "cancelado", motivo: "x", pela_fala: true }]);
      const data = r.data as { ok: boolean; instrucao: string; para_pessoa?: string };
      expect(data.ok).toBe(false);
      expect(data.instrucao).toContain("pedir_a_pessoa");
      expect(`${data.instrucao} ${data.para_pessoa ?? ""}`).not.toMatch(/citando o c[oó]digo|me peça aqui/i);
      expect((await m.tarefa(a.id))!.status).not.toBe("cancelado");
    });
  });
});
