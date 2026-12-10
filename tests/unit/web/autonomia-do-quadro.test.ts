import { describe, expect, it, vi } from "vitest";
import type { AutonomiaDoQuadroDto } from "../../../src/contracts/autonomia.ts";
import type { QuadroDto } from "../../../src/contracts/quadro.ts";
import { assinaturaDaConta, criarAutonomiaDoQuadro, esperasDoQuadro } from "../../../web/lib/autonomia-do-quadro.ts";
import { fraseDaCadencia, fraseDoPeriodo, nomeDoPeriodo, nomeDoPeriodoAnterior, painelDaAutonomia, reguaDaAutonomia, telaDaAutonomia } from "../../../web/telas/autonomia.ts";

/** ADR-205 (fase 1): a régua, o painel e a tela cheia da Autonomia, e o estado que decide o que aparece. */
type Ligada = Extract<AutonomiaDoQuadroDto, { ligada: true }>;
const ligada = (m: Partial<Ligada> = {}): Ligada => ({
  ligada: true, cadencia: { tipo: "semana", dia: 5 },
  atual: { inicio: 0, fim: 1, totais: { sozinha: 21, conferida: 15, corrigida: 2, falhou: 1 } },
  anterior: null, casos: [], ...m,
});
const VAZIA = { sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 };
const tarefa = (m: Record<string, unknown>) => ({ id: "t1", titulo: "Proposta", codigo: "PRO-1", terminadaEm: null, esperaPessoa: false, ...m });
const quadro = (tarefas: Record<string, unknown>[] = [], id = "q1") => ({ id, nome: "Propostas", meta: null, tarefas: tarefas.map(tarefa) }) as unknown as QuadroDto;
const hora = () => "9:12";

describe("ADR-205: as frases da Autonomia", () => {
  it("o período em curso e o anterior, por cadência", () => {
    expect(nomeDoPeriodo({ tipo: "semana", dia: 5 })).toBe("Esta semana");
    expect(nomeDoPeriodo({ tipo: "mes" })).toBe("Este mês");
    expect(nomeDoPeriodo({ tipo: "dia", hora: 18 })).toBe("Hoje");
    expect(nomeDoPeriodo({ tipo: "minutos", n: 30 })).toBe("Nos últimos 30 min");
    expect(nomeDoPeriodo({ tipo: "minutos", n: 120 })).toBe("Nas últimas 2 h");
    expect(nomeDoPeriodoAnterior({ tipo: "mes" })).toBe("No mês passado");
    expect(nomeDoPeriodoAnterior({ tipo: "hora" })).toBe("No período anterior");
  });

  it("quando o balanço fecha", () => {
    expect(fraseDaCadencia({ tipo: "semana", dia: 5 })).toBe("toda semana, na sexta");
    expect(fraseDaCadencia({ tipo: "semana", dia: 6 })).toBe("toda semana, no sábado");
    expect(fraseDaCadencia({ tipo: "dia", hora: 18 })).toBe("todo dia, às 18h");
    expect(fraseDaCadencia({ tipo: "mes" })).toBe("todo mês, no último dia");
    expect(fraseDaCadencia({ tipo: "hora" })).toBe("a cada hora");
  });

  it("a frase do período concorda em número e não diz 0 de N", () => {
    expect(fraseDoPeriodo({ sozinha: 21, conferida: 15, corrigida: 3, falhou: 1 })).toEqual({ destaque: "21 de 40", resto: "saíram sem você" });
    expect(fraseDoPeriodo({ sozinha: 1, conferida: 2, corrigida: 0, falhou: 0 })).toEqual({ destaque: "1 de 3", resto: "saiu sem você" });
    expect(fraseDoPeriodo({ sozinha: 0, conferida: 2, corrigida: 0, falhou: 0 })).toEqual({ destaque: "nenhuma", resto: "das 2 saiu sem você" });
    expect(fraseDoPeriodo(VAZIA)).toEqual({ destaque: "nenhuma", resto: "terminou ainda" });
  });
});

