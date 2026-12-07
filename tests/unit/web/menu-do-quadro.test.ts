import { beforeAll, describe, expect, it } from "vitest";
import type { QuadroDto, TarefaDto } from "../../../src/contracts/quadro.ts";
import { COLUNAS_PADRAO, colunasDto } from "../../../src/domain/colunas.ts";
import { criarBarraDoQuadro } from "../../../web/lib/barra-do-quadro.ts";
import { cabecalhoDoQuadro, modalConfigurarQuadro, type CabecalhoDoQuadro } from "../../../web/telas/menu-do-quadro.ts";
import type { UiDaBarra } from "../../../web/telas/opcoes-quadro.ts";
import { folhaDoTopo } from "../../../web/telas/quadro-celular.ts";
import { quadroDaMeta } from "../../../web/telas/quadro-real.ts";
import { confiar } from "../../../web/telas/quadro.ts";

/**
 * Quadro mínimo (2026-11-10, pedido do Marlon): o cabeçalho de uma linha (nome + chevron, meta e prazo em cinza). Paper
 * "K6-a · ajustes do quadro (04/12)", C e C2: o menu do nome só troca de quadro e leva a "Configurar quadro…", o modal
 * que junta nome, meta, prazo, pessoas, Trazer do Linear, a atividade e Remover. Paridade: nenhuma ação some, só muda de lugar.
 */

const MAL = `<img src=x onerror="alert(1)">`;
const t = (id: string): TarefaDto => ({
  id, quadroId: "q1", titulo: `Tarefa ${id}`, descricao: "", status: "afazer", voltarPara: null, agenteId: "a", ordem: 1, linearId: null, linearUrl: null, prUrl: null,
  pergunta: null, resposta: null, deFora: false, turnoId: null, criadoEm: 1, mudadoEm: 1, terminadaEm: null, execucao: null, agenteNome: "Ada", numero: null, prioridade: "sem", codigo: `#${id}`, branch: "",
});
const q = (extra: Partial<QuadroDto> = {}): QuadroDto => ({
  id: "q1", agenteId: "a", nome: "Engenharia", projetoId: null, prefixo: null, modoConversa: "individual", meta: null, prazo: null, cumpridoEm: null, resumo: null, criadoEm: 1, atualizadoEm: 1, metaDesde: 1, agenteNome: "Ada",
  colunas: colunasDto(COLUNAS_PADRAO), tarefas: [t("1")], ultimoLote: null, feitas: 0, total: 1, ...extra,
});
const agente = (id: string) => (id === "a" ? { avatar: confiar(`<span class="av">A</span>`), nome: "Ada" } : null);
const ui = (extra: Partial<UiDaBarra> = {}): UiDaBarra => ({ aberto: null, campo: null, buscaFiltro: "", filtros: [], negados: [], modal: null, ...extra });
const AGORA = Date.UTC(2026, 10, 10, 12);
const pessoas = { painel: null, mural: null, hora: () => "10:00" } as const;
const tela = (qq: QuadroDto, o: Partial<Parameters<typeof quadroDaMeta>[0]> = {}) =>
  quadroDaMeta({ q: qq, nome: "Ada", agente, filtro: "todos", alternadas: new Set(), acesas: new Set(), agora: AGORA, podeCriar: true, ui: ui(), pessoas, ...o });

const cab = (extra: Partial<CabecalhoDoQuadro> = {}): CabecalhoDoQuadro => ({
  nome: "Engenharia", meta: null, prazoFrase: null, progresso: null, importacao: null, aberto: false, passo: null, editandoMeta: false,
  campoPrazo: `<span class="qd-prazo"><select id="qd-prazo"></select></span>`, pessoas: true, nPessoas: 0, trazer: true, trocar: false, ...extra,
});

