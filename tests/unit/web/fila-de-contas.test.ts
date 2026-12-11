import { describe, expect, it } from "vitest";
import type { ContaIa, ContasIaDto } from "../../../src/contracts/contas-ia.ts";
import { agruparPorProvedor, CHAVE_FILA_ALTERNA, filaAlternaIas } from "../../../web/lib/fila-de-contas.ts";
import { avisoDaFilaAlterna, ordemDasIasNaFila, renderListaDeContas, UI_CONTAS_INICIAL, type ContextoContas } from "../../../web/telas/contas-lista.ts";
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

  it("Paper D3: só as ligadas se agrupam (o provedor da 1ª ligada primeiro); as desligadas vão para o fim; a fila agrupada não muda", () => {
    const fora = [conta("g0", "codex-cli", 0, { entraNaTrocaAutomatica: false }), conta("c1", "claude-cli", 1), conta("g1", "codex-cli", 2), conta("c2", "claude-cli", 3), conta("g2", "codex-cli", 4, { entraNaTrocaAutomatica: false })];
    expect(agruparPorProvedor(fora)).toEqual(["c1", "c2", "g1", "g0", "g2"]);
    expect(agruparPorProvedor([conta("A", "codex-cli", 1), conta("C", "codex-cli", 2), conta("B", "claude-cli", 3)])).toEqual(["A", "C", "B"]);
  });

  it("depois de agrupar, a fila não alterna mais", () => {
    const ids = agruparPorProvedor(ALTERNA);
    const reordenada = ids.map((id, i) => ({ ...ALTERNA.find((c) => c.id === id)!, posicao: i + 1 }));
    expect(filaAlternaIas(reordenada)).toBe(false);
  });
});

