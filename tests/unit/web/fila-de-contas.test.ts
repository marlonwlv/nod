import { describe, expect, it } from "vitest";
import type { ContaIa, ContasIaDto } from "../../../src/contracts/contas-ia.ts";
import { agruparPorProvedor, CHAVE_FILA_ALTERNA, filaAlternaIas } from "../../../web/lib/fila-de-contas.ts";
import { avisoDaFilaAlterna, renderListaDeContas, UI_CONTAS_INICIAL, type ContextoContas } from "../../../web/telas/contas-lista.ts";
import { renderProvedores } from "../../../web/telas/provedores.ts";
import { estadoInicial, reduzir, type Estado } from "../../../web/estado/reducer.ts";

/**
 * XUM-78 (emenda da ADR-108): a troca no limite segue sempre a fila; a tela de Provedores avisa quando a fila alterna IAs
 * e oferece agrupar por provedor (estável, com Desfazer) ou manter (o aviso vira uma linha sutil).
 */
const AGORA = Date.UTC(2026, 11, 7, 15, 0);
const VM = "11111111-1111-4111-8111-111111111111";
const conta = (id: string, ia: ContaIa["ia"], posicao: number, o: Partial<ContaIa> = {}): ContaIa => ({
  id, ia, impressao: id.padEnd(64, "a").slice(0, 64), apelido: id, email: null, organizacao: null, plano: "Max", corporativa: false, posicao, entraNaTrocaAutomatica: true, noLimiteAte: null,
  maquinas: [{ maquinaId: VM, nome: "vm-bots", estado: "pronta" }], ...o,
});
// A fila do exemplo do card: ChatGPT A, Claude B, ChatGPT C.
const ALTERNA = [conta("A", "codex-cli", 1), conta("B", "claude-cli", 2), conta("C", "codex-cli", 3)];

function ctx(contas: readonly ContaIa[], o: Partial<ContextoContas> = {}): ContextoContas {
  const dto: ContasIaDto = { disponivel: true, modo: "perguntar", contas: [...contas] };
  return { contas: dto, maquinas: [], detalhes: null, agora: AGORA, noApp: false, botsNaMaquina: () => [], cartaoDoMac: () => "", ...o, ui: { ...UI_CONTAS_INICIAL, ...o.ui } };
}

describe("filaAlternaIas", () => {
  it("A (ChatGPT), B (Claude), C (ChatGPT): alterna", () => {
    expect(filaAlternaIas(ALTERNA)).toBe(true);
  });

  it("agrupada, uma IA só ou vazia: não alterna", () => {
    expect(filaAlternaIas([conta("A", "codex-cli", 1), conta("C", "codex-cli", 2), conta("B", "claude-cli", 3)])).toBe(false);
    expect(filaAlternaIas([conta("A", "codex-cli", 1), conta("C", "codex-cli", 2)])).toBe(false);
    expect(filaAlternaIas([])).toBe(false);
  });

  it("vale a posição, não a ordem do array", () => {
    expect(filaAlternaIas([conta("C", "codex-cli", 3), conta("A", "codex-cli", 1), conta("B", "claude-cli", 2)])).toBe(true);
  });

  it("só as contas NA FILA contam: a fora da fila no meio não faz a fila alternar", () => {
    expect(filaAlternaIas([conta("A", "codex-cli", 1), conta("B", "claude-cli", 2, { entraNaTrocaAutomatica: false }), conta("C", "codex-cli", 3)])).toBe(false);
    expect(filaAlternaIas([conta("A", "codex-cli", 1), conta("B", "claude-cli", 2), conta("C", "codex-cli", 3, { entraNaTrocaAutomatica: false })])).toBe(false);
  });
});

describe("agruparPorProvedor (estável)", () => {
  it("o provedor da 1ª conta vem primeiro e, dentro de cada um, a ordem relativa se mantém", () => {
    expect(agruparPorProvedor(ALTERNA)).toEqual(["A", "C", "B"]);
    const longa = [conta("c1", "claude-cli", 1), conta("g1", "codex-cli", 2), conta("c2", "claude-cli", 3), conta("g2", "codex-cli", 4), conta("c3", "claude-cli", 5)];
    expect(agruparPorProvedor(longa)).toEqual(["c1", "c2", "c3", "g1", "g2"]);
  });

  it("pela posição, com as fora da fila junto da IA delas; a fila agrupada não muda", () => {
    const fora = [conta("g2", "codex-cli", 4, { entraNaTrocaAutomatica: false }), conta("c1", "claude-cli", 1), conta("g1", "codex-cli", 2), conta("c2", "claude-cli", 3)];
    expect(agruparPorProvedor(fora)).toEqual(["c1", "c2", "g1", "g2"]);
    expect(agruparPorProvedor([conta("A", "codex-cli", 1), conta("C", "codex-cli", 2), conta("B", "claude-cli", 3)])).toEqual(["A", "C", "B"]);
  });

  it("depois de agrupar, a fila não alterna mais", () => {
    const ids = agruparPorProvedor(ALTERNA);
    const reordenada = ids.map((id, i) => ({ ...ALTERNA.find((c) => c.id === id)!, posicao: i + 1 }));
    expect(filaAlternaIas(reordenada)).toBe(false);
  });
});

describe("o aviso da fila que alterna IAs em Provedores", () => {
  it("fila alternada: o aviso explica o porquê e tem Agrupar por provedor e Manter assim", () => {
    const html = renderListaDeContas(ctx(ALTERNA));
    expect(html).toContain('class="cl-aviso cl-aviso-fila"');
    expect(html).toContain("a sessão e o contexto em cache continuam, o modelo e o jeito de responder não mudam e gasta menos tokens relendo a conversa");
    expect(html).toContain('data-act="cl-fila-agrupar">Agrupar por provedor</button>');
    expect(html).toContain('data-act="cl-fila-manter">Manter assim</button>');
    expect(html).not.toContain("cl-fila-alterna");
  });

  it("sem fila alternada, nenhum aviso nem linha", () => {
    const html = renderListaDeContas(ctx(agruparPorProvedor(ALTERNA).map((id, i) => ({ ...ALTERNA.find((c) => c.id === id)!, posicao: i + 1 }))));
    expect(html).not.toContain("cl-aviso-fila");
    expect(html).not.toContain("cl-fila-alterna");
    expect(avisoDaFilaAlterna([], true)).toBe("");
  });

  it("Manter assim: só a linha sutil e permanente, sem botões que insistem", () => {
    const html = renderListaDeContas(ctx(ALTERNA, { filaAlternaMantida: true }));
    expect(html).toContain('<p class="cl-fila-alterna" role="note">Sua fila alterna IAs: cada troca recomeça a sessão.</p>');
    expect(html).not.toContain("cl-fila-agrupar");
    expect(html).not.toContain("cl-aviso-fila");
  });

  it("a tela de Provedores lê a escolha da pessoa de avisosFechados", () => {
    const e: Estado = { ...estadoInicial, agora: AGORA, sessao: { tenantId: "t", pessoaId: "p" }, maquinas: { maquinas: [], padraoId: null }, contasIa: { disponivel: true, modo: "perguntar", contas: ALTERNA }, frota: { agentes: [] } as never };
    expect(renderProvedores(e)).toContain("cl-fila-agrupar");
    const html = renderProvedores(reduzir(e, { tipo: "avisos-fechados", chaves: [CHAVE_FILA_ALTERNA] }));
    expect(html).toContain("cl-fila-alterna");
    expect(html).not.toContain("cl-fila-agrupar");
  });
});
