import { expect, it } from "vitest";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import type { Tx } from "../../src/shared/types.ts";
import { comentarTarefa, mudarComentario, verComentarios } from "../../src/use-cases/comentar-tarefa.ts";
import { aplicarLoteQuadro } from "../../src/use-cases/quadro.ts";
import { dispararDespertadores } from "../../src/use-cases/despertadores.ts";
import { gerirQuadro } from "../../src/use-cases/gerir-quadro.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * ADR-203 (2026-12-04, a tarefa aberta do Paper): a conversa resolvida (0194), a duplicada (0195) e o que a leitura da
 * tarefa traz a mais (ações rápidas, a faixa e a lista das duplicadas).
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };

async function montar(trx: Tx) {
  const sufixo = Math.random().toString(36).slice(2, 7);
  const ana = await agenteComConversa(trx, MARLON, { nome: `Ana ${sufixo}` });
  const { deps, repos } = depsSobre(trx, MARLON);
  await repos.preferencias.gravar({ experimentos: { quadro: true } });
  const pessoa = { tipo: "pessoa" } as const;
  const base = { autor: pessoa, anfitriaoId: ana.agenteId, executor: "catcher" as const };
  const lote = async (ops: OpQuadro[]) => {
    const r = await aplicarLoteQuadro(deps, { ...base, ops });
    if (!r.data.ok) throw new Error(r.data.detalhe);
    return r.data;
  };
  await lote([{ tipo: "criar_quadro" }, { tipo: "criar_tarefa", titulo: "Exportar CSV", status: "backlog", agente: `Ana ${sufixo}` }, { tipo: "criar_tarefa", titulo: "CSV não baixa", status: "backlog" }]);
  const q = (await repos.quadros.doAgente(ana.agenteId))!;
  const tarefa = async (titulo: string) => (await repos.quadros.tarefas(q.id)).find((t) => t.titulo === titulo)!;
  const ler = async (titulo: string) => (await verComentarios(deps, { agenteId: ana.agenteId, tarefaId: (await tarefa(titulo)).id })).data;
  return { ana, deps, repos, base, lote, tarefa, ler, q };
}

