import { afterAll, beforeAll, expect, it } from "vitest";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { fecharPedido } from "../../src/use-cases/fechar-pedido.ts";
import { depsSobreTrx, executar } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA r243: fechar o MESMO pedido duas vezes ao mesmo tempo — duplo clique no ×, duas abas, ou o × da tela junto com o
 * fechar_pedido do bot (XUM-43). As duas transações leem o pedido aberto; a segunda espera a trava da linha e o `update`
 * condicional (estado = antes) não acha mais nada. Antes, isso virava `nao_permitido` ("nem dona nem decisora", HTTP 403)
 * — a tela mostrava falta de permissão e o bot ouvia que não podia — quando o que aconteceu é que o pedido já fechou.
 */
describeIntegracao("fechar o mesmo pedido em paralelo", () => {
  let srv: ServidorCompleto;
  const agentes: string[] = [];
  const conversas: string[] = [];
  const escopo = () => ({ tenantId: srv.pessoa.tenantId, pessoaId: srv.pessoa.pessoaId });
  beforeAll(async () => { srv = await servidorCompleto(); });
  afterAll(async () => {
    if (!srv) return;
    await srv.fechar();
    await limparPessoaE2E(srv.db, srv.dbDono, srv.pessoa, { agentes, conversas });
    await srv.desligar();
  });

  async function pedidoAberto(): Promise<{ agenteId: string; conversaId: string; decisaoId: string }> {
    const bot = await srv.json<{ agente: Agente; conversa: Conversa }>("POST", "agentes", { dono: "pessoa", nome: `Fechar corrida ${agentes.length}`, titulo: "QA", descricao: "QA" });
    agentes.push(bot.agente.id);
    conversas.push(bot.conversa.id);
    const decisaoId = await abrirTxEscopada(srv.db, escopo())(async (trx) => {
      const d = await depsSobreTrx(trx, escopo()).repos.decisoes.criar({ tipo: "pergunta", agenteId: bot.agente.id, conversaId: bot.conversa.id, prazoDecisaoEm: Date.now() + 86_400_000, frase: "Preciso entrar em rh.exemplo.com no meu navegador para continuar." });
      if (!d) throw new Error("decisão");
      return d.id;
    });
    return { agenteId: bot.agente.id, conversaId: bot.conversa.id, decisaoId };
  }

  it("8 × simultâneos no mesmo pedido: nenhum responde falta de permissão", async () => {
    const { decisaoId } = await pedidoAberto();
    const rs = await Promise.all(Array.from({ length: 8 }, () => srv.chamar("POST", `decisoes/${decisaoId}/dispensar`)));
    const status = rs.map((r) => r.status);
    expect(status.filter((s) => s === 200)).toHaveLength(1);
    // Quem chegou depois ouve "já não está aberto" (409), que a tela já trata como resultado (limpar-vencidos.ts, jaSaiu).
    expect(status.filter((s) => s !== 200).every((s) => s === 409), `status ${status.join(",")}`).toBe(true);
  });

  it("× da tela junto com fechar_pedido do bot: o bot não ouve que não tem permissão", async () => {
    for (let i = 0; i < 5; i++) {
      const { agenteId, conversaId, decisaoId } = await pedidoAberto();
      const turnoId = await abrirTxEscopada(srv.db, escopo())(async (trx) => {
        const t = await depsSobreTrx(trx, escopo()).repos.turnos.enfileirar({ executor: "catcher", conversaId, agenteId, origem: "conversa", prazoEm: Date.now() + 600_000, profundidade: 0, entradaTexto: "fecha esse pedido", entradaConfianca: "confiavel", modelo: "auto" });
        if (!t) throw new Error("turno");
        return t.id;
      });
      const chat = abrirTxEscopada(srv.db, escopo())((trx) => executar(depsSobreTrx(trx, escopo()), fecharPedido, { turnoId, agenteId, conversaId, decisao_id: decisaoId }));
      const tela = srv.chamar("POST", `decisoes/${decisaoId}/dispensar`);
      const [rChat, rTela] = await Promise.allSettled([chat, tela]);
      const erroChat = rChat.status === "rejected" ? String((rChat.reason as { codigo?: string })?.codigo ?? rChat.reason) : "";
      expect(erroChat, `chat: ${erroChat}`).not.toMatch(/nao_permitido/);
      if (rTela.status === "fulfilled") expect([200, 409]).toContain(rTela.value.status);
      const ok = (rChat.status === "fulfilled" && (rChat.value.data as { ok?: boolean }).ok === true ? 1 : 0) + (rTela.status === "fulfilled" && rTela.value.status === 200 ? 1 : 0);
      expect(ok).toBe(1);
    }
  });
});
