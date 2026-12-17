import { describe, expect, it } from "vitest";
import type { TarefaQuadro, ColunaQuadro, OpQuadro } from "../../../src/contracts/quadro.ts";
import { planejarLote } from "../../../src/domain/quadro.ts";

// QA-242: a detecção da aprovação coletiva (XUM-33) pegava frases comuns de aprovação pela conversa ("aprova todas",
// "aprovo tudo", "ADA-2 aprovado, valeu por todas as correções") e recusava com "não consegui determinar a seleção
// coletiva", sem aprovar nada. Antes do #459 essas falas aprovavam as tarefas citadas pela conversa.
const colunas: ColunaQuadro[] = [
  { id: "fazendo", nome: "Implementando", grupo: "iniciado" },
  { id: "revisao", nome: "Evidência", grupo: "iniciado" },
  { id: "feito", nome: "Feito", grupo: "feito" },
];
const tarefa = (numero: number): TarefaQuadro => ({
  id: `t${numero}`, quadroId: "q", titulo: `Item ${numero}`, descricao: "", numero,
  status: "voce", voltarPara: "revisao", agenteId: "bot", ordem: numero, prioridade: "sem",
  linearId: null, linearUrl: null, prUrl: null, pergunta: "Aprova?", resposta: null, deFora: false,
  turnoId: null, criadoEm: 1, mudadoEm: 10, terminadaEm: null,
});
const tarefas = [tarefa(2), tarefa(3)];
function plano(texto: string, numeros: number[], contexto: { tarefas: string[]; foco: string[]; singular: boolean; aponta: boolean }) {
  const ops: OpQuadro[] = numeros.map((n) => ({ tipo: "responder", tarefa: `ADA-${n}`, resposta: "", pela_fala: true }));
  return planejarLote({ quadro: { meta: null, prazo: null, prefixo: "ADA", colunas }, quadroId: "q", tarefas,
    agentes: [{ id: "bot", nome: "Ada", nod: false }], autorAgenteId: "bot", ops, agora: 200,
    autorNaConversa: true, limite: "normal", origemConfiavel: false,
    falas: { doTurno: [{ id: "fala", conversaId: "c", texto, criadoEm: 100 }], perguntaEm: new Map(), contexto,
      quadroColetivo: { nome: "Tarefas", padrao: true, atualizadoEm: 50, nomeUnico: true } } });
}

describe("QA-242: aprovação comum não vira seleção coletiva por etapa", () => {
  it.each([
    ["aprova todas", [2, 3]],
    ["aprovo todos", [2, 3]],
    ["pode aprovar todas", [2, 3]],
  ])("plural pela conversa: %s", (texto, numeros) => {
    const r = plano(texto, numeros, { tarefas: ["t2", "t3"], foco: ["t2", "t3"], singular: false, aponta: true });
    expect(r).not.toHaveProperty("erro");
  });
  it.each([
    "ADA-2 aprovado, valeu por todas as correções",
    "ADA-2 aprovada, menos mal que deu tempo",
    "aprovo a ADA-2, ficou tudo certo",
  ])("tarefa citada: %s", (texto) => {
    const r = plano(texto, [2], { tarefas: ["t2"], foco: ["t2"], singular: true, aponta: true });
    expect(r).not.toHaveProperty("erro");
  });
});

describe("QA-242: a exceção com código continua falhando fechado", () => {
  it.each(["aprova todas, menos ADA-3", "pode aprovar todas em Evidência, exceto ADA-3"])("%s", (texto) => {
    const r = plano(texto, [2, 3], { tarefas: ["t2", "t3"], foco: ["t2", "t3"], singular: false, aponta: true });
    expect(r).toHaveProperty("erro");
  });
});
