import { describe, expect, it } from "vitest";
import type { ConversaDto } from "../../../src/contracts/api.ts";
import type { Mensagem } from "../../../src/contracts/mensagem.ts";
import { estadoInicial, reduzir, type Estado } from "../../../web/estado/reducer.ts";
import { ATIVIDADE_VAZIA, comTexto } from "../../../web/lib/atividade.ts";
import { turnosVivosDoChat } from "../../../web/lib/mascote.ts";
import { passoDaFrente } from "../../../web/lib/trabalhos.ts";
import { blocosAoVivo, blocosDoHistorico } from "../../../web/telas/conversa.ts";

/**
 * QA do #417 (2026-11-29): o turno da conversa que a rede de 2 min promove a tarefa (ADR-187, mesmo turnoId) não deixa
 * o indicador do bot no chat principal — nem vivo, nem como retrato, nem depois de recarregar —, e o turno da conversa
 * que de fato roda continua com o dele. As sequências seguem a ordem dos frames e leituras do caminho real.
 */
const C = "c1";
const AGORA = Date.parse("2026-11-29T12:00:00Z");
const autoriaBot = { autor_tipo: "agente", autor_id: "a" } as Mensagem["autoria"];
const msg = (id: string, turnoId: string | null, texto: string, extra: Partial<Mensagem> = {}): Mensagem => ({ tenantId: "t", id, conversaId: C, turnoId, autoria: autoriaBot, kind: "texto", texto, payload: null, confianca: "confiavel", parcial: false, criadoEm: AGORA, ...extra });
const pedido = msg("m-pedido", "t1", "Troca onde você roda", { autoria: { autor_tipo: "pessoa", autor_id: "p" } as Mensagem["autoria"], criadoEm: AGORA - 200_000 });
const virou = msg("m-virou", "t1", "Seguiu numa tarefa para o chat ficar livre", { kind: "sistema", destino: "anexo", payload: { kind: "trabalho_aberto", origem: "rede", titulo: "Troca onde você roda", trabalhoId: "tb1" } as never, criadoEm: AGORA });
type EmCurso = { id: string; trabalhoId: string | null; despachadoEm?: number };
const emCurso = (t: EmCurso) => ({ id: t.id, estado: "despachando", desde: (t.despachadoEm ?? AGORA - 200_000) - 100, despachadoEm: t.despachadoEm ?? AGORA - 200_000, mensagemId: null, trabalhoId: t.trabalhoId, origem: "conversa", agenteId: "a" });
const dto = (mensagens: Mensagem[], turnos: EmCurso[]): ConversaDto => ({
  conversa: { tenantId: "t", id: C, ownerId: "p", visibility: "privado", tipo: "propria", agenteId: "a", salaId: null, sessaoCli: null, criadoEm: 1 } as never,
  mensagens, turnosPendentes: [], turnosEmCurso: turnos.map(emCurso) as never, turnosCancelados: [], propostas: [], fios: [],
});
const dono = (trabalhando: boolean) => ({ estado: { agenteId: "a", principal: trabalhando ? "trabalhando" : "livre", frentes: 1, conversaTrabalhando: trabalhando, conversaPropriaTrabalhando: trabalhando, esperandoVoce: 0, esperando: 0, fila: 0, motivoEspera: null, desde: null }, esperas: [], fila: [] });
const tarefa = { id: "tb1", agenteId: "a", conversaId: C, estado: "rodando", turnoVivoId: "t1", titulo: "Troca onde você roda", criadoEm: AGORA, origem: "rede", forma: "frente" };
const trabalhos = (comTarefa: boolean, trabalhando: boolean, agora: number) => ({ tipo: "hidratar-trabalhos", trabalhos: { trabalhos: comTarefa ? [tarefa] : [], pressao: null, memoriaTotalMb: null, donos: [dono(trabalhando)] } as never, agora }) as const;
const conversaLida = (mensagens: Mensagem[], turnos: EmCurso[], agora: number) => ({ tipo: "hidratar-conversa", conversa: dto(mensagens, turnos), agora }) as const;
const frame = (tipo: string, dados: Record<string, unknown>, agora: number) => ({ tipo: "frame", frame: { tipo, dados: { conversaId: C, ...dados } } as never, agora }) as const;
const passos = (e: Estado, ...acoes: Parameters<typeof reduzir>[1][]): Estado => acoes.reduce(reduzir, e);

