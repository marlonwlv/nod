import { describe, expect, it } from "vitest";
import type { EsperaDoProvedor, RelogioNoBot } from "../../../src/contracts/cota.ts";
import type { ColunaQuadro, QuadroDto, TarefaDto } from "../../../src/contracts/quadro.ts";
import type { TrabalhoDto, TrabalhosDto } from "../../../src/contracts/trabalho.ts";
import { COLUNAS_PADRAO, colunasDto } from "../../../src/domain/colunas.ts";
import { estadoInicial, type Estado } from "../../../web/estado/reducer.ts";
import { agrupar } from "../../../web/lib/trabalhos.ts";
import { partesDoCard } from "../../../web/telas/quadro.ts";
import { cardDaTarefa, quadroDaMeta } from "../../../web/telas/quadro-real.ts";
import { linhaAvisoDaCota, linhaNaFilaDoBot, relogioNaBarra, relogioNaPilula } from "../../../web/telas/relogio-do-bot.ts";
import { renderTelaTarefas } from "../../../web/telas/tela-tarefas.ts";

/**
 * XUM-79 (07/12, desenho do Gil no Paper "nod x Grok Bot", p-16-1): o aviso da cota mora onde a espera está — a linha da
 * tarefa (1), o card do quadro (2), o relógio no avatar com o popover (3), o selo na pílula da conversa (4) e a pílula
 * neutra só com todas as IAs no limite (5).
 */
const HORA = 3_600_000;
const AGORA = new Date(2026, 11, 7, 18, 30).getTime();
const VOLTA = new Date(2026, 11, 7, 19, 21).getTime();

const espera = (extra: Partial<EsperaDoProvedor> = {}): EsperaDoProvedor => ({ ia: "codex-cli", nome: "ChatGPT", voltaEm: VOLTA, seguirCom: { ia: "claude-cli", nome: "Claude" }, automatico: true, ...extra });
const trabalho = (id: string, extra: Partial<TrabalhoDto> = {}): TrabalhoDto => ({
  id, agenteId: "dante", conversaId: "c-dante", titulo: id, origem: "quadro", pedidoPorAgenteId: null, rotinaId: null, trabalhoMaeId: null, depoisDeTrabalhoId: null, estado: "rodando",
  pasta: null, memoriaMb: null, custoUsd: null, criadoEm: AGORA - HORA, iniciadoEm: AGORA - HORA, terminadoEm: null, pedidoPorNome: null, rotinaNome: null, ultimoPasso: null, turnoVivoId: null, esperandoComputadorDe: null, ...extra,
});
const relogio: RelogioNoBot = { agenteId: "dante", ia: "codex-cli", nome: "ChatGPT", voltaEm: VOLTA, seguirCom: { ia: "claude-cli", nome: "Claude" } };

function estadoCom(trabalhos: Partial<TrabalhosDto>): Estado {
  return {
    ...estadoInicial, agora: AGORA, sessao: { tenantId: "t", pessoaId: "p" },
    frota: { agentes: [
      { id: "dante", nome: "Dante", conversaId: "c-dante", cor: "c-orange", forma: "shape-triangle", ownerId: "p", titulo: "Dev Sr", descricao: "", confirmado: true },
      { id: "ada", nome: "Ada", conversaId: "c-ada", cor: "c-purple", forma: "shape-circle", ownerId: "p", titulo: "PM", descricao: "", confirmado: true },
    ] } as never,
    trabalhos: { trabalhos: [], pressao: null, memoriaTotalMb: null, ...trabalhos },
    tela: { tipo: "trabalhos" },
  };
}