describe("web/telas/menu-do-quadro", () => {
  it("tela 18 do Paper: o ícone do quadro e o projeto antes do nome", () => {
    const h = cabecalhoDoQuadro(cab({ projeto: "Produto" }));
    expect(h).toMatch(/qm-cab-ic.*<span class="qm-cab-proj">Produto<\/span><span class="qm-cab-sep" aria-hidden="true">\/<\/span><span class="qm-cab-nome">/);
  });

  it("fechado: só o nome com o chevron; sem meta e sem prazo, nada ao lado", () => {
    const h = cabecalhoDoQuadro(cab());
    expect(h).toContain('data-act="qmenu-abrir" aria-haspopup="menu" aria-expanded="false"');
    expect(h).toContain(">Engenharia<");
    expect(h).not.toContain("qm-cab-meta");
    expect(h).not.toContain("qm-pop-quadro");
  });

  it("meta e prazo em cinza ao lado do nome; o clique abre o menu no item Meta; nome e meta escapados", () => {
    const h = cabecalhoDoQuadro(cab({ nome: MAL, meta: "Lançar", prazoFrase: "até 20 nov" }));
    expect(h).toContain('data-act="qmenu-abrir" data-foco="meta"');
    expect(h).toContain(">Lançar · até 20 nov<");
    expect(h).not.toContain("<img");
    expect(cabecalhoDoQuadro(cab({ prazoFrase: "até 20 nov" }))).toContain(">até 20 nov<");
  });

  it("aberto (Paper C): Quadros de <bot>, os quadros com ✓ no aberto, Novo quadro e Configurar quadro…; nada mais", () => {
    const quadros = [{ id: "q1", nome: "Engenharia", projeto: "Produto" }, { id: "q2", nome: MAL, projeto: null }];
    const h = cabecalhoDoQuadro(cab({ aberto: true, bot: "Ada", atual: "q1", quadros, podeNovo: true }));
    expect(h).toContain('aria-expanded="true" aria-controls="qm-pop-quadro"');
    expect(h).toContain('id="qm-pop-quadro" role="menu"');
    const ordem = ["Quadros de Ada", 'data-id="q1"', 'data-id="q2"', 'data-act="quadro-novo-menu"', 'role="separator"', 'data-act="qcfg-abrir"'];
    const pos = ordem.map((x) => h.indexOf(x));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((x, y) => x - y)).toEqual(pos);
    expect(h).toMatch(/role="menuitemradio" aria-checked="true"[^>]*data-act="quadro-escolher" data-id="q1"/);
    expect(h).toMatch(/role="menuitemradio" aria-checked="false"[^>]*data-act="quadro-escolher" data-id="q2"/);
    expect(h).toContain('<span class="qm-qm-sub">Produto</span>');
    expect(h).not.toContain("<img");
    for (const fora of ["editar-meta", "qmenu-prazo", "painel-pessoas", "trazer-linear", "op-abrir", "remover-quadro", "Em teste"]) expect(h).not.toContain(fora);
  });

  it("sem a lista (API antiga): só o quadro aberto, com ✓; sem a flag, sem Novo quadro", () => {
    const h = cabecalhoDoQuadro(cab({ aberto: true, atual: "q1" }));
    expect(h.match(/data-act="quadro-escolher"/g)).toHaveLength(1);
    expect(h).toContain('aria-checked="true"');
    expect(h).not.toContain("quadro-novo-menu");
    expect(h).toContain('data-act="qcfg-abrir"');
  });

  it("Configurar quadro (Paper C2): nome, meta, prazo, pessoas, Trazer do Linear, atividade, Remover, Cancelar e Salvar", () => {
    const h = cabecalhoDoQuadro(cab({ configurando: true, nome: MAL, meta: "Lançar", nPessoas: 2 }));
    expect(h).toContain('id="qm-cfg" role="dialog" aria-modal="true" aria-labelledby="qm-cfg-tit"');
    expect(h).toContain('data-form="configurar-quadro"');
    expect(h).toContain('id="qm-cfg-nome"');
    expect(h).toMatch(/id="qm-cfg-meta"[^>]*value="Lançar"/);
    expect(h).toContain('id="qd-prazo"');
    expect(h).toContain("Você e mais 2");
    const ordem = ['data-act="painel-pessoas"', 'data-act="trazer-linear"', 'data-act="painel-atividade"', 'data-act="remover-quadro"', 'data-act="qcfg-fechar">Cancelar', 'type="submit"'];
    const pos = ordem.map((x) => h.indexOf(x));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((x, y) => x - y)).toEqual(pos);
    expect(h).not.toContain("<img");
    const sem = String(modalConfigurarQuadro(cab({ pessoas: false, trazer: false })));
    expect(sem).not.toContain("painel-pessoas");
    expect(sem).not.toContain("trazer-linear");
    expect(sem).not.toContain("painel-atividade");
    expect(sem).toContain('data-act="remover-quadro"');
  });
});