/** O que o chat principal desenha ao vivo (o indicador do bot é a `fala-viva`). */
const aoVivo = (e: Estado): string => blocosAoVivo(e.conversas[C]!, e).map((b) => b.html).join("");
const indicadoresDo = (e: Estado, turnoId: string): number => blocosAoVivo(e.conversas[C]!, e).filter((b) => b.chave.includes(turnoId)).length;

function base(): Estado {
  return {
    ...estadoInicial, agora: AGORA, sessao: { pessoaId: "p", tenantId: "t" } as never,
    tela: { tipo: "conversa", conversaId: C } as never,
    frota: { agentes: [{ id: "a", nome: "Ada", conversaId: C, cor: "blue", forma: "square", ownerId: "p" }] } as never,
  };
}

/** O turno t1 da conversa rodando há mais de 2 min, com o bot no terminal — o que a pessoa via antes da rede. */
function rodandoNoTerminal(): Estado {
  return passos(base(),
    conversaLida([pedido], [{ id: "t1", trabalhoId: null }], AGORA - 150_000),
    frame("turno.iniciado", { turnoId: "t1", kind: "turno_despachado", origem: "conversa", agente_id: "a" }, AGORA - 149_000),
    frame("turno.atividade", { turnoId: "t1", rotulo: "Rodando um comando", emUso: { texto: "Rodando um comando", frentes: false }, id: "call1" }, AGORA - 1000),
  );
}

