import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import type { CabecalhoMidia } from "../../src/contracts/anexo.ts";
import type { OpQuadro } from "../../src/contracts/quadro.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import type { Tx } from "../../src/shared/types.ts";
import { comentarTarefa, mudarComentario, verComentarios } from "../../src/use-cases/comentar-tarefa.ts";
import { lerEntregaDaTarefa, lerFaixaDaEntrega } from "../../src/use-cases/entregas-da-tarefa.ts";
import { receberMidiaDoBot } from "../../src/use-cases/midia-do-bot.ts";
import { aplicarLoteQuadro, type PedidoLote } from "../../src/use-cases/quadro.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_ANA, PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";
import { mp4, png } from "../fixtures/midia/construir.ts";

/**
 * XUM-40 no Postgres: o bot anexa a evidência no turno (anexar_midia → receberMidiaDoBot) e o comentário com `anexos`
 * prende os arquivos ao card e ao comentário; a leitura da tarefa traz as Entregas; a rota do card só serve o anexo da
 * própria tarefa; o varredor da mídia solta não apaga o que está no card.
 */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const ANA = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_ANA };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const md = new TextEncoder().encode("# Evidência XUM-40\n\n- antes: só link\n- depois: vídeo no card\n\n<script>alert(1)</script>\n");

async function montar(trx: Tx) {
  const sufixo = Math.random().toString(36).slice(2, 7);
  const nomeDoBot = `Xu ${sufixo}`;
  const bot = await agenteComConversa(trx, MARLON, { nome: nomeDoBot });
  const outro = await agenteComConversa(trx, MARLON, { nome: `Ou ${sufixo}` });
  const { deps, repos } = depsSobre(trx, MARLON);
  await repos.preferencias.gravar({ experimentos: { quadro: true } });
  const lote = (ops: OpQuadro[]) => aplicarLoteQuadro(deps, { autor: { tipo: "pessoa" }, anfitriaoId: bot.agenteId, executor: "catcher", ops });
  await lote([{ tipo: "criar_quadro" }, { tipo: "criar_tarefa", titulo: "T", status: "backlog" }, { tipo: "criar_tarefa", titulo: "U", status: "backlog" }]);
  const q = await repos.quadros.doAgente(bot.agenteId);
  const tarefas = await repos.quadros.tarefas(q!.id);
  const t = tarefas.find((x) => x.titulo === "T")!;
  const u = tarefas.find((x) => x.titulo === "U")!;
  // O turno vivo do bot (o anexar_midia sobe com o token dele).
  const turno = async (conversaId: string, agenteId: string) => {
    const tt = (await repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "grave a evidência", entradaConfianca: "confiavel", modelo: "m" }))!;
    await trx`update turnos set estado = 'despachando', lease_ate = now() + interval '5 minutes' where id = ${tt.id}`;
    return tt.id;
  };
  const turnoId = await turno(bot.conversaId, bot.agenteId);
  const subir = async (b: Uint8Array, nome: string, mime: string, plano = { turnoId, conversaId: bot.conversaId, machineId: "", pastaDoBot: "Xu" }) => {
    const cabecalho: CabecalhoMidia = { nome, caminhoRelativo: `Xu/evidencias/${nome}`, sha256: sha(b), mime };
    const r = (await receberMidiaDoBot(deps, { plano, cabecalho, conteudo: b, sha256Recebido: sha(b) })).data;
    if (!r.ok) throw new Error(`upload ${nome}: ${r.motivo}`);
    return r.id;
  };
  const comentar = (op: { texto: string; anexos?: string[]; tarefa?: string }, p: Partial<PedidoLote> = {}) =>
    comentarTarefa(deps, { autor: { tipo: "agente", agenteId: bot.agenteId }, anfitriaoId: bot.agenteId, executor: "catcher", ops: [], turnoId, conversaId: bot.conversaId, ...p }, { tipo: "comentar", tarefa: op.tarefa ?? "T", texto: op.texto, ...(op.anexos ? { anexos: op.anexos } : {}) });
  return { trx, bot, nomeDoBot, outro, deps, repos, t, u, turnoId, turno, subir, comentar };
}