describe("o aviso da fila que alterna IAs em Provedores", () => {
  it("Paper J1-1: fila alternada — título, uma linha de apoio, Manter assim (fraco) e Agrupar por provedor (principal, classe isolada)", () => {
    const html = renderListaDeContas(ctx(ALTERNA));
    expect(html).toContain('<div class="cl-fila-aviso" role="status"><div class="cl-fila-texto"><b>Melhor deixar as contas da mesma IA juntas.</b><span>Sua fila alterna IAs: cada troca recomeça a sessão, perde o cache e gasta mais tokens.</span></div>');
    expect(html).toContain('<button type="button" class="ob-link" data-act="cl-fila-manter">Manter assim</button><button type="button" class="cl-fila-agrupar-bt" data-act="cl-fila-agrupar">Agrupar por provedor</button>');
    expect(html).not.toContain("cl-fila-alterna");
  });

  it("sem fila alternada (ou só alternada por uma conta desligada), nenhum aviso nem linha", () => {
    const html = renderListaDeContas(ctx(agruparPorProvedor(ALTERNA).map((id, i) => ({ ...ALTERNA.find((c) => c.id === id)!, posicao: i + 1 }))));
    expect(html).not.toContain("cl-fila-aviso");
    expect(html).not.toContain("cl-fila-alterna");
    expect(avisoDaFilaAlterna([], true)).toBe("");
    expect(renderListaDeContas(ctx([conta("A", "codex-cli", 1), conta("B", "claude-cli", 2, { entraNaTrocaAutomatica: false }), conta("C", "codex-cli", 3)]))).not.toContain("cl-fila-aviso");
  });

  it("Paper J1-3: Manter assim — a linha sutil e permanente, com o caminho de volta (Agrupar por provedor)", () => {
    const html = renderListaDeContas(ctx(ALTERNA, { filaAlternaMantida: true }));
    expect(html).toMatch(/<p class="cl-fila-alterna" role="note"><span class="cl-fila-alterna-ico" aria-hidden="true"><svg[^]*?<\/svg><\/span><span>Sua fila alterna IAs: cada troca recomeça a sessão.<\/span><button type="button" class="ob-link" data-act="cl-fila-agrupar">Agrupar por provedor<\/button><\/p>/);
    expect(html).not.toContain("cl-fila-manter");
    expect(html).not.toContain('class="cl-fila-aviso"');
  });

  it("Paper J1-2: depois de agrupar, a confirmação e o Desfazer ficam na linha do aviso (sem toast)", () => {
    const agrupada = agruparPorProvedor(ALTERNA).map((id, i) => ({ ...ALTERNA.find((c) => c.id === id)!, posicao: i + 1 }));
    const texto = ordemDasIasNaFila(agrupada);
    expect(texto).toBe("ChatGPT primeiro, depois Claude.");
    const html = renderListaDeContas(ctx(agrupada, { ui: { ...UI_CONTAS_INICIAL, agrupada: { antes: ["A", "B", "C"], texto } } }));
    expect(html).toMatch(/<div class="cl-fila-aviso cl-fila-feito" role="status"><span class="cl-fila-ok" aria-hidden="true"><svg[^]*?<\/svg><\/span><span class="cl-fila-texto"><b>Fila agrupada por provedor.<\/b> ChatGPT primeiro, depois Claude.<\/span><button type="button" class="ob-link" data-act="cl-fila-desfazer">Desfazer<\/button><\/div>/);
  });

  it("Paper D3: as contas desligadas ficam sem número e no fim da lista; as ligadas são numeradas na ordem da fila", () => {
    const html = renderListaDeContas(ctx([conta("G", "codex-cli", 1, { entraNaTrocaAutomatica: false }), conta("A", "codex-cli", 2), conta("B", "claude-cli", 3)]));
    const ordem = [...html.matchAll(/data-ordem-item="([^"]+)"[^]*?<span class="cl-pos" aria-hidden="true">([^<]+)<\/span>/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(ordem).toEqual(["A:1", "B:2", "G:–"]);
  });

  it("Paper J2-2: com mais de uma conta em uso, o selo diz quem usa cada uma; limite é \"Volta às\" com relógio", () => {
    const contas = [conta("A", "codex-cli", 1, { noLimiteAte: AGORA + 4 * 3_600_000 }), conta("B", "claude-cli", 2), conta("C", "codex-cli", 3), conta("D", "claude-cli", 4)];
    const bots = [{ nome: "Ada", maquinaId: VM, ia: null }, { nome: "Dante", maquinaId: VM, ia: "codex-cli" as const }, { nome: "Gil", maquinaId: VM, ia: null }];
    const html = renderListaDeContas(ctx(contas, { botsDaFila: bots }));
    expect(html).toContain('<span class="contas-estado e-uso" title="Em uso · Ada, Gil">Em uso · Ada e mais 1</span>');
    expect(html).toContain('<span class="contas-estado e-uso" title="Em uso · Dante">Em uso · Dante</span>');
    expect(html).toMatch(/<span class="contas-estado e-volta" title="Volta às \d\d:\d\d"><svg[^]*?<\/svg>Volta às \d\d:\d\d<\/span>/);
    // Uma conta só em uso (todos no Automático): o selo de sempre, sem nome.
    const umaSo = renderListaDeContas(ctx(contas, { botsDaFila: [{ nome: "Ada", maquinaId: VM, ia: null }] }));
    expect(umaSo).toContain(">Em uso</span>");
    expect(umaSo).not.toContain("Em uso ·");
  });

  it("a tela de Provedores lê a escolha da pessoa de avisosFechados", () => {
    const e: Estado = { ...estadoInicial, agora: AGORA, sessao: { tenantId: "t", pessoaId: "p" }, maquinas: { maquinas: [], padraoId: null }, contasIa: { disponivel: true, modo: "perguntar", contas: ALTERNA }, frota: { agentes: [] } as never };
    expect(renderProvedores(e)).toContain("cl-fila-agrupar");
    const html = renderProvedores(reduzir(e, { tipo: "avisos-fechados", chaves: [CHAVE_FILA_ALTERNA] }));
    expect(html).toContain("cl-fila-alterna");
    expect(html).not.toContain("cl-fila-manter");
  });

  it("Paper D3: a confirmação do Agrupar some ao sair da página", () => {
    const e: Estado = { ...estadoInicial, espaco: { secao: "conexao" }, contasUi: { ...UI_CONTAS_INICIAL, agrupada: { antes: ["A"], texto: "x" } } } as Estado;
    expect(reduzir(e, { tipo: "espaco", secao: "geral" }).contasUi.agrupada).toBeNull();
    expect(reduzir(e, { tipo: "espaco", secao: null }).contasUi.agrupada).toBeNull();
    expect(reduzir(e, { tipo: "espaco", secao: "conexao" }).contasUi.agrupada).not.toBeNull();
  });
});
