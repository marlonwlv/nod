import { describe, expect, it } from "vitest";
import type { ConversaDto } from "../../../src/contracts/api.ts";
import type { Mensagem } from "../../../src/contracts/mensagem.ts";
import { estadoInicial, reduzir, type Estado } from "../../../web/estado/reducer.ts";
import { ATIVIDADE_VAZIA, comTexto } from "../../../web/lib/atividade.ts";
import { FALA_ORFA_MS, FALA_SAINDO_MS } from "../../../web/lib/fala-viva.ts";
import { blocosAoVivo, blocosDoHistorico } from "../../../web/telas/conversa.ts";

/**
 * C1 e C2 (definido em 2026-11-12, fase 0 da migração do front): a fala do meio do turno não troca de chave nem de região
 * enquanto não vira gravada (o nó é o mesmo, nada anima de novo), e o retrato só sai quando a gravada está na conversa.
 */
const C = "c1";
const AGORA = Date.parse("2026-11-12T12:00:00Z");
const conversa = (mensagens: Mensagem[]): ConversaDto => ({
  conversa: { tenantId: "t", id: C, ownerId: "p", visibility: "privado", tipo: "propria", agenteId: "a", salaId: null, sessaoCli: null, criadoEm: 1 } as never,
  mensagens, turnosPendentes: [], turnosEmCurso: [{ id: "t1" }] as never, turnosCancelados: [], propostas: [], fios: [],
});
const gravada = (texto: string): Mensagem => ({ tenantId: "t", id: `m-${texto}`, conversaId: C, turnoId: "t1", autoria: { autor_tipo: "agente", autor_id: "a" } as Mensagem["autoria"], kind: "texto", texto, payload: null, confianca: "confiavel", parcial: false, criadoEm: AGORA + 1 });

function comTurno(): Estado {
  const base = reduzir(estadoInicial, { tipo: "hidratar-conversa", conversa: conversa([]), agora: AGORA - 1000 });
  return {
    ...base, agora: AGORA, sessao: { pessoaId: "p", tenantId: "t" } as never,
    frota: { agentes: [{ id: "a", nome: "Ada", conversaId: C, cor: "blue", forma: "square" }] } as never,
    turnosVivos: { t1: { turnoId: "t1", conversaId: C, estado: "rodando", executor: null, machineId: null, desde: AGORA - 5000 } },
    atividades: { [C]: { t1: comTexto(ATIVIDADE_VAZIA, "Primeira parte.") } },
  };
}
const fala = (e: Estado, agora: number): Estado => reduzir(e, { tipo: "frame", frame: { tipo: "turno.fala", dados: { turnoId: "t1", conversaId: C } } as never, agora });
const chaves = (e: Estado): string[] => blocosAoVivo(e.conversas[C]!, e).map((b) => b.chave);
const relida = (e: Estado, ms: Mensagem[], agora: number): Estado => reduzir(e, { tipo: "hidratar-conversa", conversa: conversa(ms), agora });

describe("C1: a fala do meio fica com a chave até virar gravada", () => {
  it("o retrato herda a chave (e o nó) da fala viva; a fala que recomeça é o único bloco novo", () => {
    const e = comTurno();
    expect(chaves(e)).toEqual(["vivo:t1"]);
    const meio = fala(e, AGORA);
    // O texto "Primeira parte." continua no bloco vivo:t1 (o mesmo nó): nem troca de região nem anima de novo.
    const blocos = blocosAoVivo(meio.conversas[C]!, meio);
    expect(blocos.map((b) => b.chave)).toEqual(["vivo:t1", "vivo:t1:1"]);
    expect(blocos[0]!.html).toContain("Primeira parte.");
    // A fala viva seguinte ocupa o bloco novo, e a chave do retrato não muda com ela; o texto cru segue oculto.
    const depois = { ...meio, atividades: { [C]: { t1: comTexto(ATIVIDADE_VAZIA, "Segunda parte.") } } };
    expect(chaves(depois)).toEqual(["vivo:t1", "vivo:t1:1"]);
    expect(blocosAoVivo(depois.conversas[C]!, depois)[1]!.html).toContain("Digitando…");
    expect(blocosAoVivo(depois.conversas[C]!, depois)[1]!.html).not.toContain("Segunda parte.");
  });

  it("a releitura que traz a gravada tira só o retrato: a fala viva segue com a chave dela (o nó não troca)", () => {
    const meio = fala(comTurno(), AGORA);
    const com = relida(meio, [gravada("Primeira parte.")], AGORA + 300);
    expect(chaves(com)).toEqual(["vivo:t1:1"]);
    expect(blocosDoHistorico(com.conversas[C]!, com).map((b) => b.chave)).toContain("m-Primeira parte.");
  });
});