describe("ADR-205: o desenho da Autonomia", () => {
  it("régua com conta: a frase, um trecho por resultado e o botão que abre o painel", () => {
    const html = reguaDaAutonomia(ligada(), { esperando: 1, aberto: null });
    expect(html).toContain("Esta semana, <b>21 de 39</b> saíram sem você");
    expect(html).toContain("1 esperando você");
    expect(html.match(/au-trecho/g)).toHaveLength(5);
    expect(html).toContain('data-act="au-abrir" aria-expanded="false"><span>Abrir a Autonomia</span>');
    expect(html).not.toContain("au-pop");
  });

  it("régua vazia educa: trilho sem trechos, Como funciona, e o popover só quando aberto", () => {
    const a = ligada({ atual: { inicio: 0, fim: 1, totais: VAZIA } });
    const fechada = reguaDaAutonomia(a, { esperando: 0, aberto: null });
    expect(fechada).toContain("<b>nenhuma</b> saiu sem você ainda");
    expect(fechada).toContain("au-barra-vazia");
    expect(fechada).toContain("Como funciona");
    expect(fechada).not.toContain('id="au-como"');
    const aberta = reguaDaAutonomia(a, { esperando: 0, aberto: "como" });
    expect(aberta).toContain('id="au-como"');
    expect(aberta).toContain("O balanço fecha toda semana, na sexta.");
  });

  it("painel: manchete, comparação com o período anterior, o que precisa da pessoa e os casos", () => {
    const a = ligada({
      anterior: { inicio: 0, fim: 1, totais: { sozinha: 0, conferida: 9, corrigida: 0, falhou: 0 } },
      casos: [{ id: "c1", tarefaId: "t9", codigo: "PRO-9", titulo: "Proposta <b>Aurora</b>", resultado: "sozinha", terminadoEm: 1 }, { id: "c2", tarefaId: "t8", codigo: null, titulo: null, resultado: "falhou", terminadoEm: 1 }],
    });
    const html = painelDaAutonomia(a, { esperas: [{ id: "t1", titulo: "Proposta Girassol", codigo: "PRO-1" }], hora });
    expect(html).toContain("21 de 39 saíram sem você.");
    expect(html).toContain("Na semana passada, nenhuma das 9 saiu sem você.");
    expect(html).toContain("Precisa de você");
    expect(html).toContain('data-act="abrir-tarefa" data-id="t1"');
    // O título vem de fora: sai escapado. A tarefa apagada não é botão.
    expect(html).toContain("Proposta &lt;b&gt;Aurora&lt;/b&gt;");
    expect(html).toContain("Tarefa apagada");
    expect(html).not.toContain('data-id="t8"');
    expect(html).toContain('data-act="au-cheia"');
    expect(html).toContain('data-act="au-fechar"');
  });

  it("tela cheia: o caminho de volta com o nome do quadro, a cadência e o título com os dois números", () => {
    const html = telaDaAutonomia(ligada(), { quadro: "Propostas", esperas: [], hora });
    expect(html).toContain('data-act="au-voltar"');
    expect(html).toContain('<span class="au-caminho-q">Propostas</span>');
    expect(html).toContain("Fecha toda semana, na sexta");
    expect(html).toContain("39 tarefas terminaram. 21 saíram sem você.");
    expect(html).toContain("Nenhuma tarefa terminou neste período ainda.");
    expect(telaDaAutonomia(ligada({ atual: { inicio: 0, fim: 1, totais: { ...VAZIA, conferida: 1 } } }), { quadro: "P", esperas: [], hora })).toContain("1 tarefa terminou. Nenhuma saiu sem você.");
  });
});

