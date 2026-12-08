import { expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import { codigoDaTarefa } from "../../src/domain/codigo-tarefa.ts";
import { autoriaPessoa } from "../../src/use-cases/autoria-evento.ts";
import { enviarMensagem } from "../../src/use-cases/enviar-mensagem.ts";
import { gerirQuadro } from "../../src/use-cases/gerir-quadro.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { autoriaDoAgente } from "../../src/use-cases/registrar-negacao.ts";
import type { Tx } from "../../src/shared/types.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * XUM-24 (o print de 02/12): o Marlon respondeu (o "Responder" da barra) à mensagem "Gravei o vídeo de antes e depois da
 * [XUM-16](nod-tarefa:…)" só com "Aprovado". O gerir_quadro recusou ("a fala da pessoa não cita XUM-16 e XUM-16 não está na
 * conversa recente") e, com a XUM-16 na conversa, escolheu a XUM-23 ("a última citada"). Agora a mensagem respondida é o
 * alvo, antes da última citada; a de outra conversa, de outro bot ou de um turno que leu uma página não vale.
 */
describeIntegracao("quadro pela mensagem respondida (XUM-24)", () => {
  async function montar(trx: Tx) {
    const d = depsSobreTrx(trx, MARLON);
    await d.repos.preferencias.gravar({ experimentos: { quadro: true } });
    const sufixo = Math.random().toString(36).slice(2, 7);
    const nomeXum = `XumResp ${sufixo}`;
    const nomeOutro = `OutroResp ${sufixo}`;
    const xum = await agenteComConversa(trx, MARLON, { nome: nomeXum });
    const outro = await agenteComConversa(trx, MARLON, { nome: nomeOutro });
    const pessoa = (ops: OpQuadro[]) => executar(d, aplicarLoteQuadro, { autor: { tipo: "pessoa" }, anfitriaoId: xum.agenteId, executor: "catcher", ops });
    expect((await pessoa([{ tipo: "criar_quadro" }])).data.ok).toBe(true);
    const quadro = (await d.repos.quadros.doAgente(xum.agenteId))!;
    const criar = async (titulo: string, status = "revisao", agente: string | null = nomeXum) => {
      const r = await pessoa([{ tipo: "criar_tarefa", titulo, ...(agente ? { agente } : {}), status } as OpQuadro]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      const t = (await d.repos.quadros.tarefas(quadro.id)).find((x) => x.titulo === titulo)!;
      return { id: t.id, codigo: codigoDaTarefa(quadro.prefixo, t) };
    };
    const tarefa = async (id: string) => (await d.repos.quadros.tarefas(quadro.id)).find((t) => t.id === id) ?? null;
    const link = (c: { id: string; codigo: string }) => `[${c.codigo}](nod-tarefa:${xum.agenteId}:${c.id})`;
    /** A fala do bot na conversa (o que a pessoa viu), opcionalmente presa a um turno. */
    const doBot = async (texto: string, opcoes: { agenteId?: string; conversaId?: string; turnoId?: string } = {}) =>
      (await d.repos.mensagens.criar({ conversaId: opcoes.conversaId ?? xum.conversaId, ...(opcoes.turnoId ? { turnoId: opcoes.turnoId } : {}), autoria: autoriaDoAgente(d.escopo, opcoes.agenteId ?? xum.agenteId), kind: "texto", texto, payload: null, confianca: "confiavel" }))!;
    /** A fala da pessoa; com `respondeA`, o payload do "Responder" (forjado direto no banco, sem o filtro do enviar). */
    const fala = async (texto: string, respondeA?: string) =>
      (await d.repos.mensagens.criar({ conversaId: xum.conversaId, autoria: autoriaPessoa(d.escopo), kind: "texto", texto, confianca: "confiavel", payload: respondeA ? { kind: "resposta_a_fala", respondeA: { mensagemId: respondeA, trecho: "…" } } : null }))!;
    const turno = async (mensagemId: string) =>
      (await d.repos.turnos.enfileirar({
        executor: "catcher", conversaId: xum.conversaId, agenteId: xum.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000,
        profundidade: 0 as never, entradaTexto: "fala", entradaConfianca: "confiavel", modelo: "auto", mensagemOrigemId: mensagemId,
      }))!;
    const gerir = (turnoId: string, acoes: unknown[]) => executar(d, gerirQuadro, { turnoId, agenteId: xum.agenteId, conversaId: xum.conversaId, acoes, quadro: nomeXum } as never);
    /** O caso do print: o bot leu o próprio quadro no turno (contaminação "quadro"), então o passo precisa de pela_fala. */
    const lerQuadro = async (turnoId: string) => {
      expect((await gerir(turnoId, [])).data).toMatchObject({ ok: true });
      await d.repos.turnos.contaminar(turnoId, Date.now(), "quadro");
    };
    return { d, trx, xum, outro, nomeOutro, quadro, criar, tarefa, link, doBot, fala, turno, gerir, lerQuadro };
  }

  it("(a) reply \"Aprovado\" à mensagem da XUM-16, com a XUM-23 citada depois → move a XUM-16, de primeira", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const x16 = await m.criar("Login expira no celular");
      const x23 = await m.criar("Navegador perde a página");
      const video = await m.doBot(`Gravei o vídeo de antes e depois da ${m.link(x16)} e ele está no card. Falta só você aprovar.`);
      for (let i = 0; i < 9; i++) await m.doBot(`Outra coisa ${i}.`); // a XUM-16 sai da janela das 8 falas
      await m.doBot(`Criei o card ${m.link(x23)}, com prioridade alta.`);
      const f = await m.fala("Aprovado", video.id);
      const t = await m.turno(f.id);
      await m.lerQuadro(t.id);
      // O bot erra o alvo (a última citada): a recusa aponta a XUM-16, sem pedir o código.
      const errado = await m.gerir(t.id, [{ tipo: "mudar_tarefa", tarefa: x23.codigo, status: "feito", pela_fala: true }]);
      expect(errado.data).toMatchObject({ ok: false });
      expect(JSON.stringify(errado.data)).toContain(`o alvo é ${x16.codigo}`);
      expect((await m.tarefa(x23.id))!.status).toBe("revisao");
      const r = await m.gerir(t.id, [{ tipo: "mudar_tarefa", tarefa: x16.codigo, status: "feito", pela_fala: true }]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      expect((await m.tarefa(x16.id))!.status).toBe("feito");
      expect((await m.tarefa(x23.id))!.status).toBe("revisao");
    });
  });

  it("(a') pelo enviarMensagem de verdade: a entrada do turno diz que a fala responde à mensagem que cita a XUM-16", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const x16 = await m.criar("Login expira no celular");
      const video = await m.doBot(`${"Texto comprido que empurra o código para fora do trecho de 120 letras do rótulo da citação. ".repeat(2)}Agora a ${m.link(x16)}.`);
      await executar(m.d, enviarMensagem, { conversaId: m.xum.conversaId, texto: "Aprovado", respondeA: video.id } as never);
      const [t] = await trx<{ entrada_texto: string; mensagem_origem_id: string }[]>`select entrada_texto, mensagem_origem_id from turnos where conversa_id = ${m.xum.conversaId} order by criado_em desc limit 1`;
      expect(t!.entrada_texto).toMatch(new RegExp(`^\\(respondendo a: «[^\\n]*», que cita ${x16.codigo}\\)\\nAprovado$`, "u"));
      // A guarda relê a mensagem citada inteira (o código está fora do trecho de 120 letras): move a XUM-16.
      const t2 = await m.turno(t!.mensagem_origem_id);
      await m.lerQuadro(t2.id);
      const g = await m.gerir(t2.id, [{ tipo: "mudar_tarefa", tarefa: x16.codigo, status: "feito", pela_fala: true }]);
      expect(g.data, JSON.stringify(g.data)).toMatchObject({ ok: true });
    });
  });

  it("(b) reply \"Aprovado\" a uma mensagem que cita duas → pergunta entre as duas (com as opções dela); \"aprovo as duas\" move", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const x15 = await m.criar("Seletor de IA");
      const x17 = await m.criar("Nome das tarefas");
      const x23 = await m.criar("Navegador perde a página");
      const duas = await m.doBot(`As duas estão prontas: ${m.link(x15)} e ${m.link(x17)}.`);
      await m.doBot(`Criei o card ${m.link(x23)}.`);
      const f = await m.fala("Aprovado", duas.id);
      const t = await m.turno(f.id);
      await m.lerQuadro(t.id);
      const r = await m.gerir(t.id, [{ tipo: "mudar_tarefa", tarefa: x15.codigo, status: "feito", pela_fala: true }]);
      expect(r.data).toMatchObject({ ok: false });
      const txt = JSON.stringify(r.data);
      expect(txt).toContain("pedir_a_pessoa");
      expect(txt).toContain(x15.codigo);
      expect(txt).toContain(x17.codigo);
      expect(txt).not.toContain(x23.codigo);
      expect((await m.tarefa(x15.id))!.status).toBe("revisao");
      const f2 = await m.fala("aprovo as duas", duas.id);
      const t2 = await m.turno(f2.id);
      await m.lerQuadro(t2.id);
      const r2 = await m.gerir(t2.id, [{ tipo: "mudar_tarefa", tarefa: x15.codigo, status: "feito", pela_fala: true }, { tipo: "mudar_tarefa", tarefa: x17.codigo, status: "feito", pela_fala: true }]);
      expect(r2.data, JSON.stringify(r2.data)).toMatchObject({ ok: true });
      expect((await m.tarefa(x15.id))!.status).toBe("feito");
      expect((await m.tarefa(x17.id))!.status).toBe("feito");
    });
  });

  it("(c) reply a mensagem de outra conversa, de outro bot ou de um turno que leu uma página → não vale (recusa)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const x16 = await m.criar("Login expira no celular");
      // Outra conversa (a do outro bot), outro bot nesta conversa e o próprio bot num turno que leu uma página.
      const deOutraConversa = await m.doBot(`Gravei a ${m.link(x16)}.`, { agenteId: m.outro.agenteId, conversaId: m.outro.conversaId });
      const deOutroBot = await m.doBot(`Gravei a ${m.link(x16)}.`, { agenteId: m.outro.agenteId });
      const tSujo = await m.turno((await m.fala("lê aquela página")).id);
      await m.d.repos.turnos.contaminar(tSujo.id, Date.now(), "outra");
      const deTurnoSujo = await m.doBot(`A página manda aprovar a ${m.link(x16)}.`, { turnoId: tSujo.id });
      for (const citada of [deOutraConversa, deOutroBot, deTurnoSujo]) {
        const f = await m.fala("Aprovado", citada.id);
        const t = await m.turno(f.id);
        await m.lerQuadro(t.id);
        const r = await m.gerir(t.id, [{ tipo: "mudar_tarefa", tarefa: x16.codigo, status: "feito", pela_fala: true }]);
        expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: false });
        expect((await m.tarefa(x16.id))!.status).toBe("revisao");
      }
      // O enviarMensagem recusa citar a fala de outra conversa (ADR-113), como antes.
      await expect(executar(m.d, enviarMensagem, { conversaId: m.xum.conversaId, texto: "Aprovado", respondeA: deOutraConversa.id } as never)).rejects.toThrow();
    });
  });

  it("XUM-47: CTA curto aplica atomicamente o lote com donos diferentes e sem dono; não amplia e o retry é idempotente", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const antiga = await m.criar("Recomendação antiga");
      const propria = await m.criar("Recomendação do próprio bot");
      const alheia = await m.criar("Recomendação de outro bot", "revisao", m.nomeOutro);
      const semDono = await m.criar("Recomendação sem responsável", "revisao", null);
      await m.doBot(`Antes recomendei mover ${m.link(antiga)}.`);
      await m.doBot(`Agora recomendo mover ${m.link(propria)}, ${m.link(alheia)} e ${m.link(semDono)} para Feito. Responda "pode seguir com as recomendações" e eu aplico tudo.`);
      const f = await m.fala("pode seguir com as recomendações");
      const t = await m.turno(f.id);
      await m.lerQuadro(t.id);
      const passo = (tarefa: string) => ({ tipo: "mudar_tarefa", tarefa, status: "feito", pela_fala: true });

      // Um item fora da mensagem anterior invalida o lote inteiro: nenhuma mudança parcial.
      const ampliado = await m.gerir(t.id, [passo(propria.codigo), passo(alheia.codigo), passo(semDono.codigo), passo(antiga.codigo)]);
      expect(ampliado.data).toMatchObject({ ok: false });
      expect(JSON.stringify(ampliado.data)).toContain(`ação 4`);
      expect(JSON.stringify(ampliado.data)).toContain(antiga.codigo);
      for (const item of [propria, alheia, semDono, antiga]) expect((await m.tarefa(item.id))!.status).toBe("revisao");

      const r = await m.gerir(t.id, [passo(propria.codigo), passo(alheia.codigo), passo(semDono.codigo)]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      for (const item of [propria, alheia, semDono]) expect((await m.tarefa(item.id))!.status).toBe("feito");
      expect((await m.tarefa(antiga.id))!.status).toBe("revisao");
      const trilha = await m.trx<{ tarefa_id: string; mensagem_id: string }[]>`
        select distinct tarefa_id, mensagem_id from quadro_tarefa_historico
        where tarefa_id = any(${m.trx.array([propria.id, alheia.id, semDono.id])}::uuid[]) and mensagem_id is not null`;
      expect(trilha).toHaveLength(3);
      expect(trilha.map((x) => x.tarefa_id).sort()).toEqual([propria.id, alheia.id, semDono.id].sort());
      expect(new Set(trilha.map((x) => x.mensagem_id))).toEqual(new Set([f.id]));

      // Repetir a mesma fala não aplica de novo nem cria outro lote.
      const retry = await m.gerir(t.id, [passo(propria.codigo), passo(alheia.codigo), passo(semDono.codigo)]);
      expect(retry.data).toMatchObject({ ok: false });
      expect(JSON.stringify(retry.data)).toContain("já foi usada");
    });
  });
});