describe("C2: o retrato só sai quando a gravada está na conversa", () => {
  it("com o turno vivo, o retrato não vence aos 15 s (nem com o tick, nem desenhando)", () => {
    const meio = fala(comTurno(), AGORA);
    const tarde = reduzir(meio, { tipo: "tick", agora: AGORA + FALA_SAINDO_MS * 4 });
    expect(chaves(tarde)).toEqual(["vivo:t1", "vivo:t1:1"]);
  });

  it("a releitura que saiu antes da gravada não tira o retrato; a que a traz, tira", () => {
    const meio = fala(comTurno(), AGORA);
    const semEla = relida(meio, [], AGORA + 20_000);
    expect(chaves(semEla)).toEqual(["vivo:t1", "vivo:t1:1"]);
    expect(chaves(relida(semEla, [gravada("Primeira parte.")], AGORA + 21_000))).toEqual(["vivo:t1:1"]);
  });

  it("lê primeiro a conversa da tela: com a gravada já nela, uma resposta velha (sem ela) também tira o retrato", () => {
    const meio = fala(comTurno(), AGORA);
    // A gravada chegou por outra leitura (a tela já a tem) e o retrato ficou de um instante antes.
    const naTela: Estado = { ...meio, conversas: { ...meio.conversas, [C]: { ...meio.conversas[C]!, mensagens: [gravada("Primeira parte.")] } } };
    expect(chaves(reduzir(naTela, { tipo: "tick", agora: AGORA + 100 }))).toEqual(["vivo:t1:1"]);
  });

  it("o órfão (turno acabado, nenhuma gravada) sai em FALA_ORFA_MS", () => {
    const meio = fala(comTurno(), AGORA);
    const fim = reduzir(meio, { tipo: "frame", frame: { tipo: "turno.interrompido", dados: { turnoId: "t1", conversaId: C } } as never, agora: AGORA + 100 });
    expect(Object.keys(reduzir(fim, { tipo: "tick", agora: AGORA + FALA_ORFA_MS - 1 }).falasSaindo?.[C] ?? {})).not.toHaveLength(0);
    expect(reduzir(fim, { tipo: "tick", agora: AGORA + FALA_ORFA_MS + 200 }).falasSaindo?.[C]).toBeUndefined();
  });
});

// 2026-11-22 (teste do dono): o turno que virou tarefa no meio (a rede) sai do ao vivo do chat; o da pessoa fica.
describe("o turno que a rede tirou do chat", () => {
  it("depois de \"Virou a tarefa …\", o ao vivo dele some do chat", () => {
    const e = comTurno();
    expect(chaves(e).length).toBeGreaterThan(0);
    const virou: Mensagem = { ...gravada("Virou a tarefa Descobre o filme"), id: "m-virou", kind: "sistema", payload: { kind: "trabalho_aberto", origem: "rede", titulo: "Descobre o filme", trabalhoId: "tb1" } as never };
    const depois = relida(e, [virou], AGORA + 10);
    expect(blocosAoVivo(depois.conversas[C]!, { ...depois, turnosVivos: e.turnosVivos, atividades: e.atividades })).toEqual([]);
  });
});

