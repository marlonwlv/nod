import { expect, it } from "vitest";
import { EXECUTORES } from "../../src/use-cases/acoes/index.ts";
import { PEDIDO_FECHADO_PELA_PESSOA } from "../../src/use-cases/dispensar-decisao.ts";
import { fecharPedido } from "../../src/use-cases/fechar-pedido.ts";
import type { Deps } from "../../src/use-cases/tipos.ts";
import { depsSobreTrx, executar, MARLON } from "../helpers/deps-l6.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/**
 * XUM-43 (contrato de `cartoes.dispensar`, NOD-392): o × do cartão que espera a pessoa (POST decisoes/:id/dispensar, que
 * roda o executor EXECUTORES["cartoes.dispensar"]) e a ferramenta fechar_pedido do bot chegam ao MESMO estado — a decisão
 * decidida com desfecho dispensada, fora da Sua vez. A ferramenta só fecha pedido do próprio bot, e com mais de um aberto
 * devolve a lista sem fechar nada.
 */

const DIA = 86_400_000;
const LOGIN = "Preciso entrar em rh.leapy.com.br no meu navegador para continuar: preciso de uma sessão de admin para gravar o vídeo. A senha vai do cofre direto para a página; ela não passa por mim.";
const AJUDA = "Preciso de você no meu navegador: google.com pede para provar que é gente (CAPTCHA). Resolva na tela e devolva para mim.";

async function turnoDe(d: Deps, agenteId: string, conversaId: string, extra: { entradaConfianca?: "confiavel" | "nao_confiavel"; trabalhoId?: string } = {}) {
  const turno = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fecha esse pedido", entradaConfianca: extra.entradaConfianca ?? "confiavel", modelo: "auto", ...(extra.trabalhoId ? { trabalhoId: extra.trabalhoId } : {}) });
  if (!turno) throw new Error("turno");
  return { turnoId: turno.id, agenteId, conversaId };
}

async function pergunta(d: Deps, agenteId: string, conversaId: string, frase: string, turnoId?: string, tipo: "pergunta" | "falta_de_dado" | "permissao" = "pergunta") {
  const dec = await d.repos.decisoes.criar({ tipo, agenteId, conversaId, prazoDecisaoEm: Date.now() + DIA, frase, ...(turnoId ? { turnoId } : {}) });
  if (!dec) throw new Error("decisão");
  return dec;
}

const naSuaVez = async (d: Deps, id: string) => (await d.repos.decisoes.listarSuaVez(Date.now())).some((x) => x.id === id);

