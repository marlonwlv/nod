import { expect, it } from "vitest";
import type { Tx } from "../../src/shared/types.ts";
import { avisarPessoa } from "../../src/use-cases/avisar-pessoa.ts";
import { pedirABot } from "../../src/use-cases/pedir-a-bot.ts";
import { contexto, depsSobre } from "../helpers/deps-l7.ts";
import { agenteComConversa } from "../helpers/fabricas.ts";
import { PESSOA_MARLON, TENANT_PADRAO } from "../helpers/ids.ts";
import { describeIntegracao } from "../helpers/integracao.ts";
import { withRollback } from "../helpers/with-rollback.ts";

/** QA r457: texto só de caracteres invisíveis (U+200B, U+2060, U+FEFF) passa pelo "vazio" das nativas do chat. */
const MARLON = { tenantId: TENANT_PADRAO, pessoaId: PESSOA_MARLON };
const AGORA = Date.parse("2026-12-08T20:00:00Z");
const INVISIVEL = "​⁠﻿";

async function turnoDe(trx: Tx, nome: string, origem: "rotina" | "conversa") {
  const a = await agenteComConversa(trx, MARLON, { nome });
  const { deps, repos } = depsSobre(trx, MARLON, { agora: () => AGORA });
  await repos.agentes.atualizarPerfil(a.agenteId, { confirmado: true });
  const t = await repos.turnos.enfileirar({ executor: "catcher", conversaId: a.conversaId, agenteId: a.agenteId, origem, prazoEm: AGORA + 600_000, profundidade: 0, entradaTexto: "faça", entradaConfianca: "confiavel", modelo: "sonnet", harness: "claude-cli", trabalhoId: null });
  return { a, deps, repos, turno: t! };
}

describeIntegracao("QA r457: texto só invisível nas nativas do chat", () => {
  it("avisar_pessoa com só invisível é recusado como texto_vazio e não grava aviso", async () => {
    await withRollback(MARLON, async (trx) => {
      const m = await turnoDe(trx, "Tuca", "rotina");
      const r = await avisarPessoa(m.deps, { ...contexto(m.a.agenteId, m.a.conversaId, m.turno.id), texto: INVISIVEL });
      const avisos = (await m.repos.mensagens.listarDaConversa(m.a.conversaId)).filter((x) => x.payload?.kind === "aviso_pessoa");
      expect(r.data).toMatchObject({ ok: false, erro: "texto_vazio" });
      expect(avisos).toHaveLength(0);
      // e o aviso de verdade do turno continua possível
      const ok = await avisarPessoa(m.deps, { ...contexto(m.a.agenteId, m.a.conversaId, m.turno.id), texto: "A NOD-12 entrou." });
      expect(ok.data).toMatchObject({ ok: true });
    });
  });

  it("pedir_a_bot com pedido só invisível é recusado e não abre turno no colega", async () => {
    await withRollback(MARLON, async (trx) => {
      const ada = await turnoDe(trx, "Ada", "conversa");
      const dev = await agenteComConversa(trx, MARLON, { nome: "Dev" });
      await ada.repos.agentes.atualizarPerfil(dev.agenteId, { confirmado: true });
      await expect(pedirABot(ada.deps, { turnoId: ada.turno.id, agenteId: ada.a.agenteId, conversaId: ada.a.conversaId, agente: "Dev", pedido: INVISIVEL })).rejects.toThrow("texto_vazio");
      const turnosDev = await trx<{ id: string; entrada_texto: string }[]>`select id, entrada_texto from turnos where agente_id = ${dev.agenteId}`;
      expect(turnosDev).toHaveLength(0);
    });
  });
});
