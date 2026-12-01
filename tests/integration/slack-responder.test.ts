import { expect, it } from "vitest";
import { chaveMestraLocal } from "../../src/adapters/cofre/chave-mestra.ts";
import { criarChavesDoTenant } from "../../src/adapters/cofre/chaves-do-tenant.ts";
import { criarSlackFalso } from "../../src/adapters/slack/falso.ts";
import { criarRespostaNoSlack, TEXTO_NAO_TERMINOU, textoDaResposta } from "../../src/adapters/slack/responder.ts";
import { vincularEscopo } from "../../src/db/tx.ts";
import { criarRepos } from "../../src/repositories/index.ts";
import type { Escopo, Tx } from "../../src/shared/types.ts";
import type { SaidaAssentarTurno } from "../../src/use-cases/assentar-turno.ts";
import { guardarBotToken } from "../../src/use-cases/slack/segredos.ts";
import { depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/** ADR-200: a fala final do turno de uma conversa do Slack sai na thread certa, em mrkdwn, em partes, com o 429 tratado. */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const chaves = criarChavesDoTenant({ mestra: chaveMestraLocal("9a".repeat(32)) });

async function montar(trx: Tx, chaveThread: string, dm = false) {
  const { agenteId } = await agenteComConversa(trx, MARLON, { nome: "Elis" });
  const repos = criarRepos(trx, MARLON);
  const app = await repos.slack.criarApp({ agenteId, prefixo: "abcdefgh", hash: Buffer.alloc(32, 7) }, Date.now());
  if (!app) throw new Error("app");
  await repos.slack.mudarApp(app.id, { estado: "conectado", botUserId: "UB", teamId: "T1" });
  await guardarBotToken({ repos, escopo: MARLON, agora: () => Date.now() }, chaves, agenteId, "xoxb-elis");
  const conversa = await repos.conversas.criar({ tipo: "propria", agenteId });
  if (!conversa) throw new Error("conversa");
  await repos.slack.ligarThread({ appId: app.id, canalId: dm ? "D1" : "C1", chaveThread, conversaId: conversa.id, dm, canalNome: dm ? null : "produto" });
  return { repos, app, conversaId: conversa.id };
}

const saida = (conversaId: string, estado: "concluido" | "interrompido" = "concluido") =>
  ({ turno: { id: "t1", conversaId, estado }, tardia: false }) as unknown as SaidaAssentarTurno;
const entrega = (texto: string) => ({ turnoId: "t1", machineId: "m", seqLocal: 1, fala: { tipo: "texto" as const, texto }, resultado: {} as never });

describeIntegracao("bot no Slack: resposta na thread (ADR-200)", () => {
  it("a fala vira mrkdwn na thread do pedido, com o token do bot", async () => {
    await withRollback(MARLON, async (trx) => {
      const slack = criarSlackFalso();
      const m = await montar(trx, "100.1");
      const dentro = async <T,>(escopo: Escopo, fn: (d: ReturnType<typeof depsSobre>["deps"]) => Promise<T>) => {
        await vincularEscopo(trx, escopo);
        return fn(depsSobre(trx, escopo).deps);
      };
      const responder = criarRespostaNoSlack({ dentro, chaves, cliente: slack, agora: () => Date.now() });
      await responder(MARLON, { entrega: entrega("**Pronto**: veja [o PR](https://x.y/1)"), saida: saida(m.conversaId) });
      expect(slack.postadas).toEqual([expect.objectContaining({ botToken: "xoxb-elis", canal: "C1", threadTs: "100.1", texto: "*Pronto*: veja <https://x.y/1|o PR>" })]);
    });
  });

  it("DM sem thread responde direto; resposta longa vai em partes; 429 espera e tenta de novo", async () => {
    await withRollback(MARLON, async (trx) => {
      const slack = criarSlackFalso();
      const m = await montar(trx, "dm", true);
      const dentro = async <T,>(escopo: Escopo, fn: (d: ReturnType<typeof depsSobre>["deps"]) => Promise<T>) => {
        await vincularEscopo(trx, escopo);
        return fn(depsSobre(trx, escopo).deps);
      };
      const esperas: number[] = [];
      const responder = criarRespostaNoSlack({ dentro, chaves, cliente: slack, agora: () => Date.now(), dormir: async (ms) => void esperas.push(ms) });
      slack.falhar("postarMensagem", "ratelimited", 4);
      const longo = Array.from({ length: 30 }, (_, i) => `parágrafo ${i} ${"z".repeat(200)}`).join("\n\n");
      await responder(MARLON, { entrega: entrega(longo), saida: saida(m.conversaId) });
      expect(esperas).toEqual([4000]);
      expect(slack.postadas.length).toBeGreaterThan(1);
      expect(slack.postadas.every((p) => p.threadTs === null && p.canal === "D1")).toBe(true);
    });
  });

  it("conversa que não é do Slack, app desconectado ou turno tardio não postam nada", async () => {
    await withRollback(MARLON, async (trx) => {
      const slack = criarSlackFalso();
      const m = await montar(trx, "200.2");
      const outra = await agenteComConversa(trx, MARLON, { nome: "Vera" });
      const dentro = async <T,>(escopo: Escopo, fn: (d: ReturnType<typeof depsSobre>["deps"]) => Promise<T>) => {
        await vincularEscopo(trx, escopo);
        return fn(depsSobre(trx, escopo).deps);
      };
      const responder = criarRespostaNoSlack({ dentro, chaves, cliente: slack, agora: () => Date.now() });
      await responder(MARLON, { entrega: entrega("oi"), saida: saida(outra.conversaId) });
      await responder(MARLON, { entrega: entrega("oi"), saida: { ...saida(m.conversaId), tardia: true } as SaidaAssentarTurno });
      await m.repos.slack.mudarApp(m.app.id, { estado: "removido_no_slack" });
      await responder(MARLON, { entrega: entrega("oi"), saida: saida(m.conversaId) });
      expect(slack.postadas).toEqual([]);
    });
  });
});

it("o texto: a fala; sem fala e interrompido, o aviso; sem fala e concluído, nada", () => {
  expect(textoDaResposta({ estado: "concluido" }, { fala: { tipo: "texto", texto: " oi " } })).toBe("oi");
  expect(textoDaResposta({ estado: "interrompido" }, { fala: { tipo: "texto", texto: "" } })).toBe(TEXTO_NAO_TERMINOU);
  expect(textoDaResposta({ estado: "concluido" }, { fala: { tipo: "texto", texto: "" } })).toBeNull();
});