describeIntegracao("ADR-203: a tarefa aberta do Paper (conversa resolvida, duplicada, leitura)", () => {
  it("regra 7: a thread se dá como resolvida pela raiz e se reabre; a resposta não resolve sozinha", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const comentar = async (texto: string, responderA?: string) => {
        const r = await comentarTarefa(m.deps, { ...m.base, ops: [] }, { tipo: "comentar", tarefa: "Exportar CSV", texto, ...(responderA ? { responder_a: responderA } : {}) });
        if (!r.data.ok) throw new Error(r.data.detalhe);
        return r.data.comentario!.id;
      };
      const raizId = await comentar("/note colunas iguais às do quadro?");
      const respId = await comentar("/note sim", raizId);
      const naResposta = await mudarComentario(m.deps, { ...m.base, ops: [] }, { tipo: "resolver_conversa", tarefa: "Exportar CSV", comentario: respId, resolvida: true });
      expect(naResposta.data).toMatchObject({ ok: false, erro: "entrada_invalida" });
      expect((await mudarComentario(m.deps, { ...m.base, ops: [] }, { tipo: "resolver_conversa", tarefa: "Exportar CSV", comentario: raizId, resolvida: true })).data).toMatchObject({ ok: true });
      expect((await m.ler("Exportar CSV")).comentarios.find((c) => c.id === raizId)?.resolvidaEm).toEqual(expect.any(Number));
      // Pelo bot (a mesma op do gerir_quadro).
      const peloBot = await aplicarLoteQuadro(m.deps, { ...m.base, ops: [{ tipo: "resolver_conversa", tarefa: "Exportar CSV", comentario: raizId, resolvida: false }] });
      expect(peloBot.data).toMatchObject({ ok: true });
      expect((await m.ler("Exportar CSV")).comentarios.find((c) => c.id === raizId)?.resolvidaEm).toBeUndefined();
    });
  });

  it("P2b (0202): a pergunta com opções guarda a recomendada em primeiro; a pergunta nova sem opções as zera; o Desfazer volta", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", pergunta: "Incluo as arquivadas?", opcoes: ["Sim, com uma coluna", "Não, só as ativas"], recomendada: 1 }]);
      expect((await m.tarefa("Exportar CSV")).perguntaOpcoes).toEqual({ opcoes: ["Não, só as ativas", "Sim, com uma coluna"], recomendada: true });
      const r = await aplicarLoteQuadro(m.deps, { ...m.base, ops: [{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", opcoes: ["a", "b"] }] });
      expect(r.data).toMatchObject({ ok: false });
      const nova = await m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", pergunta: "E o prazo?" }]);
      expect((await m.tarefa("Exportar CSV")).perguntaOpcoes).toBeNull();
      await m.lote([{ tipo: "desfazer", lote: nova.lote!.id }]);
      expect((await m.tarefa("Exportar CSV")).perguntaOpcoes).toEqual({ opcoes: ["Não, só as ativas", "Sim, com uma coluna"], recomendada: true });
    });
  });

  it("P2b (0202): pelo gerir_quadro, o bot responsável pergunta com opções e a tarefa as guarda", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const t = await m.deps.repos.turnos.enfileirar({ executor: "catcher", conversaId: m.ana.conversaId, agenteId: m.ana.agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "pedido", entradaConfianca: "confiavel", modelo: "auto" });
      const r = await gerirQuadro(m.deps, { turnoId: t!.id, agenteId: m.ana.agenteId, conversaId: m.ana.conversaId, acoes: [{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", pergunta: "Incluo as arquivadas?", opcoes: ["Sim", "Não"], recomendada: 1 }] as never });
      expect(r.data).toMatchObject({ ok: true });
      expect((await m.tarefa("Exportar CSV")).perguntaOpcoes).toEqual({ opcoes: ["Não", "Sim"], recomendada: true });
    });
  });

  it("regra 8: duplicada_de leva a Cancelado ligada à original (com motivo); a original lista; sair de Cancelado tira a marca; Desfazer volta", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const original = await m.tarefa("Exportar CSV");
      const r = await m.lote([{ tipo: "mudar_tarefa", tarefa: "CSV não baixa", duplicada_de: "Exportar CSV" }]);
      const dup = await m.tarefa("CSV não baixa");
      expect(dup).toMatchObject({ status: "cancelado", duplicadaDe: original.id });
      const lida = await m.ler("CSV não baixa");
      expect(lida.duplicadaDe).toMatchObject({ id: original.id, titulo: "Exportar CSV", statusNome: "Backlog" });
      expect((await m.ler("Exportar CSV")).duplicadas?.map((d) => d.titulo)).toEqual(["CSV não baixa"]);
      // A duplicada dela mesma e a marca fora de Cancelado são recusadas.
      await expect(m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", duplicada_de: "Exportar CSV" }])).rejects.toThrow(/dela mesma/);
      await expect(m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", duplicada_de: "CSV não baixa", status: "afazer" }])).rejects.toThrow(/cancelado/);
      // Desfazer o lote volta a tarefa e tira a marca.
      await m.lote([{ tipo: "desfazer", lote: r.lote!.id }]);
      expect(await m.tarefa("CSV não baixa")).toMatchObject({ status: "backlog", duplicadaDe: null });
      // Marca de novo e sai de Cancelado (o "Não é duplicada"): a marca some.
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "CSV não baixa", duplicada_de: "Exportar CSV" }]);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "CSV não baixa", status: "backlog" }]);
      expect(await m.tarefa("CSV não baixa")).toMatchObject({ status: "backlog", duplicadaDe: null });
      expect((await m.ler("Exportar CSV")).duplicadas).toBeUndefined();
    });
  });

  it("a leitura traz as ações rápidas para quem a tarefa aciona (sem responsável, nenhuma) e nenhum despertador sem volta marcada", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const com = await m.ler("Exportar CSV");
      expect(com.acoesRapidas?.map((a) => a.rotulo)).toEqual(["Escrever os testes", "Resumir para o time"]);
      expect(com.despertadores).toEqual([]);
      expect((await m.ler("CSV não baixa")).acoesRapidas).toEqual([]);
    });
  });
  it("regras 2 e 3: subtarefas em etapas na mãe; na subtarefa, a mãe e os bloqueios (os da etapa e os marcados); um nível só", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      await m.lote([
        { tipo: "criar_tarefa", titulo: "Gerar no servidor", mae: "Exportar CSV", etapa: 1, status: "feito" },
        { tipo: "criar_tarefa", titulo: "Botão no quadro", mae: "Exportar CSV", etapa: 2, status: "fazendo" },
        { tipo: "criar_tarefa", titulo: "Changelog", mae: "Exportar CSV", etapa: 3 },
      ]);
      const mae = await m.ler("Exportar CSV");
      expect(mae.etapas?.map((e) => [e.n, e.estado, e.subtarefas.map((x) => [x.titulo, x.estado])])).toEqual([
        [1, "concluida", [["Gerar no servidor", "feita"]]],
        [2, "andamento", [["Botão no quadro", "andamento"]]],
        [3, "esperando", [["Changelog", "esperando"]]],
      ]);
      // A subtarefa da etapa 3: a mãe, a etapa e o bloqueio da etapa 2; mais um marcado à mão.
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Changelog", bloquear: ["CSV não baixa"] }]);
      const sub = await m.ler("Changelog");
      expect(sub.mae).toMatchObject({ titulo: "Exportar CSV", etapa: 3, etapas: 3 });
      expect(sub.bloqueios?.map((b) => [b.titulo, b.origem])).toEqual([["Botão no quadro", "etapa"], ["CSV não baixa", "manual"]]);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Changelog", desbloquear: ["CSV não baixa"] }]);
      expect((await m.ler("Changelog")).bloqueios?.map((b) => b.titulo)).toEqual(["Botão no quadro"]);
      // A subtarefa que perguntou à pessoa (ADR-162: status "voce") segue no estado da coluna de onde veio.
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Botão no quadro", pergunta: "Vai no menu ··· também?" }]);
      expect((await m.ler("Exportar CSV")).etapas?.[1]?.subtarefas.map((x) => x.estado)).toEqual(["andamento"]);
      // Um nível só, e a mãe precisa existir antes.
      await expect(m.lote([{ tipo: "mudar_tarefa", tarefa: "CSV não baixa", mae: "Changelog" }])).rejects.toThrow(/um nível só/);
      await expect(m.lote([{ tipo: "criar_tarefa", titulo: "Mãe nova" }, { tipo: "criar_tarefa", titulo: "Filha", mae: "Mãe nova" }])).rejects.toThrow(/precisa existir antes/);
      // Soltar da mãe tira a etapa.
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Changelog", mae: null }]);
      expect(await m.tarefa("Changelog")).toMatchObject({ maeId: null, etapa: null });
    });
  });
  it("regra 10: sem escolha, segue o importante; tudo e deixar de seguir gravam por pessoa; o bot só a pedido dela", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      expect((await m.ler("Exportar CSV")).seguir).toEqual({ nivel: "importante", outros: 0 });
      await m.lote([{ tipo: "seguir_tarefa", tarefa: "Exportar CSV", nivel: "tudo" }]);
      expect((await m.ler("Exportar CSV")).seguir).toEqual({ nivel: "tudo", outros: 0 });
      // Quem participa do quadro (pela porta: pedidoPor) grava o nível dele; a dona passa a ver "Você e mais 1 segue".
      const membro = "00000000-0000-4000-8000-0000000000aa";
      expect((await aplicarLoteQuadro(m.deps, { ...m.base, pedidoPor: membro, ops: [{ tipo: "seguir_tarefa", tarefa: "Exportar CSV", nivel: "importante" }] })).data).toMatchObject({ ok: true });
      await m.lote([{ tipo: "seguir_tarefa", tarefa: "Exportar CSV", nivel: "tudo" }]);
      expect((await m.ler("Exportar CSV")).seguir).toEqual({ nivel: "tudo", outros: 1 });
      await m.lote([{ tipo: "seguir_tarefa", tarefa: "Exportar CSV", nivel: "nao" }]);
      expect((await m.ler("Exportar CSV")).seguir).toEqual({ nivel: null, outros: 1 });
      // O bot sozinho (sem a pessoa pedir na conversa) não mexe no que chega a ela.
      const peloBot = await aplicarLoteQuadro(m.deps, { ...m.base, autor: { tipo: "agente", agenteId: m.ana.agenteId }, ops: [{ tipo: "seguir_tarefa", tarefa: "Exportar CSV", nivel: "tudo" }] });
      expect(peloBot.data).toMatchObject({ ok: false, erro: "nao_permitido" });
    });
  });
  it("regras 2 e 3 (fase 2): a etapa que fecha acorda o responsável da mãe e libera a próxima; uma vez só; o status não muda", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const ana = (await m.tarefa("Exportar CSV")).agenteId!;
      await m.lote([
        { tipo: "criar_tarefa", titulo: "Gerar", mae: "Exportar CSV", etapa: 1 },
        { tipo: "criar_tarefa", titulo: "Testar", mae: "Exportar CSV", etapa: 1 },
        { tipo: "criar_tarefa", titulo: "Anunciar", mae: "Exportar CSV", etapa: 2, agente: ana },
      ]);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Gerar", status: "feito" }]);
      expect((await m.ler("Exportar CSV")).comentarios.filter((c) => c.despertou)).toEqual([]);
      const r = await m.lote([{ tipo: "mudar_tarefa", tarefa: "Testar", status: "feito" }]);
      expect(r.ok).toBe(true);
      const mae = await m.ler("Exportar CSV");
      const acordou = mae.comentarios.filter((c) => c.despertou);
      expect(acordou.map((c) => c.texto)).toEqual(["Etapa 1 concluída (2 de 2). A etapa 2 pode começar."]);
      expect(acordou[0]!.acionados).toHaveLength(1);
      expect((await m.tarefa("Exportar CSV")).status).toBe("backlog");
      const anunciar = await m.ler("Anunciar");
      expect(anunciar.comentarios.filter((c) => c.despertou).map((c) => c.texto)).toEqual(["Os bloqueios terminaram: pode começar."]);
      // Os bloqueios da etapa seguem na lista, todos feitos (o "Esperando N tarefas" some).
      expect(anunciar.bloqueios?.map((b) => b.estado)).toEqual(["feita", "feita"]);
      // Mexer de novo numa já terminada não acorda outra vez.
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Testar", prioridade: "alta" }]);
      expect((await m.ler("Exportar CSV")).comentarios.filter((c) => c.despertou)).toHaveLength(1);
    });
  });
  it("regra 1 (fase 2): o despertador criado pelo bot aparece na tarefa, dispara (comentário do nod e turno), conta, acaba no teto e pausa por laço", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const ana = { tipo: "agente" as const, agenteId: m.ana.agenteId };
      const r = await aplicarLoteQuadro(m.deps, { ...m.base, autor: ana, ops: [{ tipo: "despertar", tarefa: "Exportar CSV", pedido: "confere o CI", a_cada_min: 60, teto: 2 }] });
      expect(r.data).toMatchObject({ ok: true });
      // O bot sozinho não acorda outro bot (a tarefa sem responsável não tem para quem: recusa).
      expect((await aplicarLoteQuadro(m.deps, { ...m.base, autor: ana, ops: [{ tipo: "despertar", tarefa: "CSV não baixa", pedido: "olha", a_cada_min: 30, agente: "Nod" }] })).data).toMatchObject({ ok: false });
      const lido = await m.ler("Exportar CSV");
      const d = lido.despertadores!.find((x) => x.pedido === "confere o CI")!;
      expect(d).toMatchObject({ titulo: "A cada 1 h", vale: "sempre", criadoPeloBot: true, disparos: 0, teto: 2, pausado: null });
      // Vence e dispara: o comentário do nod acorda a Ana; a próxima vez é dali a 1 h.
      await trx`update quadro_despertadores set proximo_em = now() - interval '1 minute' where id = ${d.id}`;
      expect((await dispararDespertadores(m.deps, { executor: "catcher" })).data).toEqual({ disparados: 1 });
      // T1 do Paper: o disparo não comenta; é um trabalho da tarefa com a origem "despertador" (o Registro o mostra).
      const depois = await m.ler("Exportar CSV");
      expect(depois.comentarios.filter((c) => c.despertou)).toEqual([]);
      expect(depois.runs.filter((r) => r.origem === "despertador")).toHaveLength(1);
      expect(depois.despertadores!.find((x) => x.id === d.id)).toMatchObject({ disparos: 1 });
      // O segundo disparo chega ao teto (2): o despertador acaba.
      await trx`update quadro_despertadores set proximo_em = now() - interval '1 minute' where id = ${d.id}`;
      await dispararDespertadores(m.deps, { executor: "catcher" });
      expect(await m.repos.quadroDespertadores.buscar(d.id)).toBeNull();
      // Disparar demais pausa (8 em 20 min) e Retomar tira a pausa.
      await aplicarLoteQuadro(m.deps, { ...m.base, ops: [{ tipo: "despertar", tarefa: "Exportar CSV", pedido: "olha o deploy", a_cada_min: 5 }] });
      const l = (await m.repos.quadroDespertadores.daTarefa((await m.tarefa("Exportar CSV")).id))[0]!;
      await trx`update quadro_despertadores set proximo_em = now() - interval '1 minute', recentes = array_fill(now() - interval '1 minute', array[7]) where id = ${l.id}`;
      await dispararDespertadores(m.deps, { executor: "catcher" });
      expect((await m.repos.quadroDespertadores.buscar(l.id))?.pausado).toBe("8 vezes em 20 min");
      expect((await m.lote([{ tipo: "retomar_despertador", tarefa: "Exportar CSV", despertador: l.id }])).ok).toBe(true);
      expect((await m.repos.quadroDespertadores.buscar(l.id))?.pausado).toBeNull();
      expect((await m.lote([{ tipo: "parar_despertador", tarefa: "Exportar CSV", despertador: l.id }])).ok).toBe(true);
      expect(await m.repos.quadroDespertadores.buscar(l.id)).toBeNull();
    });
  });
  it("regra 1 (0200): o despertador por condição acorda quando ela passa a valer (sempre: de novo a cada vez) e o prazo vencido acorda", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      expect((await m.lote([{ tipo: "despertar", tarefa: "Exportar CSV", pedido: "revisa o texto", quando: "status:revisao", vale: "sempre" }])).ok).toBe(true);
      const tid = (await m.tarefa("Exportar CSV")).id;
      const d = (await m.repos.quadroDespertadores.daTarefa(tid))[0]!;
      expect((await m.ler("Exportar CSV")).despertadores?.find((x) => x.id === d.id)).toMatchObject({ titulo: "Quando a tarefa for para Em revisão", vale: "sempre" });
      const volta = async () => { await trx`update quadro_despertadores set proximo_em = now() - interval '1 second' where tarefa_id = ${tid}`; return (await dispararDespertadores(m.deps, { executor: "catcher" })).data.disparados; };
      expect(await volta()).toBe(0);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", status: "revisao", sem_iniciar: true }]);
      expect(await volta()).toBe(1);
      expect(await volta()).toBe(0);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", status: "backlog" }]);
      expect(await volta()).toBe(0);
      await m.lote([{ tipo: "mudar_tarefa", tarefa: "Exportar CSV", status: "revisao", sem_iniciar: true }]);
      expect(await volta()).toBe(1);
      expect((await m.ler("Exportar CSV")).runs.filter((r) => r.origem === "despertador")).toHaveLength(2);
      await m.lote([{ tipo: "parar_despertador", tarefa: "Exportar CSV", despertador: d.id }]);
      // O PR que passa nos testes, com prazo vencido e "se vencer: acorda": acorda com o aviso do prazo e some.
      await m.lote([{ tipo: "despertar", tarefa: "Exportar CSV", pedido: "pede o merge", quando: "pr_ci_ok", ate: new Date(Date.now() + 3_600_000).toISOString(), ao_vencer: "acorda" }]);
      await trx`update quadro_despertadores set ate = now() - interval '1 minute' where tarefa_id = ${tid}`;
      expect(await volta()).toBe(1);
      expect((await m.ler("Exportar CSV")).runs.filter((r) => r.origem === "despertador")).toHaveLength(3);
      expect(await m.repos.quadroDespertadores.daTarefa(tid)).toEqual([]);
      // Coluna que não é do quadro é recusada.
      await expect(m.lote([{ tipo: "despertar", tarefa: "Exportar CSV", pedido: "x", quando: "status:inexistente" }])).rejects.toThrow(/coluna/);
    });
  });
});