describe("critério 1: com a tarefa da rede rodando, o chat principal não mostra o indicador dela", () => {
  it("antes da rede o indicador está no chat (a base do teste vale)", () => {
    const e = rodandoNoTerminal();
    expect(aoVivo(e)).toContain("fala-viva");
    expect(turnosVivosDoChat(e, C).map((t) => t.turnoId)).toEqual(["t1"]);
  });

  it("trabalhos relida primeiro (o dono já diz que a conversa não trabalha), depois a conversa com a linha", () => {
    const promovido = passos(rodandoNoTerminal(),
      frame("trabalho.mudou", { trabalhoId: "tb1" }, AGORA + 10),
      trabalhos(true, false, AGORA + 50),
    );
    expect(aoVivo(promovido)).not.toContain("fala-viva");
    expect(promovido.falasSaindo?.[C]).toBeUndefined();
    // O Parar do campo, o mascote e o cabeçalho leem esta lista: o turno da tarefa não está nela.
    expect(turnosVivosDoChat(promovido, C)).toEqual([]);
    const relido = passos(promovido, conversaLida([pedido, virou], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 80));
    expect(aoVivo(relido)).not.toContain("fala-viva");
    // O progresso segue para o cartão da tarefa (o mesmo turnoId), sem voltar ao chat.
    const andou = passos(relido, frame("turno.atividade", { turnoId: "t1", rotulo: "Lendo um arquivo", emUso: { texto: "Lendo um arquivo", frentes: false }, id: "call2" }, AGORA + 5000));
    expect(passoDaFrente(andou, tarefa as never, [tarefa as never])).toMatch(/Lendo um arquivo|Rodando um comando/);
    expect(aoVivo(andou)).not.toContain("fala-viva");
    // Minutos depois, com a tarefa rodando, nada volta (o tick não traz retrato nem indicador).
    const tarde = passos(andou, { tipo: "tick", agora: AGORA + 9 * 60_000 }, trabalhos(true, false, AGORA + 9 * 60_000));
    expect(aoVivo(tarde)).not.toContain("fala-viva");
    expect(tarde.falasSaindo?.[C]).toBeUndefined();
  });

  it("a conversa relida primeiro (linha + turno com a tarefa), depois trabalhos", () => {
    const relido = passos(rodandoNoTerminal(), conversaLida([pedido, virou], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 50));
    expect(relido.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(aoVivo(relido)).not.toContain("fala-viva");
    const lido = passos(relido, trabalhos(true, false, AGORA + 80));
    expect(aoVivo(lido)).not.toContain("fala-viva");
    expect(lido.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(turnosVivosDoChat(lido, C)).toEqual([]);
  });

  it("a tarefa termina: o fim do turno dela não deixa retrato no chat", () => {
    const lido = passos(rodandoNoTerminal(), trabalhos(true, false, AGORA + 50), conversaLida([pedido, virou], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 80));
    const fim = passos(lido, frame("turno.encerrado", { turnoId: "t1", trabalhoId: "tb1" }, AGORA + 60_000));
    expect(fim.falasSaindo?.[C]).toBeUndefined();
    expect(aoVivo(fim)).not.toContain("fala-viva");
  });
});

describe("critério 2: o turno da conversa que de fato roda tem o indicador", () => {
  it("um turno novo da conversa com a tarefa da rede rodando mostra o indicador dele, e só o dele", () => {
    const promovido = passos(rodandoNoTerminal(), trabalhos(true, false, AGORA + 50), conversaLida([pedido, virou], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 80));
    const pergunta = msg("m-2", "t2", "quanto é dois mais dois?", { autoria: { autor_tipo: "pessoa", autor_id: "p" } as Mensagem["autoria"], criadoEm: AGORA + 1000 });
    const novo = passos(promovido,
      frame("turno.iniciado", { turnoId: "t2", kind: "turno_criado", origem: "conversa", agente_id: "a" }, AGORA + 1000),
      frame("turno.iniciado", { turnoId: "t2", kind: "turno_despachado", origem: "conversa", agente_id: "a" }, AGORA + 1100),
      frame("turno.delta", { turnoId: "t2", texto: "Quatro" }, AGORA + 1500),
    );
    expect(aoVivo(novo)).toContain("fala-viva");
    expect(indicadoresDo(novo, "t2")).toBeGreaterThan(0);
    expect(indicadoresDo(novo, "t1")).toBe(0);
    expect(turnosVivosDoChat(novo, C).map((t) => t.turnoId)).toEqual(["t2"]);
    // As leituras seguintes (o dono agora trabalha; a conversa lista os dois) não tiram o dele nem trazem o da tarefa.
    const relido = passos(novo, trabalhos(true, true, AGORA + 1600), conversaLida([pedido, virou, pergunta], [{ id: "t1", trabalhoId: "tb1" }, { id: "t2", trabalhoId: null, despachadoEm: AGORA + 1100 }], AGORA + 1700));
    expect(relido.turnosVivos.t2?.trabalhoId ?? null).toBeNull();
    expect(indicadoresDo(relido, "t2")).toBeGreaterThan(0);
    expect(indicadoresDo(relido, "t1")).toBe(0);
    // Acabou: a resposta gravada entra e o indicador dele sai, sem o da tarefa aparecer.
    const resposta = msg("m-3", "t2", "Quatro", { criadoEm: AGORA + 2000, fimDoTurno: true });
    const fim = passos(relido, frame("turno.encerrado", { turnoId: "t2" }, AGORA + 2000), conversaLida([pedido, virou, pergunta, resposta], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 2200));
    expect(aoVivo(fim)).not.toContain("fala-viva");
    expect(blocosDoHistorico(fim.conversas[C]!, fim).map((b) => b.chave)).toContain("m-3");
  });

  it("sem rede nenhuma, o turno da conversa segue com o indicador nas releituras", () => {
    const e = passos(rodandoNoTerminal(), trabalhos(false, true, AGORA + 50), conversaLida([pedido], [{ id: "t1", trabalhoId: null }], AGORA + 80), { tipo: "tick", agora: AGORA + 60_000 });
    expect(aoVivo(e)).toContain("fala-viva");
    expect(e.turnosVivos.t1?.trabalhoId ?? null).toBeNull();
  });
});

describe("critério 3: recarregar com a tarefa rodando não traz o indicador de volta", () => {
  it.each([
    ["conversa e depois trabalhos", true],
    ["trabalhos e depois conversa", false],
  ])("página nova: %s", (_nome, conversaPrimeiro) => {
    const leituras = [conversaLida([pedido, virou], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 10), trabalhos(true, false, AGORA + 20)];
    const e = passos(base(), ...(conversaPrimeiro ? leituras : leituras.reverse()), frame("turno.atividade", { turnoId: "t1", rotulo: "Rodando um comando", emUso: { texto: "Rodando um comando", frentes: false }, id: "c3" }, AGORA + 500), { tipo: "tick", agora: AGORA + 120_000 });
    expect(aoVivo(e)).not.toContain("fala-viva");
    expect(turnosVivosDoChat(e, C)).toEqual([]);
    expect(e.falasSaindo?.[C]).toBeUndefined();
  });
});

// Cada camada da correção tem o seu contrato no estado (o render esconde o retrato de qualquer jeito, `blocosAoVivo`): um
// retrato que sobra em `falasSaindo` segura as mensagens dos bastidores (`blocosDoHistorico`) e é lixo que o tick deveria tirar.
describe("as camadas da correção, uma a uma", () => {
  /** t1 rodando, com texto ao vivo e uma ação (o retrato não é o indicador vazio que a releitura já tira). */
  function comRetratoDoMeio(): Estado {
    const e = rodandoNoTerminal();
    const comFala = { ...e, atividades: { [C]: { t1: { ...comTexto(ATIVIDADE_VAZIA, "Vou trocar a máquina."), acoes: e.atividades[C]!.t1!.acoes } } } };
    const meio = passos(comFala, frame("turno.fala", { turnoId: "t1" }, AGORA - 500));
    expect(Object.keys(meio.falasSaindo?.[C] ?? {})).toHaveLength(1);
    return meio;
  }

  it("retratoFica: a releitura que diz que o turno é de uma tarefa tira o retrato dele, mesmo sem a linha da rede", () => {
    const relido = passos(comRetratoDoMeio(), conversaLida([pedido], [{ id: "t1", trabalhoId: "tb1" }], AGORA + 50));
    expect(relido.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(relido.falasSaindo?.[C]).toBeUndefined();
  });

  it("retratoFica: o tick tira o retrato do turno que a conversa da tela já diz ser da rede", () => {
    const meio = comRetratoDoMeio();
    const comLinha: Estado = { ...meio, conversas: { ...meio.conversas, [C]: { ...meio.conversas[C]!, mensagens: [pedido, virou] } } };
    expect(reduzir(comLinha, { tipo: "tick", agora: AGORA + 100 }).falasSaindo?.[C]).toBeUndefined();
  });

  it("hidratar-conversa: a linha da rede tira o retrato do turno que já não está entre os vivos", () => {
    const meio = comRetratoDoMeio();
    const semTurno: Estado = { ...meio, turnosVivos: {} };
    const relido = passos(semTurno, conversaLida([pedido, virou], [], AGORA + 50));
    expect(relido.falasSaindo?.[C]).toBeUndefined();
  });

  it("hidratar-conversa: só a linha da rede (o turno em curso sem a tarefa) já marca o turno como dela", () => {
    const relido = passos(rodandoNoTerminal(), conversaLida([pedido, virou], [{ id: "t1", trabalhoId: null }], AGORA + 50));
    expect(relido.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(turnosVivosDoChat(relido, C)).toEqual([]);
  });

  it("hidratar-trabalhos: o turno que a tarefa lista perde o retrato que tinha da conversa", () => {
    const lido = passos(comRetratoDoMeio(), trabalhos(true, false, AGORA + 50));
    expect(lido.turnosVivos.t1?.trabalhoId).toBe("tb1");
    expect(lido.falasSaindo?.[C]).toBeUndefined();
  });

  it("comFalaSaindo: o turno que a conversa da tela já diz ser da rede não ganha retrato no fim", () => {
    const e = rodandoNoTerminal();
    const comLinha: Estado = { ...e, conversas: { ...e.conversas, [C]: { ...e.conversas[C]!, mensagens: [pedido, virou] } } };
    const fim = passos(comLinha, frame("turno.encerrado", { turnoId: "t1" }, AGORA + 100));
    expect(fim.falasSaindo?.[C]).toBeUndefined();
  });

  it("blocosDoHistorico: o retrato que sobrou de um turno da rede não segura a mensagem dos bastidores", () => {
    const meio = comRetratoDoMeio();
    // A linha da rotina que falhou fica à vista (fora do grupo); gravada depois do início de t1, um turno da conversa vivo a seguraria.
    const rotina = msg("m-rotina", "t9", "A rotina das 12h falhou", { autoria: { autor_tipo: "sistema", autor_id: null } as never, origemTurno: "rotina", kind: "rotina_execucao", payload: { kind: "rotina_execucao", rotinaId: "rot", instanteAgendado: AGORA, desfecho: "falhou" } as never, criadoEm: AGORA + 10 });
    const sobra: Estado = { ...meio, turnosVivos: {}, conversas: { ...meio.conversas, [C]: { ...meio.conversas[C]!, mensagens: [pedido, virou, rotina] } } };
    const historico = (e: Estado) => blocosDoHistorico(e.conversas[C]!, e).map((b) => b.html).join("");
    expect(historico({ ...sobra, falasSaindo: {} })).toContain("12h falhou");
    expect(Object.keys(sobra.falasSaindo?.[C] ?? {})).toHaveLength(1);
    expect(historico(sobra)).toContain("12h falhou");
  });
});
