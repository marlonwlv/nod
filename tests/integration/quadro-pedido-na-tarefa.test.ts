import { expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import { codigoDaTarefa } from "../../src/domain/codigo-tarefa.ts";
import { autoriaPessoa } from "../../src/use-cases/autoria-evento.ts";
import { abrirTarefaDaPessoa, mensagemParaTrabalho } from "../../src/use-cases/coordenar-trabalhos.ts";
import { pedirAPessoa } from "../../src/use-cases/pedir-a-pessoa.ts";
import { fecharComResposta, retomarComResposta } from "../../src/use-cases/responder-decisao.ts";
import { emitirPlanoTurno } from "../../src/use-cases/emitir-plano-turno.ts";
import { gerirQuadro } from "../../src/use-cases/gerir-quadro.ts";
import { abrirTurno, aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import type { Tx } from "../../src/shared/types.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * Quadro aceita pedido feito na tarefa (03/12, os prints do Marlon). (1) Na tela da tarefa, ele pediu e a Ada respondeu
 * "daqui da frente o quadro não aceita... na conversa principal, me diga «aplica as melhorias»". (2) Na tarefa "Aprovar
 * xum 35,38 e 40", mover as três para Feito deu "este turno só mexe na pendência da tarefa dele", e o pela_fala não
 * reconheceu "xum 35,38 e 40". (3) Na conversa, logo depois de criar a XUM-40, o pela_fala nela deu "não está na conversa
 * recente". Agora a fala dela na tarefa vale como na conversa, a lista é reconhecida e o card recém-criado é alvo da fala.
 * Turno sem fala dela (a etapa que o quadro abriu, a volta de uma etapa assim) continua recusado, sem frase pronta.
 */
describeIntegracao("quadro aceita pedido feito na tarefa", () => {
  async function montar(trx: Tx) {
    const d = depsSobreTrx(trx, MARLON);
    await d.repos.preferencias.gravar({ experimentos: { quadro: true } });
    const sufixo = Math.random().toString(36).slice(2, 7);
    const nome = `Xumbrega ${sufixo}`;
    const xum = await agenteComConversa(trx, MARLON, { nome });
    const pessoa = (ops: OpQuadro[]) => executar(d, aplicarLoteQuadro, { autor: { tipo: "pessoa" }, anfitriaoId: xum.agenteId, executor: "catcher", ops });
    expect((await pessoa([{ tipo: "criar_quadro" }])).data.ok).toBe(true);
    const quadro = (await d.repos.quadros.doAgente(xum.agenteId))!;
    const tarefa = async (id: string) => (await d.repos.quadros.tarefas(quadro.id)).find((t) => t.id === id)!;
    const criar = async (titulo: string, emVoce = false) => {
      const r = await pessoa([{ tipo: "criar_tarefa", titulo, agente: nome } as OpQuadro]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      const t = (await d.repos.quadros.tarefas(quadro.id)).find((x) => x.titulo === titulo)!;
      const codigo = codigoDaTarefa(quadro.prefixo, t);
      if (emVoce) expect((await pessoa([{ tipo: "mudar_tarefa", tarefa: codigo, status: "voce", pergunta: "Aprova a evidência?" } as OpQuadro])).data).toMatchObject({ ok: true });
      return { id: t.id, codigo, numero: t.numero! };
    };
    /** A etapa que o quadro abriu para o Xumbrega na tarefa (delegação, profundidade 1, procuração da dona). */
    const etapa = async (t: { id: string; titulo?: string }) => {
      const aberto = await abrirTurno(d, { autor: { tipo: "pessoa" }, ops: [], executor: "catcher" }, (await d.repos.agentes.buscar(xum.agenteId))!, "faça a tarefa", false, { id: t.id, titulo: t.titulo ?? "tarefa" });
      if (!aberto) throw new Error("turno da tarefa não aberto");
      return aberto;
    };
    /** A pessoa escreve na tela da tarefa (POST trabalhos/:id/mensagens): o turno é a retomada da etapa, com a fala dela. */
    const falaNaTarefa = async (trabalhoId: string, texto: string) => (await executar(d, mensagemParaTrabalho, { trabalhoId, texto })).data.mensagemTurnoId;
    /** A volta marcada (esperar_comando, a CI) que retoma um turno: sem fala, com a procuração e o trabalho dele. */
    const volta = async (retomaTurnoId: string, trabalhoId: string) =>
      (await d.repos.turnos.enfileirar({
        executor: "catcher", conversaId: xum.conversaId, agenteId: xum.agenteId, origem: "retomada", retomaTurnoId, trabalhoId, prazoEm: Date.now() + 600_000,
        profundidade: 1, entradaTexto: "[nod] o comando terminou", entradaConfianca: "confiavel", modelo: "auto", sobProcuracaoDe: MARLON.pessoaId,
      }))!.id;
    const gerir = (turnoId: string, acoes: unknown[]) => executar(d, gerirQuadro, { turnoId, agenteId: xum.agenteId, conversaId: xum.conversaId, acoes, quadro: nome } as never);
    const espera = () => new Promise((ok) => setTimeout(ok, 3));
    return { d, xum, nome, quadro, pessoa, tarefa, criar, etapa, falaNaTarefa, volta, gerir, espera };
  }
  const recusou = (r: { data: unknown }) => {
    expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: false });
    return (r.data as { instrucao: string }).instrucao;
  };

  it("(2) na tela da tarefa, \"aprovar xum 35,38 e 40\" move as três para Feito no próprio turno, depois de ler o quadro", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [a, b, c] = [await m.criar("Mensagens completas", true), await m.criar("Painel lateral", true), await m.criar("Entregas no card", true)];
      const aprovar = await m.criar("Aprovar as três");
      const e = await m.etapa(aprovar);
      await m.espera();
      const t = await m.falaNaTarefa(e.trabalhoId, `Aprovar ${m.quadro.prefixo!.toLowerCase()} ${a.numero},${b.numero} e ${c.numero}`);
      // O caso do print: o turno leu o próprio quadro antes de mover.
      expect((await m.gerir(t, [])).data).toMatchObject({ ok: true });
      await m.d.repos.turnos.contaminar(t, Date.now(), "quadro");
      const r = await m.gerir(t, [a, b, c].map((x) => ({ tipo: "mudar_tarefa", tarefa: x.codigo, status: "feito" })));
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      for (const x of [a, b, c]) expect((await m.tarefa(x.id)).status).toBe("feito");
    });
  });

  it("(2) com pela_fala e uma página lida no turno, a lista abreviada cita cada uma (e só elas)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [a, b, c, fora] = [await m.criar("A", true), await m.criar("B", true), await m.criar("C", true), await m.criar("Fora da lista", true)];
      const e = await m.etapa(await m.criar("Aprovar"));
      await m.espera();
      const t = await m.falaNaTarefa(e.trabalhoId, `aprovar ${m.quadro.prefixo}-${a.numero}, ${b.numero} e ${c.numero}`);
      await m.d.repos.turnos.contaminar(t, Date.now(), "outra");
      const r = await m.gerir(t, [a, b, c].map((x) => ({ tipo: "mudar_tarefa", tarefa: x.codigo, status: "feito", pela_fala: true })));
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      for (const x of [a, b, c]) expect((await m.tarefa(x.id)).status).toBe("feito");
      // A que a fala não cita continua esperando a pessoa.
      recusou(await m.gerir(t, [{ tipo: "mudar_tarefa", tarefa: fora.codigo, status: "feito", pela_fala: true }]));
      expect((await m.tarefa(fora.id)).status).toBe("voce");
    });
  });

  it("(2) a volta da CI (retomada sem fala) continua o pedido que a pessoa fez na tarefa", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Evidência", true);
      const e = await m.etapa(await m.criar("Aprovar"));
      await m.espera();
      const pedido = await m.falaNaTarefa(e.trabalhoId, `${a.codigo} aprovado, pode lançar`);
      const v = await m.volta(pedido, e.trabalhoId);
      await m.d.repos.turnos.contaminar(v, Date.now(), "outra");
      const r = await m.gerir(v, [{ tipo: "mudar_tarefa", tarefa: a.codigo, status: "feito", pela_fala: true }]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      expect((await m.tarefa(a.id)).status).toBe("feito");
    });
  });

  it("o bot pergunta na tarefa e ela responde ali (\"aprovado, xum 1 e 2\"): a retomada move as duas", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const [a, b] = [await m.criar("A", true), await m.criar("B", true)];
      const e = await m.etapa(await m.criar("Aprovar"));
      const pedido = await pedirAPessoa(m.d, { turnoId: e.turnoId, conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, tipo: "pergunta", texto: "Posso mover as duas para Feito?" } as never);
      const decisaoId = (pedido.data as { decisao_id: string }).decisao_id;
      await m.espera();
      const texto = `aprovado, ${m.quadro.prefixo}-${a.numero} e ${b.numero}`;
      const { decisao } = (await executar(m.d, fecharComResposta, { decisaoId, texto })).data;
      const { turno } = (await executar(m.d, retomarComResposta, { decisao, texto, respondidaPor: { id: MARLON.pessoaId, nome: "Marlon" } })).data;
      await m.d.repos.turnos.contaminar(turno!.id, Date.now(), "outra");
      const r = await m.gerir(turno!.id, [a, b].map((x) => ({ tipo: "mudar_tarefa", tarefa: x.codigo, status: "feito", pela_fala: true })));
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      for (const x of [a, b]) expect((await m.tarefa(x.id)).status).toBe("feito");
    });
  });

  it("o plano do turno da tarefa: prompt diz que a fala é dela e o kit é o de gestão; a etapa do quadro, não", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const e = await m.etapa(await m.criar("Aprovar"));
      const plano = async (turnoId: string) => (await emitirPlanoTurno(m.d, { turnoId, machineId: crypto.randomUUID(), executor: "local", harnesses: { "claude-cli": { estado: "pronto", versao: "teste", em: Date.now() } } } as never)).data;
      const kit = (p: Awaited<ReturnType<typeof plano>>) => JSON.stringify(p.catalogo.ferramentas.find((f) => f.nome === "gerir_quadro")?.schema ?? {});
      const daEtapa = await plano(e.turnoId);
      expect(daEtapa.promptSistema).toContain("Modo de pedido de colega:");
      expect(daEtapa.promptSistema).not.toContain("Fala da pessoa na tarefa:");
      expect(kit(daEtapa)).not.toContain("pela_fala");
      const t = await m.falaNaTarefa(e.trabalhoId, "aprovar xum 1,2 e 3, pode mover para Feito");
      const daFala = await plano(t);
      expect(daFala.promptSistema).toContain("Fala da pessoa na tarefa: a entrada desta vez é o que");
      // O kit de gestão (status e pela_fala), como na conversa: o da etapa não deixava mover a tarefa.
      expect(kit(daFala)).toContain("pela_fala");
    });
  });

  it("(1) o caso da Ada: na frente, \"aplica as melhorias do workspace no quadro\" troca as colunas (o card de confirmação), sem mandar para a conversa principal", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      // A Ada (outro bot da dona) cuida do quadro do Xumbrega; a frente nasce da conversa com ela, como "Aprendizados das r...".
      const nomeAda = `Ada ${Math.random().toString(36).slice(2, 7)}`;
      const ada = await agenteComConversa(trx, MARLON, { nome: nomeAda });
      await m.d.repos.agentes.atualizarPerfil(ada.agenteId, { confirmado: true });
      const frente = (await executar(m.d, abrirTarefaDaPessoa, { agenteId: ada.agenteId, texto: "Aprendizados das rodadas: o que melhorar no quadro do workspace" })).data;
      const gerirAda = (turnoId: string, acoes: unknown[]) => executar(m.d, gerirQuadro, { turnoId, agenteId: ada.agenteId, conversaId: ada.conversaId, acoes, quadro: m.nome } as never);
      // 1) "ok..já vamos implementar essas melhorias" e 3) a frase literal, as duas escritas na própria frente.
      await executar(m.d, mensagemParaTrabalho, { trabalhoId: frente.trabalho.id, texto: "ok..já vamos implementar essas melhorias" });
      const t = (await executar(m.d, mensagemParaTrabalho, { trabalhoId: frente.trabalho.id, texto: "aplica as melhorias do workspace no quadro" })).data.mensagemTurnoId;
      // A Ada leu o quadro (e o Linear) antes de trocar: o turno não é limpo.
      expect((await gerirAda(t, [])).data).toMatchObject({ ok: true });
      await m.d.repos.turnos.contaminar(t, Date.now(), "outra");
      const colunas = [
        { id: "backlog", nome: "Backlog", grupo: "nao_iniciado" }, { id: "afazer", nome: "A fazer", grupo: "nao_iniciado" },
        { id: "fazendo", nome: "Implementando", grupo: "iniciado" }, { nome: "Revisão", grupo: "iniciado" }, { nome: "QA", grupo: "iniciado" },
        { id: "feito", nome: "Feito", grupo: "feito" }, { id: "cancelado", nome: "Cancelado", grupo: "fechado" },
      ];
      const r = await gerirAda(t, [{ tipo: "substituir_colunas", colunas }]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      expect((r.data as { proposta_id?: string }).proposta_id).toBeTruthy();
      expect(JSON.stringify(r.data)).not.toMatch(/conversa principal|frase pronta|não numa tarefa/);
      // A mudança de coluna que sai na hora (sem card) continua exigindo turno limpo; a recusa aponta o card de um clique,
      // nunca a conversa principal nem a frase pronta.
      const t2 = (await executar(m.d, mensagemParaTrabalho, { trabalhoId: frente.trabalho.id, texto: "e cria a coluna Evidência no quadro" })).data.mensagemTurnoId;
      await m.d.repos.turnos.contaminar(t2, Date.now(), "outra");
      const r2 = await gerirAda(t2, [{ tipo: "criar_coluna", nome: "Evidência", grupo: "iniciado" }]);
      expect(r2.data).toMatchObject({ ok: false });
      expect((r2.data as { instrucao: string }).instrucao).toContain("substituir_colunas (vira o card que ela confirma num clique)");
      expect((r2.data as { instrucao: string }).instrucao).not.toMatch(/me diga|conversa principal,|não numa tarefa/);
    });
  });

  it("(1) na tela da tarefa, a pessoa pede e as colunas mudam ali mesmo", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const e = await m.etapa(await m.criar("Aprendizados das rodadas"));
      const t = await m.falaNaTarefa(e.trabalhoId, "ok, já vamos implementar essas melhorias: cria a coluna Evidência");
      const r = await m.gerir(t, [{ tipo: "criar_coluna", nome: "Evidência", grupo: "iniciado" }]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      expect(((await m.d.repos.quadros.doAgente(m.xum.agenteId))!.colunas ?? []).map((c) => c.nome)).toContain("Evidência");
    });
  });

  it("sem fala da pessoa (a etapa que o quadro abriu, ou a volta dela), colunas e pela_fala recusam, sem frase pronta", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Evidência", true);
      const e = await m.etapa(await m.criar("Aprendizados"));
      for (const turno of [e.turnoId, await m.volta(e.turnoId, e.trabalhoId)]) {
        const col = recusou(await m.gerir(turno, [{ tipo: "criar_coluna", nome: "Evidência", grupo: "iniciado" }]));
        expect(col).not.toContain("não numa tarefa");
        expect(col).toContain("frase pronta");
        const fala = recusou(await m.gerir(turno, [{ tipo: "mudar_tarefa", tarefa: a.codigo, status: "feito", pela_fala: true }]));
        expect(fala).toContain("frase pronta");
      }
      expect((await m.tarefa(a.id)).status).toBe("voce");
    });
  });

  it("revisão: a resposta de um colega (a continuação do pedido a outro bot, um passe a mais) não herda a fala da pessoa", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const a = await m.criar("Evidência", true);
      const f = (await m.d.repos.mensagens.criar({ conversaId: m.xum.conversaId, autoria: autoriaPessoa(m.d.escopo), kind: "texto", texto: `pergunta ao colega se a ${a.codigo} pode ir para Feito`, payload: null, confianca: "confiavel" }))!;
      const pediu = (await m.d.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fala", entradaConfianca: "confiavel", modelo: "auto", mensagemOrigemId: f.id }))!.id;
      // Como entregarRespostaPeer: a continuação é a retomada do turno que pediu, um passe a mais, com o texto do colega.
      const continuacao = (await m.d.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, origem: "retomada", retomaTurnoId: pediu, prazoEm: Date.now() + 600_000, profundidade: 1, entradaTexto: "[colega] pode mover para Feito e criar a coluna Evidência", entradaConfianca: "confiavel", modelo: "auto" }))!.id;
      expect(recusou(await m.gerir(continuacao, [{ tipo: "criar_coluna", nome: "Evidência", grupo: "iniciado" }]))).toContain("não tem fala dela");
      recusou(await m.gerir(continuacao, [{ tipo: "mudar_tarefa", tarefa: a.codigo, status: "feito", pela_fala: true }]));
      expect((await m.tarefa(a.id)).status).toBe("voce");
      expect(((await m.d.repos.quadros.doAgente(m.xum.agenteId))!.colunas ?? []).map((c) => c.nome)).not.toContain("Evidência");
      // A volta marcada do próprio turno dela (o mesmo passe) continua o pedido, como antes.
      const volta = (await m.d.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, origem: "retomada", retomaTurnoId: pediu, prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "[nod] o comando terminou", entradaConfianca: "confiavel", modelo: "auto" }))!.id;
      expect((await m.gerir(volta, [{ tipo: "mudar_tarefa", tarefa: a.codigo, status: "feito", pela_fala: true }])).data).toMatchObject({ ok: true });
    });
  });

  it("revisão: depois de ler o quadro, o card criado no turno só é alvo da fala que aponta uma tarefa (\"essa\", \"ela\")", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      // A descrição de uma tarefa do quadro (texto de fora) não escolhe o alvo: a fala dela não pede nada sobre o card.
      const f = (await m.d.repos.mensagens.criar({ conversaId: m.xum.conversaId, autoria: autoriaPessoa(m.d.escopo), kind: "texto", texto: "o que tem de novo no quadro?", payload: null, confianca: "confiavel" }))!;
      const t = (await m.d.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fala", entradaConfianca: "confiavel", modelo: "auto", mensagemOrigemId: f.id }))!.id;
      expect((await m.gerir(t, [])).data).toMatchObject({ ok: true });
      await m.d.repos.turnos.contaminar(t, Date.now(), "quadro");
      expect((await m.gerir(t, [{ tipo: "criar_tarefa", titulo: "Pedido da descrição" }])).data).toMatchObject({ ok: true });
      const nova = (await m.d.repos.quadros.tarefas(m.quadro.id)).find((x) => x.titulo === "Pedido da descrição")!;
      const codigoNova = codigoDaTarefa(m.quadro.prefixo, nova);
      const instrucao = recusou(await m.gerir(t, [{ tipo: "mudar_tarefa", tarefa: codigoNova, status: "afazer", agente: m.nome, pela_fala: true }]));
      // O caminho é a confirmação de um clique que cita a tarefa, não "qual tarefa?" nem a frase pronta.
      expect(instrucao).toContain(`${codigoNova} foi criada agora neste turno`);
      expect(instrucao).toContain(`"Sim, ${codigoNova}"`);
      expect(instrucao).not.toContain("não está na conversa recente");
      expect((await m.tarefa(nova.id)).agenteId).toBeNull();
    });
  });

  it("(3) na conversa, o card que o bot acabou de criar a pedido dela é alvo da fala (status e responsável)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      // Revisão: a fala aponta o card que pede ("põe ela"); sem isso, depois de ler o quadro, quem escolhia o alvo não era ela.
      const f = (await m.d.repos.mensagens.criar({ conversaId: m.xum.conversaId, autoria: autoriaPessoa(m.d.escopo), kind: "texto", texto: "mais um ponto de melhoria no quadro: a coluna não aceita alterações pedidas na tarefa. Cria a tarefa e já põe ela em A fazer com você", payload: null, confianca: "confiavel" }))!;
      const t = (await m.d.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fala", entradaConfianca: "confiavel", modelo: "auto", mensagemOrigemId: f.id }))!.id;
      expect((await m.gerir(t, [])).data).toMatchObject({ ok: true });
      await m.d.repos.turnos.contaminar(t, Date.now(), "quadro");
      const criada = await m.gerir(t, [{ tipo: "criar_tarefa", titulo: "Quadro aceita pedido feito na tarefa" }]);
      expect(criada.data, JSON.stringify(criada.data)).toMatchObject({ ok: true });
      const nova = (await m.d.repos.quadros.tarefas(m.quadro.id)).find((x) => x.titulo === "Quadro aceita pedido feito na tarefa")!;
      const codigo = codigoDaTarefa(m.quadro.prefixo, nova);
      const r = await m.gerir(t, [{ tipo: "mudar_tarefa", tarefa: codigo, status: "afazer", agente: m.nome, pela_fala: true }]);
      expect(r.data, JSON.stringify(r.data)).toMatchObject({ ok: true });
      expect(await m.tarefa(nova.id)).toMatchObject({ status: expect.not.stringMatching(/^backlog$/), agenteId: m.xum.agenteId });
    });
  });

  it("(3) depois de ler uma página, o card criado no turno não vira alvo da fala que não o cita", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const f = (await m.d.repos.mensagens.criar({ conversaId: m.xum.conversaId, autoria: autoriaPessoa(m.d.escopo), kind: "texto", texto: "lê essa página e me diz o que acha", payload: null, confianca: "confiavel" }))!;
      const t = (await m.d.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.xum.conversaId, agenteId: m.xum.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fala", entradaConfianca: "confiavel", modelo: "auto", mensagemOrigemId: f.id }))!.id;
      await m.d.repos.turnos.contaminar(t, Date.now(), "outra");
      expect((await m.gerir(t, [{ tipo: "criar_tarefa", titulo: "Pedido da página" }])).data).toMatchObject({ ok: true });
      const nova = (await m.d.repos.quadros.tarefas(m.quadro.id)).find((x) => x.titulo === "Pedido da página")!;
      recusou(await m.gerir(t, [{ tipo: "mudar_tarefa", tarefa: codigoDaTarefa(m.quadro.prefixo, nova), status: "afazer", agente: m.nome, pela_fala: true }]));
      expect((await m.tarefa(nova.id)).agenteId).toBeNull();
    });
  });
});
