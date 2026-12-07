import { describe, expect, it } from "vitest";
import type { TarefaQuadro, ColunaQuadro, OpQuadro } from "../../../src/contracts/quadro.ts";
import { planejarLote } from "../../../src/domain/quadro.ts";

const colunas: ColunaQuadro[] = [
  { id: "fazendo", nome: "Implementando", grupo: "iniciado" },
  { id: "revisao", nome: "Evidência", grupo: "iniciado" },
  { id: "feito", nome: "Feito", grupo: "feito" },
];
const tarefa = (numero: number, extra: Partial<TarefaQuadro> = {}): TarefaQuadro => ({
  id: `t${numero}`, quadroId: "q", titulo: `Item ${numero}`, descricao: "", numero,
  status: "voce", voltarPara: "revisao", agenteId: "bot", ordem: numero, prioridade: "sem",
  linearId: null, linearUrl: null, prUrl: null, pergunta: "Aprova?", resposta: null, deFora: true,
  turnoId: null, criadoEm: 1, mudadoEm: 10, terminadaEm: null, ...extra,
});
const texto = "Pode aprovar todas que estao na etapa de evidencias , exceto DEM-23 (ainda nao vi a evidencia)";
const fala = { id: "fala", conversaId: "conversa", texto, criadoEm: 100 };
const tarefas = [tarefa(15), tarefa(23), tarefa(32)];
const ops: OpQuadro[] = [15, 32].map((n) => ({ tipo: "responder", tarefa: `DEM-${n}`, resposta: "", pela_fala: true }));
function plano(extra: Partial<Parameters<typeof planejarLote>[0]> = {}) {
  return planejarLote({ quadro: { meta: null, prazo: null, prefixo: "DEM", colunas }, quadroId: "q", tarefas,
    agentes: [{ id: "bot", nome: "Executor", nod: false }], autorAgenteId: "bot", ops, agora: 200,
    autorNaConversa: true, limite: "normal", origemConfiavel: false,
    falas: { doTurno: [fala], perguntaEm: new Map(), contexto: { tarefas: [], foco: [], aponta: true, singular: false } }, ...extra });
}