describe("quadroDaMeta no quadro mínimo", () => {
  it("computador: uma linha só (o nome na barra, junto do funil); nada da faixa de antes", () => {
    const h = tela(q());
    expect(h).toMatch(/<div class="qd-barra-q qm-barra"><span class="qm-esq"><span class="qm-cab-l">/);
    for (const fora of ['class="qd-meta', "qd-flag", "Em teste", "qd-pessoas-links", "+ Meta", 'data-act="remover-quadro"', 'data-act="trazer-linear"']) expect(h).not.toContain(fora);
  });

  it("o menu troca de quadro (a lista do bot) e o modal tem as ações; meta e prazo vêm do quadro", () => {
    const menu = { quadros: [{ id: "q1", nome: "Engenharia", projeto: null }, { id: "q9", nome: "Outro", projeto: "Gamefik" }], podeNovo: true };
    const h = tela(q({ meta: "Lançar", prazo: "2026-11-20", feitas: 0, total: 1 }), { ui: ui({ aberto: "quadro" }), menu });
    expect(h).toContain("Lançar · até 20 nov");
    expect(h).toContain("Quadros de Ada");
    expect(h).toMatch(/aria-checked="true"[^>]*data-id="q1"/);
    expect(h).toContain('data-id="q9"');
    const m = tela(q({ meta: "Lançar", prazo: "2026-11-20" }), { ui: ui({ aberto: "config" }) });
    for (const act of ["painel-pessoas", "painel-atividade", "trazer-linear", "remover-quadro", "qcfg-fechar"]) expect(m).toContain(`data-act="${act}"`);
    expect(m).toContain('id="qm-cfg-prazo"');
    expect(m).toMatch(/<option value="2026-11-20" selected>/);
  });

  it("quem participa não vê Trazer do Linear; o painel de Pessoas aberto tem título e Fechar", () => {
    const membro = tela(q({ voce: { pessoaId: "p2", papel: "membro" } } as Partial<QuadroDto>), { ui: ui({ aberto: "config" }) });
    expect(membro).not.toContain('data-act="trazer-linear"');
    const aberto = tela(q(), { pessoas: { ...pessoas, painel: "pessoas" } });
    expect(aberto).toContain('aria-label="Fechar Pessoas"');
    expect(aberto).not.toContain("qd-pessoas-links");
  });

  it("celular: o título e o ⋯ (sem o nome na barra nem a linha Pessoas · Atividade); a folha tem o Em teste no rodapé", () => {
    const h = tela(q(), { celular: { visao: "lista", folha: null } });
    expect(h).toContain("qd-cel-topo");
    expect(h).not.toContain("qm-cab-l");
    expect(h).not.toContain("qd-pessoas-links");
    expect(tela(q(), { celular: { visao: "lista", folha: null }, editandoMeta: true })).toContain('data-form="editar-meta"');
    expect(folhaDoTopo({ meta: null, prazo: { atual: null, frase: null, atalhos: [] }, pessoas: true, trazer: true })).toContain("Em teste · só você vê");
  });
});

class FalsoEl { dataset: Record<string, string> = {}; id = ""; dentro: boolean; closest(s: string): unknown { return this.dentro && (s === "#qm-pop-quadro" || s === "#qm-cfg") ? this : null; } constructor(dentro = false) { this.dentro = dentro; } }
beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g["HTMLElement"] ??= FalsoEl;
  g["CSS"] ??= { escape: (s: string) => s };
});

