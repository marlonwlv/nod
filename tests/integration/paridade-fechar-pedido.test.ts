import { expect, it } from "vitest";
import { EXECUTORES } from "../../src/use-cases/acoes/index.ts";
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

async function turnoDe(d: Deps, agenteId: string, conversaId: string, extra: { entradaConfianca?: "confiavel" | "nao_confiavel" } = {}) {
  const turno = await d.repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fecha esse pedido", entradaConfianca: extra.entradaConfianca ?? "confiavel", modelo: "auto" });
  if (!turno) throw new Error("turno");
  return { turnoId: turno.id, agenteId, conversaId };
}

async function pergunta(d: Deps, agenteId: string, conversaId: string, frase: string) {
  const dec = await d.repos.decisoes.criar({ tipo: "pergunta", agenteId, conversaId, prazoDecisaoEm: Date.now() + DIA, frase });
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