describeIntegracao("entregas do bot dentro da tarefa (XUM-40)", () => {
  it("o comentário com anexos prende vídeo e markdown ao card; a leitura traz as Entregas e os arquivos do comentário", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const video = await m.subir(mp4(1280, 720, 30_000), "evidencia.mp4", "video/mp4");
      const relatorio = await m.subir(md, "README.md", "text/markdown");
      const solto = await m.subir(png(10, 10), "rascunho.png", "image/png");
      const r = await m.comentar({ texto: "/note evidência no card", anexos: [video, "README.md", "nao-existe.png"] });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      expect(r.data.entregas).toEqual({ presos: 2, faltando: ["nao-existe.png"] });
      const comentarioId = r.data.comentario!.id;

      const lido = (await verComentarios(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.t.id })).data;
      // Na ordem em que o bot listou (o vídeo primeiro), nas Entregas e no comentário.
      expect(lido.entregas.map((a) => a.id)).toEqual([video, relatorio]);
      expect(lido.entregas.find((a) => a.id === video)).toMatchObject({ nome: "evidencia.mp4", mime: "video/mp4", origem: "bot", largura: 1280, altura: 720, comentarioId, autorNome: m.nomeDoBot });
      expect(lido.entregas.find((a) => a.id === relatorio)).toMatchObject({ nome: "README.md", mime: "text/markdown" });
      expect(lido.entregas.some((a) => a.id === solto)).toBe(false);
      const c = lido.comentarios.find((x) => x.id === comentarioId)!;
      expect(c.anexos?.map((a) => a.id)).toEqual([video, relatorio]);
      // A outra tarefa do quadro não vê a entrega.
      expect((await verComentarios(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.u.id })).data.entregas).toEqual([]);
    });
  });

  it("a rota do card serve só o anexo da própria tarefa (inteiro e com Range); outra tarefa, o anexo solto e outra pessoa: não encontrado", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const b = mp4(640, 360, 5_000);
      const video = await m.subir(b, "evidencia.mp4", "video/mp4");
      const solto = await m.subir(png(10, 10), "rascunho.png", "image/png");
      const r = await m.comentar({ texto: "/note vídeo", anexos: ["evidencia.mp4"] });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      const alvo = { agenteId: m.bot.agenteId, tarefaId: m.t.id, anexoId: video };
      const inteiro = (await lerEntregaDaTarefa(m.deps, alvo)).data;
      expect(Buffer.compare(inteiro.bytes, Buffer.from(b))).toBe(0);
      const faixa = (await lerFaixaDaEntrega(m.deps, { ...alvo, faixa: () => ({ inicio: 0, fim: 9 }) })).data;
      expect(faixa && "bytes" in faixa ? [faixa.bytes.byteLength, faixa.faixa.total] : null).toEqual([10, b.byteLength]);
      const fora = (await lerFaixaDaEntrega(m.deps, { ...alvo, faixa: () => "invalida" })).data;
      expect(fora).toEqual({ invalida: b.byteLength });

      await expect(lerEntregaDaTarefa(m.deps, { ...alvo, tarefaId: m.u.id })).rejects.toMatchObject({ codigo: "nao_encontrado" });
      await expect(lerEntregaDaTarefa(m.deps, { ...alvo, anexoId: solto })).rejects.toMatchObject({ codigo: "nao_encontrado" });
      await expect(lerEntregaDaTarefa(m.deps, { ...alvo, agenteId: m.outro.agenteId })).rejects.toMatchObject({ codigo: "nao_encontrado" });
      await expect(lerEntregaDaTarefa(m.deps, { ...alvo, anexoId: "nao-e-uuid" })).rejects.toMatchObject({ codigo: "nao_encontrado" });
      // Outra pessoa do mesmo tenant: a RLS não deixa ver o card nem o anexo.
      // Revisão do PR #468: com o experimento desligado para ela, a recusa era nao_permitido e a RLS nunca era exercitada.
      await vincularEscopo(trx, ANA);
      const ana = depsSobre(trx, ANA);
      await ana.repos.preferencias.gravar({ experimentos: { quadro: true } });
      await expect(lerEntregaDaTarefa(ana.deps, alvo)).rejects.toMatchObject({ codigo: "nao_encontrado" });
      await expect(lerFaixaDaEntrega(ana.deps, { ...alvo, faixa: () => ({ inicio: 0, fim: 9 }) })).rejects.toMatchObject({ codigo: "nao_encontrado" });
      // Nem pelo repo direto: o anexo da outra pessoa não existe para ela.
      expect(await ana.repos.anexos.conteudo(video)).toBeNull();
      await vincularEscopo(trx, MARLON);
    });
  });

  it("só o bot entrega, e só o que ele anexou na conversa do turno: a pessoa e o id de outra conversa não prendem nada", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const turnoDoOutro = await m.turno(m.outro.conversaId, m.outro.agenteId);
      const doOutro = await m.subir(png(12, 12), "do-outro.png", "image/png", { turnoId: turnoDoOutro, conversaId: m.outro.conversaId, machineId: "", pastaDoBot: "Xu" });
      const meu = await m.subir(png(14, 14), "meu.png", "image/png");
      const r = await m.comentar({ texto: "/note tentativa", anexos: [doOutro] });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      expect(r.data.entregas).toEqual({ presos: 0, faltando: [doOutro] });
      const pessoa = await m.comentar({ texto: "/note pela pessoa", anexos: [meu] }, { autor: { tipo: "pessoa" }, turnoId: null });
      if (!pessoa.data.ok) throw new Error(pessoa.data.detalhe);
      expect(pessoa.data.entregas).toEqual({ presos: 0, faltando: [meu] });
      expect((await verComentarios(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.t.id })).data.entregas).toEqual([]);
    });
  });

  it("o varredor da mídia solta não apaga o que está no card (e a FK do card zera só o vínculo)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const noCard = await m.subir(png(16, 16), "print.png", "image/png");
      const solto = await m.subir(png(18, 18), "solto.png", "image/png");
      const r = await m.comentar({ texto: "/note print", anexos: ["print.png"] });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      // O turno acabou sem assentar (ninguém prendeu à fala): os dois estão soltos, só um no card.
      await trx`update turnos set estado = 'interrompido', motivo_interrupcao = 'parado_pela_pessoa' where id = ${m.turnoId}`;
      await criarRepos(trx, MARLON).anexos.apagarSoltosDoBot(new Date(Date.now() + 86_400_000));
      const ids = (await trx<{ id: string }[]>`select id from anexos where id = any(${[noCard, solto]}::uuid[])`).map((l) => l.id);
      expect(ids).toEqual([noCard]);
      const [fk] = await trx<{ def: string }[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'anexo_tarefa_fk'`;
      expect(fk!.def).toContain("ON DELETE SET NULL (quadro_tarefa_id)");
    });
  });

  // Revisão do PR #468: o SET NULL da FK zera só quadro_tarefa_id; com o CHECK exigindo entregue_em junto, excluir a
  // tarefa (ou remover o quadro, ou o bot) que tinha uma entrega falhava com check_violation e virava 500.
  it("excluir a tarefa com entregas: a tarefa sai, o anexo fica (sem vínculo com o card)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const video = await m.subir(mp4(320, 240, 2_000), "evidencia.mp4", "video/mp4");
      const r = await m.comentar({ texto: "/note vídeo", anexos: [video] });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      expect(await m.repos.quadros.apagarTarefa(m.t.id)).toBe(true);
      const [l] = await trx<{ quadro_tarefa_id: string | null }[]>`select quadro_tarefa_id from anexos where id = ${video}`;
      expect(l).toEqual({ quadro_tarefa_id: null });
    });
  });

  it("remover o quadro com entregas não falha (a cascata das tarefas e dos comentários zera os vínculos)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const print = await m.subir(png(20, 20), "print.png", "image/png");
      const r = await m.comentar({ texto: "/note print", anexos: [print] });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      expect(await m.repos.quadros.apagar(m.t.quadroId)).toBe(true);
      const [l] = await trx<{ quadro_tarefa_id: string | null; quadro_comentario_id: string | null }[]>`select quadro_tarefa_id, quadro_comentario_id from anexos where id = ${print}`;
      expect(l).toEqual({ quadro_tarefa_id: null, quadro_comentario_id: null });
    });
  });

  // QA-245 (r250): o bot entregou o arquivo errado (ou um print com dado sensível) e apaga o comentário que o entregou: o
  // arquivo saía do comentário, mas ficava nas Entregas do card (e servido pela rota) sem nenhum jeito de tirar — nem pela
  // tela nem pelo chat. Apagar o comentário solta do card o que ele entregou; o arquivo continua na fala do chat.
  it("apagar o comentário que entregou arquivos tira esses arquivos das Entregas (e a rota do card não serve mais)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const errado = await m.subir(png(22, 22), "errado.png", "image/png");
      const outro = await m.subir(png(24, 24), "certo.png", "image/png");
      const r1 = await m.comentar({ texto: "/note print errado", anexos: [errado] });
      const r2 = await m.comentar({ texto: "/note print certo", anexos: [outro] });
      if (!r1.data.ok || !r2.data.ok) throw new Error("comentar");
      const c1 = r1.data.comentario!.id;
      const p = { autor: { tipo: "agente" as const, agenteId: m.bot.agenteId }, anfitriaoId: m.bot.agenteId, executor: "catcher" as const, ops: [], turnoId: m.turnoId, conversaId: m.bot.conversaId };
      const r = await mudarComentario(m.deps, p, { tipo: "apagar_comentario", tarefa: "T", comentario: c1 });
      if (!r.data.ok) throw new Error(r.data.detalhe);
      const vista = (await verComentarios(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.t.id })).data;
      expect(vista.entregas.map((a) => a.id)).toEqual([outro]);
      await expect(lerEntregaDaTarefa(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.t.id, anexoId: errado })).rejects.toMatchObject({ codigo: "nao_encontrado" });
      // O arquivo continua existindo (é da fala do chat) e o bot pode entregá-lo de novo, aqui ou noutra tarefa.
      const [l] = await trx<{ n: number }[]>`select count(*)::int as n from anexos where id = ${errado}`;
      expect(l!.n).toBe(1);
      const r3 = await m.comentar({ texto: "/note agora na U", tarefa: "U", anexos: [errado] });
      expect(r3.data.ok && r3.data.entregas).toEqual({ presos: 1, faltando: [] });
    });
  });

  // Revisão do PR #468: um nome genérico (README.md) ou um id antigo da mesma conversa tirava a evidência do card de
  // outra tarefa e a levava para esta, sem aviso.
  it("o arquivo já entregue em outra tarefa não muda de card (vira faltando)", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await montar(trx);
      const relatorio = await m.subir(md, "README.md", "text/markdown");
      const r1 = await m.comentar({ texto: "/note relatório", anexos: ["README.md"] });
      if (!r1.data.ok) throw new Error(r1.data.detalhe);
      const r2 = await m.comentar({ texto: "/note relatório de novo", tarefa: "U", anexos: ["README.md", relatorio] });
      if (!r2.data.ok) throw new Error(r2.data.detalhe);
      expect(r2.data.entregas).toEqual({ presos: 0, faltando: ["README.md", relatorio] });
      expect((await verComentarios(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.t.id })).data.entregas.map((a) => a.id)).toEqual([relatorio]);
      expect((await verComentarios(m.deps, { agenteId: m.bot.agenteId, tarefaId: m.u.id })).data.entregas).toEqual([]);
      // Na mesma tarefa, entregar de novo continua valendo (vai para o comentário novo).
      const r3 = await m.comentar({ texto: "/note de novo aqui", anexos: [relatorio] });
      expect(r3.data.ok && r3.data.entregas).toEqual({ presos: 1, faltando: [] });
    });
  });
});