describe("web/lib/barra-do-quadro: o menu do quadro", () => {
  function montar() {
    const focos: string[] = [];
    const QUADRO = q();
    const b = criarBarraDoQuadro({
      quadro: () => QUADRO, colunas: () => QUADRO.colunas, exibir: () => ({ recolhidas: true, compacto: false }), gravarExibir: () => undefined,
      desenhar: () => undefined, focar: (s) => { focos.push(s); }, anunciar: () => undefined, podeCriar: () => true, criarTarefa: async () => true, noQuadro: () => true, celular: () => false,
    });
    return { b, focos };
  }
  const el = (dataset: Record<string, string> = {}, dentro = false) => Object.assign(new FalsoEl(dentro), { dataset }) as unknown as HTMLElement;
  const esc = (target: unknown = null) => { let parou = false; const ev = { key: "Escape", target, preventDefault: () => { parou = true; } } as unknown as KeyboardEvent; return { ev, parou: () => parou }; };

  it("o nome abre o menu no quadro aberto; a meta em cinza abre o Configurar na meta; Esc fecha e o foco volta ao nome", () => {
    const { b, focos } = montar();
    expect(b.aoClicar(el(), "qmenu-abrir")).toBe(true);
    expect(b.ui().aberto).toBe("quadro");
    expect(focos.at(-1)).toBe('#qm-pop-quadro [role^="menuitem"][aria-checked="true"], #qm-pop-quadro [role^="menuitem"]');
    const e = esc();
    expect(b.aoTeclar(e.ev, false)).toBe(true);
    expect(b.ui().aberto).toBeNull();
    expect(focos.at(-1)).toBe(".qm-cab-bt");
    b.aoClicar(el({ foco: "meta" }), "qmenu-abrir");
    expect(b.ui().aberto).toBe("config");
    expect(focos.at(-1)).toBe("#qm-cfg-meta");
  });

  it("Configurar quadro…: o menu vira o modal (foco no nome); Cancelar e o Esc fecham com o foco no nome do quadro", () => {
    const { b, focos } = montar();
    b.aoClicar(el(), "qmenu-abrir");
    expect(b.aoClicar(el({}, true), "qcfg-abrir")).toBe(true);
    expect(b.ui().aberto).toBe("config");
    expect(focos.at(-1)).toBe("#qm-cfg-nome");
    b.aoClicar(el({}, true), "qcfg-fechar");
    expect(b.ui().aberto).toBeNull();
    expect(focos.at(-1)).toBe(".qm-cab-bt");
    b.aoClicar(el(), "qcfg-abrir");
    expect(b.aoTeclar(esc().ev, false)).toBe(true);
    expect(b.ui().aberto).toBeNull();
    expect(focos.at(-1)).toBe(".qm-cab-bt");
    // As ações que levam a outro lugar fecham o modal e seguem para a tela; o Salvar fecha pelo fecharConfig.
    for (const act of ["painel-pessoas", "painel-atividade", "trazer-linear", "remover-quadro"]) {
      b.aoClicar(el(), "qcfg-abrir");
      expect(b.aoClicar(el({}, true), act)).toBe(false);
      expect(b.ui().aberto).toBeNull();
    }
    b.aoClicar(el(), "qcfg-abrir");
    b.fecharConfig();
    expect(b.ui().aberto).toBeNull();
  });

  it("Prazo… abre o campo; o Esc volta ao item; o Esc no campo da meta é da tela", () => {
    const { b, focos } = montar();
    b.aoClicar(el(), "qmenu-abrir");
    b.aoClicar(el(), "qmenu-prazo");
    expect(b.ui().passo).toBe("prazo");
    expect(focos.at(-1)).toBe("#qm-pop-quadro #qd-prazo");
    b.aoTeclar(esc().ev, false);
    expect(b.ui()).toMatchObject({ aberto: "quadro", passo: null });
    expect(focos.at(-1)).toBe('#qm-pop-quadro [data-act="qmenu-prazo"]');
    expect(b.aoTeclar(esc({ id: "qd-meta-in" }).ev, false)).toBe(false);
    expect(b.ui().aberto).toBe("quadro");
  });

  it("as ações que levam a outro lugar fecham o menu e seguem para a tela; o clique fora fecha", () => {
    const { b } = montar();
    for (const act of ["painel-pessoas", "painel-atividade", "trazer-linear", "quadro-seletor", "remover-quadro"]) {
      b.aoClicar(el(), "qmenu-abrir");
      expect(b.aoClicar(el({}, true), act)).toBe(false);
      expect(b.ui().aberto).toBeNull();
    }
    b.aoClicar(el(), "qmenu-abrir");
    expect(b.aoClicar(el({}, true), "editar-meta")).toBe(false);
    expect(b.ui().aberto).toBe("quadro");
    expect(b.aoClicarFora({ closest: () => null } as unknown as Element)).toBe(true);
    expect(b.ui().aberto).toBeNull();
  });
});