describe("1 · Tarefas: a linha que espera o provedor", () => {
  it("bot fixo no ChatGPT: vai para Esperando, com o relógio, o provedor, a hora e as duas ações", () => {
    const t = trabalho("Fila de e-mails", { esperaDaCota: true, esperaDoProvedor: espera() });
    expect(agrupar([t], AGORA).esperando.map((x) => x.id)).toEqual(["Fila de e-mails"]);
    const html = renderTelaTarefas(estadoCom({ trabalhos: [t], cota: null }));
    expect(html).toContain("Esperando o ChatGPT · volta às 19:21");
    expect(html).toContain("tf-passo-cota");
    expect(html).toContain('data-act="trabalho-seguir-outra-ia" data-id="Fila de e-mails" data-ia="claude-cli">Seguir com Claude desta vez');
    expect(html).toContain('data-act="bot-no-automatico" data-agente="dante">Pôr Dante no Automático');
    // Sem pílula global: só o ChatGPT acabou.
    expect(html).not.toContain("pilula-cota");
  });

  it("sem outro provedor livre, sem \"Seguir com\"; com o bot no Automático, sem \"Pôr no Automático\"", () => {
    const semOutra = renderTelaTarefas(estadoCom({ trabalhos: [trabalho("a", { esperaDaCota: true, esperaDoProvedor: espera({ seguirCom: null }) })] }));
    expect(semOutra).not.toContain("Seguir com");
    expect(semOutra).toContain("Pôr Dante no Automático");
    const fixadaPelaCota = renderTelaTarefas(estadoCom({ trabalhos: [trabalho("b", { esperaDaCota: true, esperaDoProvedor: espera({ automatico: false }) })] }));
    expect(fixadaPelaCota).toContain("Seguir com Claude desta vez");
    expect(fixadaPelaCota).not.toContain("no Automático");
  });

  it("tarefa de bot no Automático não espera: nem texto nem ações", () => {
    const html = renderTelaTarefas(estadoCom({ trabalhos: [trabalho("c", { turnoVivoId: "t1", ultimoPasso: "no Claude" })] }));
    expect(html).not.toContain("Esperando o");
    expect(html).not.toContain("espera-provedor-acoes");
  });

  it("caso 5: todas no limite — pílula neutra só com o texto e a linha só com \"volta às\", sem ações", () => {
    const t = trabalho("d", { esperaDaCota: true, voltaDaCota: VOLTA });
    const html = renderTelaTarefas(estadoCom({ trabalhos: [t], cota: { situacao: "limite", ias: ["claude-cli", "codex-cli"], voltaEm: VOLTA } }));
    expect(html).toContain("Todas as IAs estão no limite");
    expect(html).not.toContain("Ver contas");
    expect(html).toContain("volta às 19:21");
    expect(html).not.toContain("espera-provedor-acoes");
    expect(agrupar([t], AGORA).esperando).toHaveLength(1);
  });

  it("passada a hora, a linha volta ao de sempre e as ações somem", () => {
    const html = renderTelaTarefas({ ...estadoCom({ trabalhos: [trabalho("e", { esperaDaCota: true, esperaDoProvedor: espera() })] }), agora: VOLTA + 1 });
    expect(html).not.toContain("Esperando o ChatGPT");
    expect(html).not.toContain("Seguir com Claude");
  });
});

describe("2 · Quadro: o card da tarefa", () => {
  const tarefa: TarefaDto = {
    id: "t1", quadroId: "q1", titulo: "Aprovação em lote", descricao: "", status: "fazendo", voltarPara: null, terminadaEm: null, agenteId: "dante", ordem: 1, prioridade: "sem", linearId: null, linearUrl: null, prUrl: null,
    pergunta: null, resposta: null, deFora: false, turnoId: null, criadoEm: 1, mudadoEm: 1, execucao: "rodando", agenteNome: "Dante", numero: null, codigo: "NOD-514", branch: "",
  } as TarefaDto;

  it("o selo curto no lugar do estado e só a ação da tarefa no rodapé", () => {
    const c = cardDaTarefa(tarefa, () => null, false, { agora: AGORA, esperaDoProvedor: { espera: espera(), trabalhoId: "w1" } });
    const { corpo } = partesDoCard(c);
    expect(corpo).toContain('class="qd-estado qd-e-cota" title="Esperando o ChatGPT · volta às 19:21"');
    expect(corpo).toContain("ChatGPT até 19:21");
    expect(corpo).toContain('data-act="trabalho-seguir-outra-ia" data-id="w1" data-ia="claude-cli">Seguir com Claude desta vez');
    expect(corpo).not.toContain("Automático");
    expect(corpo).not.toContain("qd-trabalhando");
  });

  it("o quadro passa a espera de cada tarefa ao card; sem espera, o card de sempre", () => {
    const q: QuadroDto = { id: "q1", agenteId: "dante", nome: null, projetoId: null, modoConversa: "individual", prefixo: null, meta: "Meta", prazo: null, cumpridoEm: null, metaDesde: 1, resumo: null, criadoEm: 1, atualizadoEm: 1, agenteNome: "Dante",
      colunas: colunasDto(COLUNAS_PADRAO as ColunaQuadro[]), tarefas: [tarefa], ultimoLote: null, feitas: 0, total: 1 } as QuadroDto;
    const base = { q, nome: "Dante", agente: () => null, filtro: "todos" as const, alternadas: new Set<string>(), acesas: new Set<string>(), agora: AGORA };
    expect(String(quadroDaMeta({ ...base, esperasDoProvedor: new Map([["t1", { espera: espera(), trabalhoId: "w1" }]]) }))).toContain("ChatGPT até 19:21");
    expect(String(quadroDaMeta(base))).not.toContain("ChatGPT até");
  });
});