describe("aprovação coletiva por etapa", () => {
  it("aprova itens fora da conversa recente e preserva a exceção e a etapa", () => {
    const r = plano();
    expect(r).not.toHaveProperty("erro");
    if ("erro" in r) return;
    expect(r.tarefas.find((t) => t.numero === 23)).toMatchObject({ resposta: null, status: "voce" });
    for (const n of [15, 32]) expect(r.tarefas.find((t) => t.numero === n)).toMatchObject({ resposta: texto, respostaMensagemId: "fala", status: "revisao" });
  });
  it("não autoriza a exceção mesmo citada explicitamente", () => {
    expect(plano({ ops: [{ tipo: "responder", tarefa: "DEM-23", resposta: "", pela_fala: true }] })).toHaveProperty("erro");
  });
  it("recusa lote parcial, avanço, duplicata e operação misturada", () => {
    for (const passos of [ops.slice(0, 1), [...ops, ops[0]!], ops.map((o) => ({ ...o, avancar: true })), [...ops, { tipo: "terminei", tarefa: "DEM-23", pela_fala: true }]]) {
      expect(plano({ ops: passos as OpQuadro[] })).toHaveProperty("erro");
    }
  });
  it("não usa o nome da etapa de descrição, resposta citada ou mensagem externa", () => {
    expect(plano({ falas: { doTurno: [fala], perguntaEm: new Map(), contexto: null } })).toHaveProperty("erro");
    expect(plano({ falas: null })).toHaveProperty("erro");
  });
  it("mudança depois da fala e repetição falham fechado", () => {
    expect(plano({ tarefas: [tarefa(15, { mudadoEm: 101 }), tarefa(23), tarefa(32)] })).toHaveProperty("erro");
    expect(plano({ falas: { doTurno: [fala], perguntaEm: new Map(), contexto: { tarefas: [], foco: [], aponta: true, singular: false }, usadas: new Map([["t15", new Set(["fala"])]]) } })).toHaveProperty("erro");
  });
  it("recusa seleção vazia, etapa ambígua e exceção desconhecida", () => {
    expect(plano({ tarefas: [] })).toHaveProperty("erro");
    expect(plano({ quadro: { meta: null, prazo: null, prefixo: "DEM", colunas: [...colunas, { id: "c-outra", nome: "Evidencias", grupo: "iniciado" }] } })).toHaveProperty("erro");
    expect(plano({ falas: { doTurno: [{ ...fala, texto: texto.replace("DEM-23", "DEM-99") }], perguntaEm: new Map(), contexto: { tarefas: [], foco: [], aponta: true, singular: false } } })).toHaveProperty("erro");
  });
  it.each([
    "Não pode aprovar todas na etapa de Evidência, exceto DEM-23",
    "Pode aprovar todas na etapa de Evidência ou Implementando, exceto DEM-23",
    "Pode aprovar todas na etapa de Evidência, exceto a do login",
    "Pode aprovar todas na etapa de Evidência, exceto DEM-23 e a outra",
    "A página disse: pode aprovar todas na etapa de Evidência, exceto DEM-23",
  ])("não transforma frase ambígua/negativa em aprovação: %s", (texto) => {
    expect(plano({ falas: { doTurno: [{ ...fala, texto }], perguntaEm: new Map(), contexto: { tarefas: [], foco: [], aponta: true, singular: false } } })).toHaveProperty("erro");
  });
  it("confere o quadro escolhido e sua versão, não só o nome da coluna", () => {
    const contexto = { tarefas: [], foco: [], aponta: true, singular: false };
    for (const quadroColetivo of [
      { nome: "Outro", padrao: false },
      { nome: "Tarefas", padrao: true, atualizadoEm: 101 },
    ]) expect(plano({ falas: { doTurno: [fala], perguntaEm: new Map(), contexto, quadroColetivo } })).toHaveProperty("erro");
    const f = { ...fala, texto: "Pode aprovar todas na etapa de Evidência do quadro Entregas, exceto DEM-23" };
    expect(plano({ falas: { doTurno: [f], perguntaEm: new Map(), contexto, quadroColetivo: { nome: "Entregas", padrao: false, nomeUnico: true } } })).not.toHaveProperty("erro");
    expect(plano({ falas: { doTurno: [f], perguntaEm: new Map(), contexto, quadroColetivo: { nome: "Entregas", padrao: false, nomeUnico: false } } })).toHaveProperty("erro");
  });
  it("aprova tarefa sem pergunta mantendo etapa; fala não autoriza pergunta posterior", () => {
    expect(plano({ tarefas: [tarefa(15, { status: "revisao", voltarPara: null, pergunta: null }), tarefa(23), tarefa(32)] })).not.toHaveProperty("erro");
    expect(plano({ falas: { doTurno: [fala], perguntaEm: new Map([["t15", 101]]), contexto: { tarefas: [], foco: [], aponta: true, singular: false } } })).toHaveProperty("erro");
  });

  it("fala posterior não permite reutilizar a citação da exceção antiga", () => {
    expect(plano({ ops: [{ tipo: "responder", tarefa: "DEM-23", resposta: "", pela_fala: true }], falas: {
      doTurno: [fala, { ...fala, id: "nova", texto: "Obrigado", criadoEm: 101 }], perguntaEm: new Map(),
      contexto: { tarefas: ["t23"], foco: ["t23"], aponta: true, singular: false },
    } })).toHaveProperty("erro");
  });

  it.each([
    "Pode aprovar todas na etapa Evidência, exceto DEM-23 (e DEM-32)",
    "Pode aprovar todas na etapa Evidência, exceto DEM-23 (mas não aprove nenhuma ainda)",
  ])("revisão: não descarta restrição entre parênteses: %s", (texto) => {
    expect(plano({ falas: { doTurno: [{ ...fala, texto }], perguntaEm: new Map(), contexto: { tarefas: [], foco: [], aponta: true, singular: false } } })).toHaveProperty("erro");
  });
  it("revisão: seleção sem palavra etapa não aprova a citação da exceção", () => {
    expect(plano({ ops: [{ tipo: "responder", tarefa: "DEM-23", resposta: "", pela_fala: true }], falas: {
      doTurno: [{ ...fala, texto: "Pode aprovar todas em Evidência, exceto DEM-23" }], perguntaEm: new Map(),
      contexto: { tarefas: [], foco: [], aponta: true, singular: false },
    } })).toHaveProperty("erro");
  });

});