describe("ADR-205: o estado da Autonomia na tela", () => {
  const montar = (resposta: AutonomiaDoQuadroDto | "sem-rota" | "erro" = ligada()) => {
    let q: QuadroDto | null = quadro([{ id: "a", terminadaEm: 5 }, { id: "b", esperaPessoa: true }]);
    const ler = vi.fn((_: string) => (resposta === "sem-rota" ? undefined : resposta === "erro" ? Promise.reject(new Error("x")) : Promise.resolve({ autonomia: resposta })));
    const desenhar = vi.fn();
    const focar = vi.fn();
    const a = criarAutonomiaDoQuadro({ quadro: () => q, ler, desenhar, focar, hora, nome: () => "Propostas" });
    return { a, ler, desenhar, focar, trocar: (novo: QuadroDto | null) => { q = novo; } };
  };
  const assentar = () => new Promise((r) => setTimeout(r, 0));

  it("a assinatura só muda quando muda o que terminou; a espera vem do quadro", () => {
    expect(assinaturaDaConta(quadro([{ id: "a", terminadaEm: 5 }, { id: "b" }]))).toBe("a:5");
    expect(assinaturaDaConta(quadro([{ id: "b", titulo: "outro" }, { id: "a", terminadaEm: 5 }]))).toBe("a:5");
    expect(esperasDoQuadro(quadro([{ id: "b", esperaPessoa: true }, { id: "c", esperaPessoa: true, terminadaEm: 9 }]))).toEqual([{ id: "b", titulo: "Proposta", codigo: "PRO-1" }]);
  });

  it("lê uma vez por quadro e por conta: redesenhar não pede de novo; terminar uma tarefa pede", async () => {
    const m = montar();
    expect(m.a.regua()).toBeNull();
    m.a.conferir();
    m.a.conferir();
    await assentar();
    expect(m.ler).toHaveBeenCalledTimes(1);
    expect(m.desenhar).toHaveBeenCalledTimes(1);
    expect(m.a.regua()).toContain("1 esperando você");
    m.a.conferir();
    expect(m.ler).toHaveBeenCalledTimes(1);
    m.trocar(quadro([{ id: "a", terminadaEm: 5 }, { id: "b", terminadaEm: 7 }]));
    m.a.conferir();
    await assentar();
    expect(m.ler).toHaveBeenCalledTimes(2);
  });

  it("flag desligada, rota ausente ou erro: nenhuma régua, e o quadro segue", async () => {
    for (const r of [{ ligada: false } as const, "sem-rota" as const, "erro" as const]) {
      const m = montar(r);
      m.a.conferir();
      await assentar();
      expect(m.a.regua()).toBeNull();
      expect(m.a.aoClicar("au-abrir")).toBe(false);
    }
  });

  it("os cliques: o painel abre e fecha, a tela cheia sai pelo caminho, o clique fora e o Esc fecham", async () => {
    const m = montar();
    m.a.conferir();
    await assentar();
    expect(m.a.aoClicar("abrir-tarefa")).toBe(false);
    expect(m.a.aoClicar("au-abrir")).toBe(true);
    expect(m.a.painel()).toContain("au-painel");
    expect(m.a.cheia()).toBeNull();
    expect(m.a.aoClicar("au-cheia")).toBe(true);
    expect(m.a.painel()).toBeNull();
    expect(m.a.cheia()).toContain("au-tela");
    // A tela cheia não fecha com o clique fora.
    expect(m.a.aoClicarFora(null)).toBe(false);
    expect(m.a.aoClicar("au-voltar")).toBe(true);
    expect(m.a.cheia()).toBeNull();
    m.a.aoClicar("au-como");
    expect(m.a.aberto()).toBe("como");
    expect(m.a.aoClicarFora(null)).toBe(true);
    expect(m.a.aberto()).toBeNull();
    m.a.aoClicar("au-abrir");
    expect(m.a.aoTeclar({ key: "Escape" })).toBe(true);
    expect(m.a.aberto()).toBeNull();
    expect(m.a.aoTeclar({ key: "Escape" })).toBe(false);
  });

  it("trocar de quadro fecha o que estava aberto e lê o outro", async () => {
    const m = montar();
    m.a.conferir();
    await assentar();
    m.a.aoClicar("au-abrir");
    m.trocar(quadro([], "q2"));
    m.a.conferir();
    expect(m.a.painel()).toBeNull();
    await assentar();
    expect(m.ler).toHaveBeenLastCalledWith("q2");
    expect(m.a.aberto()).toBeNull();
  });
});