// 2026-11-28 (relato do dono, print): depois de "Seguiu numa tarefa para o chat ficar livre", o chat principal seguia com o
// indicador do bot ("Rodando no terminal") embaixo do cartão da tarefa. A releitura que já não trazia o turno (o dono não
// trabalha mais na conversa: o turno foi com a tarefa) congelava o indicador num retrato; a seguinte o trazia de volta, já
// com `trabalhoId`, e o retrato ficava enquanto a tarefa rodava, porque o turno continuava vivo.
describe("o status da tarefa não vaza na conversa principal", () => {
  const virou: Mensagem = { ...gravada("Virou a tarefa Eu troquei onde você roda"), id: "m-virou", kind: "sistema", destino: "anexo", payload: { kind: "trabalho_aberto", origem: "rede", titulo: "Eu troquei onde você roda", trabalhoId: "tb1" } as never };
  const emCursoNaTarefa = { id: "t1", estado: "despachando", desde: AGORA - 5000, mensagemId: null, trabalhoId: "tb1", origem: "conversa", despachadoEm: AGORA - 5000, agenteId: "a" };
  const relidaCom = (e: Estado, ms: Mensagem[], emCurso: unknown[], agora: number): Estado => reduzir(e, { tipo: "hidratar-conversa", conversa: { ...conversa(ms), turnosEmCurso: emCurso as never }, agora });
  const semTexto = (): Estado => ({ ...comTurno(), atividades: { [C]: { t1: { ...ATIVIDADE_VAZIA, emUso: { texto: "Rodando um comando", frentes: false } } } } });

  it("a releitura que desmente o turno promovido e a que o traz de volta como da tarefa não deixam indicador no chat", () => {
    const e = semTexto();
    expect(blocosAoVivo(e.conversas[C]!, e).map((b) => b.html).join("")).toContain("fala-viva");
    // 1ª releitura: o turno já não está entre os da conversa (o dono não trabalha mais nela), a linha da rede ainda não veio.
    const desmentido = relidaCom(e, [], [], AGORA + 100);
    // 2ª releitura: a linha "Seguiu numa tarefa" e o turno de volta, agora da tarefa (vinculado na promoção).
    const depois = relidaCom(desmentido, [virou], [emCursoNaTarefa], AGORA + 200);
    expect(depois.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(blocosAoVivo(depois.conversas[C]!, depois).map((b) => b.html).join("")).not.toContain("fala-viva");
    // E não volta com o tempo: a tarefa segue rodando minutos depois.
    const tarde = reduzir(depois, { tipo: "tick", agora: AGORA + 9 * 60_000 });
    expect(tarde.falasSaindo?.[C]).toBeUndefined();
  });

  it("o turno que a releitura diz ser de uma tarefa vira da tarefa, e o retrato dele sai", () => {
    const e = semTexto();
    const depois = relidaCom(e, [virou], [emCursoNaTarefa], AGORA + 100);
    expect(depois.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(blocosAoVivo(depois.conversas[C]!, depois)).toEqual([]);
  });

  it("o retrato de um turno que virou tarefa não aparece no chat, mesmo antes da releitura marcar o turno", () => {
    const e = semTexto();
    const desmentido = relidaCom(e, [], [], AGORA + 100);
    expect(Object.keys(desmentido.falasSaindo?.[C] ?? {})).toHaveLength(1);
    // A linha da rede chegou (por outra leitura) e o turno ainda não voltou: a tela já sabe que ele é da tarefa.
    const comLinha: Estado = { ...desmentido, conversas: { ...desmentido.conversas, [C]: { ...desmentido.conversas[C]!, mensagens: [virou] } } };
    expect(blocosAoVivo(comLinha.conversas[C]!, comLinha).map((b) => b.html).join("")).not.toContain("fala-viva");
  });

  it("o turno da conversa que de fato roda continua com o indicador", () => {
    const e = semTexto();
    const relido = relidaCom(e, [], [{ ...emCursoNaTarefa, trabalhoId: null }], AGORA + 100);
    expect(relido.turnosVivos.t1?.trabalhoId ?? null).toBeNull();
    expect(blocosAoVivo(relido.conversas[C]!, relido).map((b) => b.html).join("")).toContain("fala-viva");
  });
});

describe("a leitura da tarefa marca o turno promovido", () => {
  it("o turno vivo da tarefa que a web via como da conversa passa a ser dela, e o retrato sai", () => {
    const e: Estado = { ...comTurno(), atividades: { [C]: { t1: { ...ATIVIDADE_VAZIA, emUso: { texto: "Rodando um comando", frentes: false } } } } };
    const desmentido = reduzir(e, { tipo: "hidratar-conversa", conversa: { ...conversa([]), turnosEmCurso: [] }, agora: AGORA + 100 });
    const devolta: Estado = { ...desmentido, turnosVivos: e.turnosVivos };
    expect(Object.keys(devolta.falasSaindo?.[C] ?? {})).toHaveLength(1);
    const lida = reduzir(devolta, { tipo: "hidratar-trabalho", detalhe: { trabalho: { id: "tb1", conversaId: C, turnoVivoId: "t1", iniciadoEm: AGORA } } as never, agora: AGORA + 200 });
    expect(lida.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(lida.falasSaindo?.[C]).toBeUndefined();
    expect(blocosAoVivo(lida.conversas[C]!, lida)).toEqual([]);
  });
});

// Revisão do #417 (2026-11-29): no caminho real, quem desmente o turno promovido é a leitura de `GET trabalhos` — o dono
// diz que a conversa não trabalha (o turno foi com a tarefa) — e não uma releitura da conversa sem ele. A mesma leitura
// traz a tarefa com `turnoVivoId`: o turno é dela, não sai. Antes, saía: os frames dele eram ignorados (o progresso do
// cartão parava) e virava um retrato escondido até a conversa ser relida.
describe("a leitura de trabalhos não desmente o turno da tarefa", () => {
  const dono = { estado: { agenteId: "a", principal: "livre", frentes: 1, conversaTrabalhando: false, conversaPropriaTrabalhando: false, esperandoVoce: 0, esperando: 0, fila: 0, motivoEspera: null, desde: null }, esperas: [], fila: [] };
  const tarefa = { id: "tb1", agenteId: "a", conversaId: C, estado: "rodando", turnoVivoId: "t1", titulo: "Eu troquei onde você roda", criadoEm: AGORA, origem: "rede", forma: "frente" };

  it("o turno vivo que a tarefa lista fica, vira dela, não vira retrato no chat e segue recebendo o progresso", () => {
    const e: Estado = {
      ...comTurno(),
      turnosVivos: { t1: { turnoId: "t1", conversaId: C, estado: "rodando", executor: null, machineId: null, desde: AGORA - 5000, vistoEm: AGORA - 5000 } },
      atividades: { [C]: { t1: { ...ATIVIDADE_VAZIA, emUso: { texto: "Rodando um comando", frentes: false } } } },
    };
    const lida = reduzir(e, { tipo: "hidratar-trabalhos", trabalhos: { trabalhos: [tarefa], pressao: null, memoriaTotalMb: null, donos: [dono] } as never, agora: AGORA + 100 });
    expect(lida.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(lida.falasSaindo?.[C]).toBeUndefined();
    expect(blocosAoVivo(lida.conversas[C]!, lida)).toEqual([]);
    const depois = reduzir(lida, { tipo: "frame", frame: { tipo: "turno.delta", dados: { turnoId: "t1", conversaId: C, texto: "Pronto." } } as never, agora: AGORA + 200 });
    expect(depois.atividades[C]?.t1?.atual).toBe("Pronto.");
  });
});
