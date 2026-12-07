import { expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import type { Tx } from "../../src/shared/types.ts";
import { codigoDaTarefa } from "../../src/domain/codigo-tarefa.ts";
import { autoriaPessoa } from "../../src/use-cases/autoria-evento.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { gerirQuadro } from "../../src/use-cases/gerir-quadro.ts";
import { depsSobreTrx, executar, MARLON as DONA } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

async function montar(trx: Tx) {
  const d = depsSobreTrx(trx, DONA);
  await d.repos.preferencias.gravar({ experimentos: { quadro: true } });
  const bot = await agenteComConversa(trx, DONA, { nome: `Demo ${Math.random().toString(36).slice(2, 8)}` });
  const pessoa = (ops: OpQuadro[]) => executar(d, aplicarLoteQuadro, { autor: { tipo: "pessoa" }, anfitriaoId: bot.agenteId, executor: "catcher", ops });
  expect((await pessoa([{ tipo: "criar_quadro" }])).data.ok).toBe(true);
  expect((await pessoa([{ tipo: "renomear_coluna", coluna: "revisao", nome: "Evidência" }])).data.ok).toBe(true);
  const q = (await d.repos.quadros.doAgente(bot.agenteId))!;
  for (const n of [15, 23, 32]) {
    expect((await pessoa([{ tipo: "criar_tarefa", titulo: `Item ${n}`, status: "revisao" }])).data.ok).toBe(true);
  }
  const tarefas = await d.repos.quadros.tarefas(q.id);
  const excluida = tarefas.find((t) => t.titulo === "Item 23")!;
  const codigo = (t: typeof excluida) => codigoDaTarefa(q.prefixo, t);
  // Uma espera com pergunta e outra sem pergunta: as duas continuam na mesma etapa depois da aprovação.
  expect((await pessoa([{ tipo: "mudar_tarefa", tarefa: tarefas[0]!.id, pergunta: "Aprova?" }])).data.ok).toBe(true);
  const texto = `Pode aprovar todas que estao na etapa de evidencias , exceto ${codigo(excluida)} (ainda nao vi a evidencia)`;
  const f = (await d.repos.mensagens.criar({ conversaId: bot.conversaId, autoria: autoriaPessoa(d.escopo), kind: "texto", texto, payload: null, confianca: "confiavel" }))!;
  // Ordem explícita, sem sleeps nem dependência de chamadas caírem em milissegundos distintos.
  await trx`update mensagens set criado_em = clock_timestamp() + interval '1 second' where id = ${f.id}`;
  const turno = (await d.repos.turnos.enfileirar({ executor: "catcher", conversaId: bot.conversaId, agenteId: bot.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: texto, entradaConfianca: "confiavel", modelo: "auto", mensagemOrigemId: f.id }))!;
  const gerir = (acoes: unknown[]) => executar(d, gerirQuadro, { turnoId: turno.id, agenteId: bot.agenteId, conversaId: bot.conversaId, acoes } as never);
  expect((await gerir([])).data).toMatchObject({ ok: true });
  await d.repos.turnos.contaminar(turno.id, Date.now(), "quadro");
  const ops = tarefas.filter((t) => t.id !== excluida.id).map((t) => ({ tipo: "responder", tarefa: codigo(t), pela_fala: true, avancar: false }));
  return { d, bot, q, f, turno, texto, excluida, tarefas, pessoa, gerir, ops };
}

describeIntegracao("aprovação coletiva pelo gerir_quadro real", () => {
  it("leitura do quadro → aprovar etapa exceto uma → respostas literais, sem Feito; retry não duplica", async () => {
    await withRollback(DONA, async (trx) => {
      const m = await montar(trx);
      const antes = await m.d.repos.quadros.tarefa(m.excluida.id);
      const r = await m.gerir(m.ops);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      for (const t of await m.d.repos.quadros.tarefas(m.q.id)) {
        if (t.id === m.excluida.id) expect(t).toEqual(antes);
        else expect(t).toMatchObject({ resposta: m.texto, respostaMensagemId: m.f.id, respostaConversaId: m.bot.conversaId, status: "revisao" });
      }
      const hist = await trx`select * from quadro_tarefa_historico where mensagem_id = ${m.f.id}`;
      expect(hist.length).toBeGreaterThan(0);
      expect((await m.gerir(m.ops)).data).toMatchObject({ ok: false });
      expect(await trx`select * from quadro_tarefa_historico where mensagem_id = ${m.f.id}`).toEqual(hist);
    });
  });
  it("exceção incluída e lote parcial recusam atomicamente antes da primeira resposta", async () => {
    await withRollback(DONA, async (trx) => {
      const m = await montar(trx);
      const antes = await m.d.repos.quadros.tarefas(m.q.id);
      for (const ops of [m.ops.slice(0, 1), [...m.ops, { tipo: "responder", tarefa: m.excluida.id, pela_fala: true }]]) {
        expect((await m.gerir(ops)).data).toMatchObject({ ok: false });
        expect(await m.d.repos.quadros.tarefas(m.q.id)).toEqual(antes);
      }
    });
  });
  it("entrada de tarefa depois da fala invalida a foto, mesmo que o bot não a inclua", async () => {
    await withRollback(DONA, async (trx) => {
      const m = await montar(trx);
      expect((await m.pessoa([{ tipo: "criar_tarefa", titulo: "Chegou depois", status: "revisao" }])).data.ok).toBe(true);
      await trx`update quadros set atualizado_em = (select criado_em + interval '1 second' from mensagens where id = ${m.f.id}) where id = ${m.q.id}`;
      expect((await m.gerir(m.ops)).data).toMatchObject({ ok: false });
      expect((await m.d.repos.quadros.tarefas(m.q.id)).every((t) => t.resposta === null)).toBe(true);
    });
  });
  it("página lida no turno não autoriza a seleção coletiva nem sua exceção", async () => {
    await withRollback(DONA, async (trx) => {
      const m = await montar(trx);
      await m.d.repos.turnos.contaminar(m.turno.id, Date.now(), "outra");
      expect((await m.gerir(m.ops)).data).toMatchObject({ ok: false });
      expect((await m.gerir([{ tipo: "responder", tarefa: m.excluida.id, pela_fala: true }])).data).toMatchObject({ ok: false });
      expect((await m.d.repos.quadros.tarefas(m.q.id)).every((t) => t.resposta === null)).toBe(true);
    });
  });
});