describeIntegracao("XUM-43: fechar o pedido que espera a pessoa (tela e chat)", () => {
  it("o × da tela e fechar_pedido deixam o pedido no mesmo estado: decidida, dispensada, fora da Sua vez", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton fechar" });
      const pelaTela = await pergunta(d, milton.agenteId, milton.conversaId, AJUDA);
      const tela = await executar(d, EXECUTORES["cartoes.dispensar"], { decisaoId: pelaTela.id });
      const peloChat = await pergunta(d, milton.agenteId, milton.conversaId, LOGIN);
      const ctx = await turnoDe(d, milton.agenteId, milton.conversaId);
      const chat = await executar(d, fecharPedido, ctx);
      expect(chat.data).toMatchObject({ ok: true, fechado: { decisao_id: peloChat.id, frase: expect.stringContaining("rh.leapy.com.br") } });
      const depoisTela = await d.repos.decisoes.buscar(pelaTela.id);
      const depoisChat = await d.repos.decisoes.buscar(peloChat.id);
      for (const x of [tela.data.decisao, depoisTela, depoisChat]) expect(x).toMatchObject({ estado: "decidida", desfecho: { tipo: "dispensada", antes: "pendente" } });
      expect(await naSuaVez(d, pelaTela.id)).toBe(false);
      expect(await naSuaVez(d, peloChat.id)).toBe(false);
      // Fechado, não há outro: a ferramenta diz que não há pedido aberto e nada muda.
      expect((await executar(d, fecharPedido, ctx)).data).toMatchObject({ ok: false, erro: "sem_pedido_aberto" });
    });
  });

  it("não fecha pedido de outro bot, nem com o decisao_id dele", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton outro" });
      const ada = await agenteComConversa(trx, MARLON, { nome: "Ada outro" });
      const daAda = await pergunta(d, ada.agenteId, ada.conversaId, LOGIN);
      const ctx = await turnoDe(d, milton.agenteId, milton.conversaId);
      expect((await executar(d, fecharPedido, ctx)).data).toMatchObject({ ok: false, erro: "sem_pedido_aberto" });
      expect((await executar(d, fecharPedido, { ...ctx, decisao_id: daAda.id })).data).toMatchObject({ ok: false, erro: "nao_encontrado" });
      expect(await d.repos.decisoes.buscar(daAda.id)).toMatchObject({ estado: "pendente" });
      expect(await naSuaVez(d, daAda.id)).toBe(true);
    });
  });

  it("com mais de um aberto devolve a lista sem fechar; com o decisao_id fecha só aquele", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton dois" });
      const login = await pergunta(d, milton.agenteId, milton.conversaId, LOGIN);
      const captcha = await pergunta(d, milton.agenteId, milton.conversaId, AJUDA);
      const ctx = await turnoDe(d, milton.agenteId, milton.conversaId);
      const lista = await executar(d, fecharPedido, ctx);
      expect(lista.data.ok && "abertos" in lista.data ? lista.data.abertos.map((a) => a.decisao_id).sort() : null).toEqual([login.id, captcha.id].sort());
      expect(await naSuaVez(d, login.id)).toBe(true);
      expect(await naSuaVez(d, captcha.id)).toBe(true);
      expect((await executar(d, fecharPedido, { ...ctx, decisao_id: captcha.id })).data).toMatchObject({ ok: true, fechado: { decisao_id: captcha.id } });
      expect(await naSuaVez(d, captcha.id)).toBe(false);
      expect(await d.repos.decisoes.buscar(login.id)).toMatchObject({ estado: "pendente" });
    });
  });

  // Revisão do PR #460 (alto): o pedido de OUTRO fio (uma frente, com a sessão dela) fechado pela conversa principal
  // acorda o fio que pediu com PEDIDO_FECHADO_PELA_PESSOA; sem isso a frente ficava esperando para sempre. O pedido do
  // MESMO fio continua sem retomada: o bot já está no turno em que a pessoa pediu.
  it("pedido de outra frente: fechar_pedido acorda o fio que pediu; do mesmo fio, sem segunda retomada", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton frente" });
      const frente = (await d.repos.trabalhos.criar({ agenteId: milton.agenteId, conversaId: milton.conversaId, titulo: "frente", origem: "pessoa", forma: "frente" }))!;
      const daFrente = await turnoDe(d, milton.agenteId, milton.conversaId, { trabalhoId: frente.id });
      const loginDaFrente = await pergunta(d, milton.agenteId, milton.conversaId, LOGIN, daFrente.turnoId);
      const principal = await turnoDe(d, milton.agenteId, milton.conversaId);
      expect((await executar(d, fecharPedido, { ...principal, decisao_id: loginDaFrente.id })).data).toMatchObject({ ok: true, fechado: { decisao_id: loginDaFrente.id } });
      const retomada = await d.repos.turnos.retomadaNaFila(daFrente.turnoId);
      expect(retomada?.entradaTexto).toContain(PEDIDO_FECHADO_PELA_PESSOA);
      expect(retomada?.trabalhoId).toBe(frente.id);

      const doPrincipal = await turnoDe(d, milton.agenteId, milton.conversaId);
      const loginDoPrincipal = await pergunta(d, milton.agenteId, milton.conversaId, AJUDA, doPrincipal.turnoId);
      const agora = await turnoDe(d, milton.agenteId, milton.conversaId);
      expect((await executar(d, fecharPedido, { ...agora, decisao_id: loginDoPrincipal.id })).data).toMatchObject({ ok: true });
      expect(await d.repos.turnos.retomadaNaFila(doPrincipal.turnoId)).toBeNull();
    });
  });

  // Revisão do PR #460 (médio): no caminho real, a mensagem "fecha esse pedido" já dispensou o login ao seguir conversando
  // (ADR-191) antes do turno nascer. A ferramenta não acha aberto e não pode mandar o bot dizer "não há pedido" como se
  // nada tivesse acontecido: diz que ele já fechou.
  it("depois de seguir conversando (ADR-191), sem aberto: a instrução diz que o pedido já fechou", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton seguiu" });
      const login = await pergunta(d, milton.agenteId, milton.conversaId, LOGIN);
      await d.repos.decisoes.dispensarAoSeguir(login.id, { por: MARLON.pessoaId, agora: Date.now(), antes: "pendente" });
      const ctx = await turnoDe(d, milton.agenteId, milton.conversaId);
      const r = await executar(d, fecharPedido, ctx);
      expect(r.data).toMatchObject({ ok: false, erro: "sem_pedido_aberto" });
      expect(r.data.instrucao).toMatch(/já (está|foi) fechad/u);
    });
  });

  // QA-240 (r244): pedir_a_pessoa cria três tipos (pergunta, falta_de_dado, permissao) e o × da tela fecha os três. Pelo
  // chat, só 'pergunta' era visto: o "falta um dado" de uma frente caía em sem_pedido_aberto, cuja instrução manda o bot
  // dizer que o pedido "já está fechado" — e o cartão seguia aberto na Sua vez.
  it("falta_de_dado e permissao de outra frente: fechar_pedido fecha como o ×, sem dizer 'já fechado' com o cartão aberto", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton tipos" });
      const frente = (await d.repos.trabalhos.criar({ agenteId: milton.agenteId, conversaId: milton.conversaId, titulo: "frente", origem: "pessoa", forma: "frente" }))!;
      const daFrente = await turnoDe(d, milton.agenteId, milton.conversaId, { trabalhoId: frente.id });
      const dado = await pergunta(d, milton.agenteId, milton.conversaId, "Falta o CNPJ da empresa para emitir a nota.", daFrente.turnoId, "falta_de_dado");
      const principal = await turnoDe(d, milton.agenteId, milton.conversaId);
      expect((await executar(d, fecharPedido, principal)).data).toMatchObject({ ok: true, fechado: { decisao_id: dado.id } });
      expect(await naSuaVez(d, dado.id)).toBe(false);
      const perm = await pergunta(d, milton.agenteId, milton.conversaId, "Posso apagar os rascunhos antigos da pasta?", daFrente.turnoId, "permissao");
      const outro = await turnoDe(d, milton.agenteId, milton.conversaId);
      expect((await executar(d, fecharPedido, { ...outro, decisao_id: perm.id })).data).toMatchObject({ ok: true, fechado: { decisao_id: perm.id } });
      expect(await d.repos.decisoes.buscar(perm.id)).toMatchObject({ estado: "decidida", desfecho: { tipo: "dispensada" } });
    });
  });

  it("turno com conteúdo de fora (ou a pedido de outro) não fecha: uma página lida não encerra o pedido", async () => {
    await withRollback(MARLON, async (trx) => {
      const d = depsSobreTrx(trx, MARLON);
      const milton = await agenteComConversa(trx, MARLON, { nome: "Milton fora" });
      const login = await pergunta(d, milton.agenteId, milton.conversaId, LOGIN);
      const ctx = await turnoDe(d, milton.agenteId, milton.conversaId, { entradaConfianca: "nao_confiavel" });
      expect((await executar(d, fecharPedido, ctx)).data).toMatchObject({ ok: false, erro: "fora_do_turno" });
      expect(await d.repos.decisoes.buscar(login.id)).toMatchObject({ estado: "pendente" });
    });
  });
});