describe("3 e 4 · o relógio do bot fixo (barra e pílula da conversa)", () => {
  const dante = { id: "dante", nome: "Dante" };
  const comEspera = estadoCom({ relogios: [relogio], trabalhos: [trabalho("f", { esperaDaCota: true, esperaDoProvedor: espera() })] });

  it("barra: o relógio no avatar e o popover com o texto do desenho e as duas saídas", () => {
    const html = relogioNaBarra(comEspera, dante);
    expect(html).toContain('class="relogio-bot" data-act="relogio-bot" data-pop="relogio-pop-barra-dante"');
    expect(html).toContain('id="relogio-pop-barra-dante" popover="auto"');
    expect(html).toContain("Dante usa só ChatGPT");
    expect(html).toContain("No limite até 19:21 · as tarefas dele esperam até lá");
    expect(html).toContain('data-act="bot-no-automatico" data-agente="dante">Pôr no Automático');
    expect(html).toContain('data-act="bot-seguir-outra-ia" data-agente="dante" data-ia="claude-cli">Seguir com Claude desta vez');
    // Regra B5 (aprovado por Marlon): o link vem antes do botão principal.
    expect(html.indexOf("Seguir com Claude desta vez")).toBeLessThan(html.indexOf("Pôr no Automático"));
  });

  it("sem tarefa esperando, o popover não oferece \"Seguir com\"; sem relógio (Automático, outra IA livre ou hora passada), nada", () => {
    expect(relogioNaBarra(estadoCom({ relogios: [relogio] }), dante)).not.toContain("Seguir com");
    expect(relogioNaBarra(estadoCom({ relogios: [] }), dante)).toBe("");
    expect(relogioNaBarra(estadoCom({ relogios: [relogio] }), { id: "ada", nome: "Ada" })).toBe("");
    expect(relogioNaBarra({ ...comEspera, agora: VOLTA + 1 }, dante)).toBe("");
  });

  it("conversa: o selo \"ChatGPT até 19:21\" abre o mesmo popover (outro id, para não repetir o da barra)", () => {
    const html = relogioNaPilula(comEspera, dante);
    expect(html).toContain('class="relogio-selo" data-act="relogio-bot" data-pop="relogio-pop-conversa-dante"');
    expect(html).toContain("<span>ChatGPT até 19:21</span>");
    expect(html).toContain('id="relogio-pop-conversa-dante"');
  });
});

describe("v2 do desenho (telas 3, 6, 6b, 7 e 8)", () => {
  const dante = { id: "dante", nome: "Dante" };
  const comEspera = estadoCom({ relogios: [relogio], trabalhos: [trabalho("f", { esperaDaCota: true, esperaDoProvedor: espera() })] });

  it("3: o popover põe o link e o botão principal na mesma linha, o link primeiro", () => {
    const html = relogioNaBarra(comEspera, dante);
    expect(html).toMatch(/<div class="rp-acoes"><button type="button" class="rp-link"[^>]*>Seguir com Claude desta vez<\/button><button type="button" class="rp-pri"[^>]*>Pôr no Automático<\/button><\/div>/);
  });

  it("6: a tarefa que segue no Claude desta vez sobe para Trabalhando, com o ↻ e o que está fazendo", () => {
    const t = trabalho("Fila de e-mails", { turnoVivoId: "t9", ultimoPasso: "subindo o alerta do #ops", destaVezNa: { ia: "claude-cli", nome: "Claude" } });
    expect(agrupar([t], AGORA).trabalhando.map((x) => x.id)).toEqual(["Fila de e-mails"]);
    const html = renderTelaTarefas(estadoCom({ trabalhos: [t], relogios: [relogio] }));
    expect(html).toContain("no Claude desta vez · subindo o alerta do #ops");
    expect(html).not.toContain("espera-provedor-acoes");
  });

  it("6b e 7: a linha de sistema com o ↻, sem botão", () => {
    const html = linhaAvisoDaCota({ texto: "ChatGPT no limite até 19:21 → seguindo no Claude só nesta tarefa · as próximas voltam ao ChatGPT", payload: { kind: "aviso_da_cota", tipo: "desta_vez", de: "codex-cli", para: "claude-cli", voltaEm: VOLTA } });
    expect(html).toContain("seguindo no Claude só nesta tarefa");
    expect(html).toContain("linha-aviso-cota");
    expect(html).not.toContain("<button");
    expect(linhaAvisoDaCota({ texto: "x", payload: null })).toBeNull();
  });

  it("8: o pedido novo com o bot no limite — na fila, a hora, o provedor e \"Responder com Claude desta vez\"", () => {
    const m = { conversaId: "c-dante", turnoId: "t-novo", payload: { kind: "limite_do_plano" as const, harness: "codex-cli" as const, voltaEm: VOLTA } };
    const html = linhaNaFilaDoBot(m, comEspera, dante) ?? "";
    expect(html).toContain("Na fila do Dante · ele responde às 19:21, quando o ChatGPT voltar");
    expect(html).toContain('data-act="responder-com-outra-ia" data-conversa="c-dante" data-turno="t-novo" data-ia="claude-cli">Responder com Claude desta vez');
    // Sem relógio (outra conta livre, Automático, hora passada): a nota de limite de sempre.
    expect(linhaNaFilaDoBot(m, estadoCom({ relogios: [] }), dante)).toBeNull();
    expect(linhaNaFilaDoBot(m, { ...comEspera, agora: VOLTA + 1 }, dante)).toBeNull();
    expect(linhaNaFilaDoBot({ ...m, payload: { kind: "conta_escolhida", contaId: "x", apelido: "x", ia: "codex-cli" } } as never, comEspera, dante)).toBeNull();
  });
});
