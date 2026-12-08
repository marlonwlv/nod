import { describe, expect, it } from "vitest";
import { criarAgente } from "../../../src/use-cases/criar-agente.ts";
import { emitirPlanoTurno } from "../../../src/use-cases/emitir-plano-turno.ts";
import { definirInteligenciaDoBot } from "../../../src/use-cases/inteligencia.ts";
import { depsEmMemoria, executar, MARLON } from "../../helpers/deps-l6.ts";

/**
 * XUM-61 (QA): a cota do navegador por tarefa conta o trabalho do quadro/frente (`plano.trabalhoId`); sem ele no plano,
 * cada turno da frente seria uma "tarefa" nova e dois bots da mesma frente abririam dois Chromes.
 */
describe("XUM-61: o plano do turno leva o trabalho dele", () => {
  const pronto = { estado: "pronto" as const, versao: "2.1.309", em: Date.now() };

  async function planoDe(comFrente: boolean) {
    const { deps } = depsEmMemoria(MARLON);
    const { data: bot } = await executar(deps, criarAgente, { dono: "pessoa", nome: "Frente" });
    await deps.repos.agentes.atualizarPerfil(bot.agente.id, { confirmado: true });
    await executar(deps, definirInteligenciaDoBot, { agenteId: bot.agente.id, pedido: { modo: "fixa", fixa: "claude-cli", escolhas: { "claude-cli": { modelo: "opus" } } } });
    const agente = (await deps.repos.agentes.buscar(bot.agente.id))!;
    const frente = comFrente ? await deps.repos.trabalhos.criar({ agenteId: agente.id, conversaId: bot.conversa.id, titulo: "Comparar preços", origem: "pessoa", rotinaId: null, forma: "frente" }) : null;
    const turno = (await deps.repos.turnos.enfileirar({ conversaId: bot.conversa.id, agenteId: agente.id, origem: "conversa", prazoEm: Date.now() + 86_400_000, profundidade: 0, entradaTexto: "compare", entradaConfianca: "confiavel", modelo: agente.modelo, harness: agente.harness, executor: "local", trabalhoId: frente?.id ?? null }))!;
    const { data } = await executar(deps, emitirPlanoTurno, { turnoId: turno.id, machineId: "maquina-1", executor: "local", harnesses: { "claude-cli": pronto } });
    return { plano: data, frenteId: frente?.id ?? null };
  }

  it("o turno da frente leva o trabalhoId; o turno da conversa não leva nenhum", async () => {
    const daFrente = await planoDe(true);
    expect(daFrente.frenteId).toEqual(expect.any(String));
    expect(daFrente.plano.trabalhoId).toBe(daFrente.frenteId);
    expect((await planoDe(false)).plano).not.toHaveProperty("trabalhoId");
  });
});
