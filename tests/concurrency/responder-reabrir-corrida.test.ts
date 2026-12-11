import { afterAll, beforeAll, expect, it } from "vitest";
import type { Agente } from "../../src/contracts/agente.ts";
import type { Conversa } from "../../src/contracts/conversa.ts";
import { abrirTxEscopada } from "../../src/db/tx.ts";
import { depsSobreTrx } from "../helpers/deps-l6.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { servidorCompleto, type ServidorCompleto } from "../helpers/servidor-completo.ts";
import { limparPessoaE2E } from "./limpeza-e2e.ts";

/**
 * QA r245 (família do QA-239): responder e reabrir o MESMO pedido ao mesmo tempo — Enter duplo, duas abas, o app do Mac e
 * a web, ou o `responder_pedido` do MCP junto com a tela. As duas transações leem o pedido aberto (ou vencido); a segunda
 * espera a trava da linha e o `update` condicional não acha mais nada. Isso virava `nao_permitido` ("nem dona nem
 * decisora", HTTP 403) quando o que aconteceu é que o pedido já saiu daquele estado (409).
 */
describeIntegracao("responder e reabrir o mesmo pedido em paralelo", () => {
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

  async function pedido(vencido = false): Promise<string> {
    const bot = await srv.json<{ agente: Agente; conversa: Conversa }>("POST", "agentes", { dono: "pessoa", nome: `Responder corrida ${agentes.length}`, titulo: "QA", descricao: "QA" });
    agentes.push(bot.agente.id);
    conversas.push(bot.conversa.id);
    return abrirTxEscopada(srv.db, escopo())(async (trx) => {
      const repos = depsSobreTrx(trx, escopo()).repos;
      const d = await repos.decisoes.criar({ tipo: "pergunta", agenteId: bot.agente.id, conversaId: bot.conversa.id, prazoDecisaoEm: vencido ? Date.now() - 1_000 : Date.now() + 86_400_000, frase: "Qual é o CNPJ da empresa?" });
      if (!d) throw new Error("decisão");
      if (vencido) await repos.decisoes.vencerPendentes(Date.now());
      return d.id;
    });
  }

  const resumo = (s: number[]) => s.join(",");

  it("8 respostas simultâneas no mesmo pedido: uma fecha, as outras ouvem 'já respondido' (409), nunca falta de permissão", async () => {
    const id = await pedido();
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => srv.chamar("POST", `decisoes/${id}/responder`, { texto: `12.345.678/0001-0${i}` })));
    const s = rs.map((r) => r.status);
    expect(s.filter((x) => x === 200), resumo(s)).toHaveLength(1);
    expect(s.filter((x) => x !== 200).every((x) => x === 409), resumo(s)).toBe(true);
  });

  it("responder junto com o ×: nenhum dos dois responde falta de permissão", async () => {
    for (let i = 0; i < 5; i++) {
      const id = await pedido();
      const [a, b] = await Promise.all([srv.chamar("POST", `decisoes/${id}/responder`, { texto: "12.345.678/0001-00" }), srv.chamar("POST", `decisoes/${id}/dispensar`)]);
      const s = [a.status, b.status];
      expect(s.filter((x) => x === 200), resumo(s)).toHaveLength(1);
      // O lado do × (dispensar) é o QA-239 (#477); aqui, a resposta que perde não pode ouvir falta de permissão.
      expect([200, 409], resumo(s)).toContain(a.status);
    }
  });

  it("8 Reabrir simultâneos no mesmo pedido vencido: um reabre, os outros ouvem 409", async () => {
    const id = await pedido(true);
    const rs = await Promise.all(Array.from({ length: 8 }, () => srv.chamar("POST", `decisoes/${id}/reabrir`)));
    const s = rs.map((r) => r.status);
    expect(s.filter((x) => x === 200 || x === 201), resumo(s)).toHaveLength(1);
    expect(s.filter((x) => x !== 200 && x !== 201).every((x) => x === 409), resumo(s)).toBe(true);
  });
});
