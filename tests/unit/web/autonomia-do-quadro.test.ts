import { describe, expect, it, vi } from "vitest";
import type { AutonomiaDoQuadroDto } from "../../../src/contracts/autonomia.ts";
import type { QuadroDto } from "../../../src/contracts/quadro.ts";
import { assinaturaDaConta, criarAutonomiaDoQuadro, esperasDoQuadro } from "../../../web/lib/autonomia-do-quadro.ts";
import { cadenciaDoRascunho, cartaoDoBalanco, fraseDaCadencia, fraseDoPeriodo, menuDaCadencia, menuDosPeriodos, nomeDeUmPeriodo, nomeDoPeriodo, personalizarOBalanco, previaDoRascunho, rascunhoDe, nomeDoPeriodoAnterior, painelDaAutonomia, reguaDaAutonomia, telaDaAutonomia } from "../../../web/telas/autonomia.ts";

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
    expect(nomeDoPeriodo({ tipo: "casos", n: 20 })).toBe("Neste bloco de 20");
    expect(nomeDoPeriodoAnterior({ tipo: "casos", n: 20 })).toBe("No bloco anterior");
    expect(fraseDaCadencia({ tipo: "casos", n: 20 })).toBe("a cada 20 tarefas");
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

describe("ADR-205: o menu O balanço fecha", () => {
  const assentar = () => new Promise((r) => setTimeout(r, 0));
  /** Quinta, 10 de dezembro de 2026, 15h em São Paulo. */
  const AGORA = Date.parse("2026-12-10T15:00:00-03:00");
  const montar = (o: { resposta?: boolean | "erro"; semTroca?: boolean; cadencia?: Ligada["cadencia"] } = {}) => {
    const q = quadro([{ id: "a", terminadaEm: 5 }]);
    const ler = vi.fn((_: string) => Promise.resolve({ autonomia: ligada(o.cadencia ? { cadencia: o.cadencia } : {}) as AutonomiaDoQuadroDto }));
    const mudar = vi.fn((_: unknown) => (o.resposta === "erro" ? Promise.reject(new Error("x")) : Promise.resolve(o.resposta ?? true)));
    const focar = vi.fn();
    const a = criarAutonomiaDoQuadro({ quadro: () => q, ler, desenhar: vi.fn(), focar, hora, nome: () => "Propostas", agora: () => AGORA, ...(o.semTroca ? {} : { mudarCadencia: mudar }) });
    return { a, ler, mudar, focar };
  };
  const naCheia = async (o: Parameters<typeof montar>[0] = {}) => {
    const m = montar(o);
    m.a.conferir();
    await assentar();
    m.a.aoClicar("au-abrir");
    m.a.aoClicar("au-cheia");
    return m;
  };

  it("a lista marca a cadência que vale; a que não é pronta ganha a linha dela; o rodapé traz a sugestão", () => {
    const lista = menuDaCadencia(ligada(), {});
    expect(lista).toContain("O balanço fecha");
    expect(lista).toContain('aria-checked="true" data-act="au-cad" data-cad="semana"');
    expect(lista.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(lista).toContain("Um processo de minutos pode fechar a cada hora.");
    const fora = menuDaCadencia(ligada({ cadencia: { tipo: "minutos", n: 30 }, sugestao: { cadencia: { tipo: "mes" }, casosEm30Dias: 40 } }), {});
    expect(fora).toContain('aria-checked="true" data-act="au-personalizar"><span>A cada 30 min</span>');
    expect(fora).toContain("Sugestão: todo mês, no último dia. 40 tarefas terminaram nos últimos 30 dias.");
  });

  it("o rascunho parte da cadência que vale e volta a ser cadência", () => {
    expect(rascunhoDe({ tipo: "semana", dia: 2 })).toMatchObject({ tipo: "semana", dia: 2 });
    expect(rascunhoDe({ tipo: "dia", hora: 9 })).toMatchObject({ tipo: "dia", hora: 9 });
    expect(rascunhoDe({ tipo: "minutos", n: 120 })).toMatchObject({ tipo: "minutos", n: "2", unidade: "h" });
    expect(rascunhoDe({ tipo: "hora" })).toMatchObject({ tipo: "minutos", n: "1", unidade: "h" });
    expect(rascunhoDe({ tipo: "casos", n: 50 })).toMatchObject({ tipo: "minutos", n: "50", unidade: "tarefas" });
    for (const n of ["4", "1001", "x"]) expect(cadenciaDoRascunho({ ...rascunhoDe({ tipo: "casos", n: 50 }), n })).toBeNull();
    for (const c of [{ tipo: "mes" }, { tipo: "hora" }, { tipo: "dia", hora: 7 }, { tipo: "semana", dia: 0 }, { tipo: "minutos", n: 45 }, { tipo: "minutos", n: 240 }, { tipo: "casos", n: 20 }] as const) expect(cadenciaDoRascunho(rascunhoDe(c))).toEqual(c);
    const base = rascunhoDe({ tipo: "minutos", n: 30 });
    for (const n of ["4", "", "abc", "2.5", "10081", "-30"]) expect(cadenciaDoRascunho({ ...base, n })).toBeNull();
    expect(cadenciaDoRascunho({ ...base, n: "169", unidade: "h" })).toBeNull();
    expect(cadenciaDoRascunho({ ...base, n: "168", unidade: "h" })).toEqual({ tipo: "minutos", n: 10080 });
  });

  it("a prévia diz a frase do chip e quando o próximo balanço fecha, no relógio do balanço", () => {
    const r = rascunhoDe({ tipo: "semana", dia: 5 });
    expect(previaDoRascunho(r, AGORA)).toEqual({ titulo: "Fecha toda semana, na sexta", detalhe: "O próximo balanço fecha no fim de sexta, 11 de dezembro.", valida: true });
    expect(previaDoRascunho({ ...r, dia: 4 }, AGORA).detalhe).toBe("O próximo balanço fecha no fim de quinta, 10 de dezembro.");
    expect(previaDoRascunho({ ...r, dia: 3 }, AGORA).detalhe).toBe("O próximo balanço fecha no fim de quarta, 16 de dezembro.");
    expect(previaDoRascunho({ ...r, tipo: "dia", hora: 18 }, AGORA).detalhe).toBe("O próximo balanço fecha hoje, às 18h.");
    expect(previaDoRascunho({ ...r, tipo: "dia", hora: 8 }, AGORA).detalhe).toBe("O próximo balanço fecha amanhã, às 8h.");
    expect(previaDoRascunho({ ...r, tipo: "mes" }, AGORA).detalhe).toBe("O próximo balanço fecha no fim de 31 de dezembro.");
    expect(previaDoRascunho({ ...r, tipo: "minutos" }, AGORA)).toEqual({ titulo: "Fecha a cada 30 min", detalhe: "A régua passa a dizer “Nos últimos 30 min”. Bom para processos de minutos.", valida: true });
    expect(previaDoRascunho({ ...r, tipo: "minutos", n: "3" }, AGORA)).toMatchObject({ valida: false, titulo: "Escolha um intervalo de 5 minutos a 7 dias" });
  });

  it("o Personalizar mostra só o campo da escolha, a prévia e o Aplicar (travado sem intervalo válido)", () => {
    const semana = personalizarOBalanco(rascunhoDe({ tipo: "semana", dia: 5 }), { agora: AGORA });
    expect(semana).toContain('role="dialog" aria-label="Personalizar o balanço"');
    expect(semana).toContain('aria-checked="true" data-act="au-p-tipo" data-v="semana"');
    expect(semana).toContain('aria-checked="true" aria-label="sexta" data-act="au-p-dia" data-v="5"');
    expect(semana).not.toContain("au-p-n");
    expect(semana).toContain('data-act="au-aplicar">Aplicar</button>');
    const intervalo = personalizarOBalanco(rascunhoDe({ tipo: "minutos", n: 30 }), { agora: AGORA });
    expect(intervalo).toContain('id="au-p-n"');
    expect(intervalo).toContain('aria-pressed="true" data-act="au-p-atalho" data-v="30"');
    expect(intervalo).toContain('aria-checked="true" data-act="au-p-unidade" data-v="min"');
    // "tarefas" é a terceira unidade do "A cada": o campo conta tarefas, os atalhos mudam e a prévia explica o bloco.
    const tarefas = personalizarOBalanco(rascunhoDe({ tipo: "casos", n: 20 }), { agora: AGORA });
    expect(tarefas).toContain('aria-checked="true" data-act="au-p-unidade" data-v="tarefas"');
    expect(tarefas).toContain('aria-pressed="true" data-act="au-p-atalho" data-v="20">20</button>');
    expect(tarefas).not.toContain("15 min");
    expect(tarefas).toContain("Fecha a cada 20 tarefas");
    expect(tarefas).toContain("O balanço fecha quando a 20ª tarefa do bloco termina, leve o tempo que levar.");
    expect(personalizarOBalanco({ ...rascunhoDe({ tipo: "casos", n: 20 }), n: "2" }, { agora: AGORA })).toContain("Escolha de 5 a 1000 tarefas");
    expect(nomeDeUmPeriodo({ tipo: "casos", n: 20 }, { inicio: Date.parse("2026-12-08T09:05:00-03:00"), fim: Date.parse("2026-12-08T16:40:00-03:00") + 1 }, AGORA)).toBe("8 dez, 09:05–16:40");
    expect(nomeDeUmPeriodo({ tipo: "casos", n: 20 }, { inicio: Date.parse("2026-11-29T09:05:00-03:00"), fim: Date.parse("2026-12-05T16:40:00-03:00") + 1 }, AGORA)).toBe("29 nov – 5 dez");
    const dia = personalizarOBalanco(rascunhoDe({ tipo: "dia", hora: 9 }), { agora: AGORA });
    expect(dia).toContain('<option value="9" selected>9h</option>');
    expect(dia).toContain("au-opcao-on");
    expect(dia).not.toContain('aria-checked="true" data-act="au-p-hora"');
    expect(personalizarOBalanco(rascunhoDe({ tipo: "mes" }), { agora: AGORA })).not.toContain("au-opcoes");
    const ruim = personalizarOBalanco({ ...rascunhoDe({ tipo: "minutos", n: 30 }), n: "2" }, { agora: AGORA });
    expect(ruim).toContain('data-act="au-aplicar" disabled');
    expect(ruim).toContain("au-previa-erro");
    const salvando = personalizarOBalanco(rascunhoDe({ tipo: "mes" }), { agora: AGORA, salvando: true, erro: "Não consegui mudar. Tente de novo." });
    expect(salvando).toContain("Aplicando…");
    expect(salvando).toContain('role="alert">Não consegui mudar. Tente de novo.');
  });

  it("escolher uma opção pronta troca, fecha o menu e relê a conta", async () => {
    const m = await naCheia();
    expect(m.a.cheia()).not.toContain("au-menu");
    m.a.aoClicar("au-cadencia");
    expect(m.a.cheia()).toContain('aria-expanded="true"');
    expect(m.a.cheia()).toContain('id="au-menu"');
    m.a.aoClicar("au-cad", { cad: "mes" });
    expect(m.mudar).toHaveBeenCalledWith({ tipo: "mes" });
    // Enquanto salva, um segundo clique não manda de novo.
    m.a.aoClicar("au-cad", { cad: "hora" });
    expect(m.mudar).toHaveBeenCalledTimes(1);
    await assentar();
    expect(m.a.menu()).toBeNull();
    m.a.conferir();
    await assentar();
    expect(m.ler).toHaveBeenCalledTimes(2);
    expect(m.focar).toHaveBeenLastCalledWith('[data-act="au-cadencia"]');
  });

  it("a recusa fica escrita no menu, que continua aberto", async () => {
    for (const resposta of [false, "erro"] as const) {
      const m = await naCheia({ resposta });
      m.a.aoClicar("au-cadencia");
      m.a.aoClicar("au-cad", { cad: "hora" });
      await assentar();
      expect(m.a.menu()).toBe("lista");
      expect(m.a.cheia()).toContain("Não consegui mudar. Tente de novo.");
    }
  });

  it("no Personalizar a pessoa monta a cadência aos poucos e só o Aplicar manda", async () => {
    const m = await naCheia();
    m.a.aoClicar("au-cadencia");
    m.a.aoClicar("au-personalizar");
    expect(m.a.menu()).toBe("personalizar");
    expect(m.a.cheia()).toContain("Fecha toda semana, na sexta");
    m.a.aoClicar("au-p-dia", { v: "1" });
    expect(m.a.cheia()).toContain("O próximo balanço fecha no fim de segunda, 14 de dezembro.");
    m.a.aoClicar("au-p-tipo", { v: "dia" });
    m.a.aoClicar("au-p-hora", { v: "22" });
    expect(m.a.cheia()).toContain("Fecha todo dia, às 22h");
    expect(m.a.aoMudar("au-p-outra", "6")).toBe(true);
    expect(m.a.cheia()).toContain("O próximo balanço fecha amanhã, às 6h.");
    m.a.aoClicar("au-p-tipo", { v: "minutos" });
    m.a.aoClicar("au-p-atalho", { v: "120" });
    expect(m.a.cheia()).toContain("Fecha a cada 2 h");
    // Digitar troca só a prévia (o campo não é redesenhado) e trava o Aplicar fora do limite.
    expect(m.a.aoDigitar("au-p-n", "200")).toMatchObject({ valida: false });
    m.a.aoClicar("au-aplicar");
    expect(m.mudar).not.toHaveBeenCalled();
    expect(m.a.aoDigitar("au-p-n", "3")?.previa).toContain("Fecha a cada 3 h");
    m.a.aoClicar("au-p-unidade", { v: "min" });
    expect(m.a.cheia()).toContain("Escolha um intervalo de 5 minutos a 7 dias");
    m.a.aoClicar("au-p-unidade", { v: "h" });
    expect(m.mudar).not.toHaveBeenCalled();
    m.a.aoClicar("au-aplicar");
    expect(m.mudar).toHaveBeenCalledWith({ tipo: "minutos", n: 180 });
    await assentar();
    expect(m.a.menu()).toBeNull();
  });

  it("“A cada N tarefas…” abre o Personalizar já na unidade tarefas, com 20, e o Aplicar manda a contagem", async () => {
    const m = await naCheia();
    m.a.aoClicar("au-cadencia");
    expect(m.a.cheia()).toContain('data-act="au-por-tarefas"><span>A cada N tarefas…</span>');
    m.a.aoClicar("au-por-tarefas");
    expect(m.a.menu()).toBe("personalizar");
    expect(m.focar).toHaveBeenLastCalledWith("#au-p-n");
    expect(m.a.cheia()).toContain("Fecha a cada 20 tarefas");
    m.a.aoClicar("au-p-atalho", { v: "50" });
    expect(m.a.cheia()).toContain("Fecha a cada 50 tarefas");
    // Trocar de unidade não carrega o número de uma para a outra.
    m.a.aoClicar("au-p-unidade", { v: "min" });
    expect(m.a.cheia()).toContain("Fecha a cada 30 min");
    m.a.aoClicar("au-p-unidade", { v: "tarefas" });
    expect(m.a.aoDigitar("au-p-n", "3")).toMatchObject({ valida: false });
    expect(m.a.aoDigitar("au-p-n", "100")?.previa).toContain("Fecha a cada 100 tarefas");
    m.a.aoClicar("au-aplicar");
    expect(m.mudar).toHaveBeenCalledWith({ tipo: "casos", n: 100 });
  });

  it("Cancelar volta à lista sem mandar nada, e reabrir o Personalizar parte de novo da cadência que vale", async () => {
    const m = await naCheia();
    m.a.aoClicar("au-cadencia");
    m.a.aoClicar("au-personalizar");
    m.a.aoClicar("au-p-tipo", { v: "mes" });
    m.a.aoClicar("au-cadencia-lista");
    expect(m.a.menu()).toBe("lista");
    expect(m.mudar).not.toHaveBeenCalled();
    m.a.aoClicar("au-personalizar");
    expect(m.a.cheia()).toContain('aria-checked="true" data-act="au-p-tipo" data-v="semana"');
    // Fora do Personalizar, os campos dele não são de ninguém.
    m.a.aoClicar("au-cadencia-lista");
    expect(m.a.aoDigitar("au-p-n", "9")).toBeNull();
    expect(m.a.aoMudar("au-p-outra", "9")).toBe(false);
  });

  it("o clique fora e o Esc fecham só o menu; a tela cheia fica", async () => {
    const m = await naCheia();
    m.a.aoClicar("au-cadencia");
    expect(m.a.aoClicarFora({ closest: () => ({}) })).toBe(false);
    expect(m.a.aoClicarFora(null)).toBe(true);
    expect(m.a.menu()).toBeNull();
    expect(m.a.aberto()).toBe("cheia");
    m.a.aoClicar("au-cadencia");
    m.a.aoClicar("au-personalizar");
    expect(m.a.aoTeclar({ key: "Escape" })).toBe(true);
    expect(m.a.menu()).toBeNull();
    expect(m.a.aberto()).toBe("cheia");
  });

  it("a tela que não troca a cadência mostra a frase e nunca o menu", async () => {
    const m = await naCheia({ semTroca: true });
    m.a.aoClicar("au-cadencia");
    expect(m.a.cheia()).toContain("Fecha toda semana, na sexta");
    expect(m.a.cheia()).not.toContain('id="au-menu"');
  });
});

describe("ADR-205: o menu Ver o balanço de", () => {
  const assentar = () => new Promise((r) => setTimeout(r, 0));
  /** Quinta, 10 de dezembro de 2026, 15h em São Paulo. */
  const AGORA = Date.parse("2026-12-10T15:00:00-03:00");
  const sp = (iso: string) => Date.parse(`${iso}-03:00`);
  const SEMANA = { inicio: sp("2026-12-05T00:00:00"), fim: sp("2026-12-12T00:00:00") };
  const PASSADA = { inicio: sp("2026-11-28T00:00:00"), fim: sp("2026-12-05T00:00:00") };
  const LISTA = [{ ...SEMANA, total: 4, sozinhas: 1 }, { ...PASSADA, total: 9, sozinhas: 0 }, { inicio: sp("2026-11-21T00:00:00"), fim: sp("2026-11-28T00:00:00"), total: 0, sozinhas: 0 }];
  const TOTAIS = { sozinha: 1, conferida: 3, corrigida: 0, falhou: 0 };

  it("o nome de um período sai dos limites dele, no relógio do balanço", () => {
    expect(nomeDeUmPeriodo({ tipo: "semana", dia: 5 }, PASSADA, AGORA)).toBe("28 nov – 4 dez");
    expect(nomeDeUmPeriodo({ tipo: "mes" }, { inicio: sp("2026-11-01T00:00:00"), fim: sp("2026-12-01T00:00:00") }, AGORA)).toBe("Novembro");
    expect(nomeDeUmPeriodo({ tipo: "mes" }, { inicio: sp("2025-12-01T00:00:00"), fim: sp("2026-01-01T00:00:00") }, AGORA)).toBe("Dezembro de 2025");
    expect(nomeDeUmPeriodo({ tipo: "dia", hora: 18 }, { inicio: sp("2026-12-08T18:00:00"), fim: sp("2026-12-09T18:00:00") }, AGORA)).toBe("Qua, 9 dez");
    expect(nomeDeUmPeriodo({ tipo: "dia", hora: 0 }, { inicio: sp("2026-12-08T00:00:00"), fim: sp("2026-12-09T00:00:00") }, AGORA)).toBe("Ter, 8 dez");
    expect(nomeDeUmPeriodo({ tipo: "hora" }, { inicio: sp("2026-12-10T14:00:00"), fim: sp("2026-12-10T15:00:00") }, AGORA)).toBe("10 dez, 14:00–15:00");
  });

  it("a lista marca o período à vista, conta cada um e trava o que não teve nada", () => {
    const a = ligada({ atual: { ...SEMANA, totais: TOTAIS } });
    const html = menuDosPeriodos(a, { periodos: LISTA, agora: AGORA });
    expect(html).toContain(`aria-checked="true" data-act="au-per" data-v="${SEMANA.inicio}"><span><span class="au-menu-nome">Esta semana</span><span class="au-menu-det">em curso · 4 tarefas</span>`);
    expect(html).toContain('<span class="au-menu-nome">28 nov – 4 dez</span><span class="au-menu-det">9 tarefas · nenhuma sem você</span>');
    expect(html).toContain(`data-v="${LISTA[2]!.inicio}" disabled><span><span class="au-menu-nome">21 nov – 27 nov</span><span class="au-menu-det">nada terminou</span>`);
    expect(html).toContain("Os períodos seguem a cadência de agora (toda semana).");
    expect(menuDosPeriodos(a, { periodos: null, agora: AGORA })).toContain("Carregando…");
    const comErro = menuDosPeriodos(a, { periodos: null, agora: AGORA, erro: "Não consegui buscar os períodos. Tente de novo." });
    expect(comErro).toContain('role="alert">Não consegui buscar');
    expect(comErro).not.toContain("Carregando");
  });

  const montar = (o: { falha?: boolean } = {}) => {
    const q = quadro([{ id: "a", terminadaEm: 5 }, { id: "b", esperaPessoa: true }]);
    const ler = vi.fn((_: string, pedido?: { em?: number; periodos?: boolean }) => {
      if (o.falha && pedido) return Promise.reject(new Error("x"));
      const base = ligada({ atual: { ...SEMANA, totais: TOTAIS } });
      if (pedido?.em !== undefined) return Promise.resolve({ autonomia: { ...base, atual: { ...PASSADA, totais: { sozinha: 0, conferida: 9, corrigida: 0, falhou: 0 } }, passado: true, casos: [{ id: "c1", tarefaId: "t9", codigo: "PRO-9", titulo: "Proposta antiga", resultado: "conferida", terminadoEm: sp("2026-12-03T16:54:00") }] } as AutonomiaDoQuadroDto });
      return Promise.resolve({ autonomia: { ...base, ...(pedido?.periodos ? { periodos: LISTA } : {}) } as AutonomiaDoQuadroDto });
    });
    const focar = vi.fn();
    const a = criarAutonomiaDoQuadro({ quadro: () => q, ler, desenhar: vi.fn(), focar, hora, nome: () => "Propostas", agora: () => AGORA });
    return { a, ler, focar };
  };
  const naCheia = async (o: Parameters<typeof montar>[0] = {}) => {
    const m = montar(o);
    m.a.conferir();
    await assentar();
    m.a.aoClicar("au-cheia");
    return m;
  };

  it("abrir busca a lista uma vez; escolher um período passado troca a tela cheia e só ela", async () => {
    const m = await naCheia();
    expect(m.a.cheia()).toContain('data-act="au-periodo" aria-haspopup="menu" aria-expanded="false"><span>Esta semana</span>');
    m.a.aoClicar("au-periodo");
    expect(m.a.cheia()).toContain("Carregando…");
    await assentar();
    expect(m.ler).toHaveBeenLastCalledWith("q1", { periodos: true });
    expect(m.a.cheia()).toContain("28 nov – 4 dez");
    m.a.aoClicar("au-per", { v: String(PASSADA.inicio) });
    await assentar();
    expect(m.ler).toHaveBeenLastCalledWith("q1", { em: PASSADA.inicio });
    expect(m.a.menu()).toBeNull();
    const passada = m.a.cheia() ?? "";
    expect(passada).toContain('aria-expanded="false"><span>28 nov – 4 dez</span>');
    expect(passada).toContain("9 tarefas terminaram. Nenhuma saiu sem você.");
    // O que espera a pessoa é de agora: não entra na conta de um período que já fechou.
    expect(passada).not.toContain("Precisa de você");
    // E cada linha diz o dia, não a hora.
    expect(passada).toContain("3 dez");
    expect(passada).not.toContain("9:12");
    // A régua do quadro segue no período em curso.
    expect(m.a.regua()).toContain("Esta semana");
    // Reabrir não busca a lista de novo; voltar ao em curso não vai ao servidor.
    m.a.aoClicar("au-periodo");
    m.a.aoClicar("au-per", { v: String(SEMANA.inicio) });
    expect(m.ler).toHaveBeenCalledTimes(3);
    expect(m.a.cheia()).toContain("<span>Esta semana</span>");
    expect(m.a.cheia()).toContain("Precisa de você");
  });

  it("sair da tela cheia esquece o período passado; Esc e o clique fora fecham só o menu", async () => {
    const m = await naCheia();
    m.a.aoClicar("au-periodo");
    await assentar();
    expect(m.a.aoTeclar({ key: "Escape" })).toBe(true);
    expect(m.a.menu()).toBeNull();
    expect(m.focar).toHaveBeenLastCalledWith('[data-act="au-periodo"]');
    m.a.aoClicar("au-periodo");
    expect(m.a.aoClicarFora(null)).toBe(true);
    expect(m.a.cheia()).toContain("au-tela");
    m.a.aoClicar("au-periodo");
    m.a.aoClicar("au-per", { v: String(PASSADA.inicio) });
    await assentar();
    m.a.aoClicar("au-voltar");
    m.a.aoClicar("au-cheia");
    expect(m.a.cheia()).toContain("<span>Esta semana</span>");
  });

  it("a falha da busca fica escrita no menu", async () => {
    const m = await naCheia({ falha: true });
    m.a.aoClicar("au-periodo");
    await assentar();
    expect(m.a.cheia()).toContain("Não consegui buscar os períodos. Tente de novo.");
  });
});

describe("ADR-205: o cartão O balanço fechou", () => {
  const assentar = () => new Promise((r) => setTimeout(r, 0));
  const AGORA = Date.parse("2026-12-10T15:00:00-03:00");
  const sp = (iso: string) => Date.parse(`${iso}-03:00`);
  const PASSADA = { inicio: sp("2026-11-28T00:00:00"), fim: sp("2026-12-05T00:00:00") };
  const balanco = (m: Record<string, unknown> = {}) => ({ id: "p1", quadroId: "q1", quadro: "Propostas", agenteId: "a1", cadencia: { tipo: "semana", dia: 5 } as const, ...PASSADA, totais: { sozinha: 21, conferida: 15, corrigida: 3, falhou: 1 }, anterior: null, ...m });

  it("diz o quadro, o período que fechou e a conta, com a barra e os dois caminhos", () => {
    const html = cartaoDoBalanco(balanco(), AGORA);
    expect(html).toContain('<b class="dec-quem">Propostas</b><span class="dec-tipo"> · 28 nov – 4 dez fechou</span>');
    expect(html).toContain("21 de 40 tarefas saíram sem você.</p>");
    expect(html.match(/au-trecho/g)).toHaveLength(4);
    expect(html).toContain('data-act="dispensar-balanco" data-id="p1"');
    expect(html).toContain(`data-act="abrir-balanco" data-id="p1" data-agente="a1" data-quadro="q1" data-em="${PASSADA.inicio}">Abrir a Autonomia</button>`);
  });

  it("compara com o período antes dele quando houve conta, e não diz 0 de N", () => {
    expect(cartaoDoBalanco(balanco({ anterior: { sozinha: 0, conferida: 4, corrigida: 0, falhou: 0 } }), AGORA)).toContain("21 de 40 tarefas saíram sem você. No período anterior, nenhuma.");
    expect(cartaoDoBalanco(balanco({ anterior: { sozinha: 3, conferida: 1, corrigida: 0, falhou: 0 } }), AGORA)).toContain("No período anterior, 3 de 4.");
    expect(cartaoDoBalanco(balanco({ totais: { sozinha: 0, conferida: 9, corrigida: 0, falhou: 0 } }), AGORA)).toContain("Nenhuma das 9 tarefas saiu sem você.");
    expect(cartaoDoBalanco(balanco({ totais: { sozinha: 0, conferida: 1, corrigida: 0, falhou: 0 } }), AGORA)).toContain("1 tarefa terminou, e não foi sem você.");
    expect(cartaoDoBalanco(balanco({ quadro: "<b>x</b>" }), AGORA)).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  it("o pedido de fora abre a tela cheia do quadro certo, no período do cartão, quando a conta chega", async () => {
    const SEMANA = { inicio: sp("2026-12-05T00:00:00"), fim: sp("2026-12-12T00:00:00") };
    let q = quadro([{ id: "a", terminadaEm: 5 }]);
    const base = ligada({ atual: { ...SEMANA, totais: { sozinha: 1, conferida: 0, corrigida: 0, falhou: 0 } } });
    const ler = vi.fn((_: string, pedido?: { em?: number }) => Promise.resolve({ autonomia: (pedido?.em !== undefined ? { ...base, atual: { ...PASSADA, totais: { sozinha: 2, conferida: 0, corrigida: 0, falhou: 0 } }, passado: true } : base) as AutonomiaDoQuadroDto }));
    let relogio = AGORA;
    const a = criarAutonomiaDoQuadro({ quadro: () => q, ler, desenhar: vi.fn(), focar: vi.fn(), hora, nome: () => "Propostas", agora: () => relogio });
    a.pedirCheia("q1", PASSADA.inicio);
    expect(a.cheia()).toBeNull();
    a.conferir();
    await assentar();
    await assentar();
    expect(ler).toHaveBeenLastCalledWith("q1", { em: PASSADA.inicio });
    expect(a.cheia()).toContain("<span>28 nov – 4 dez</span>");
    // Já com a conta na tela, o pedido é atendido na conferência seguinte; em null = o período em curso.
    a.aoClicar("au-voltar");
    a.pedirCheia("q1", null);
    a.conferir();
    expect(a.cheia()).toContain("<span>Esta semana</span>");
    // O pedido de outro quadro não abre nada neste; espera o quadro dele chegar à tela, e caduca se não chegar.
    a.aoClicar("au-voltar");
    a.pedirCheia("q9", null);
    a.conferir();
    expect(a.cheia()).toBeNull();
    q = quadro([], "q9");
    a.conferir();
    await assentar();
    expect(a.cheia()).toContain("au-tela");
    a.aoClicar("au-voltar");
    a.pedirCheia("q1", null);
    relogio += 20_000;
    a.conferir();
    q = quadro([{ id: "a", terminadaEm: 5 }]);
    a.conferir();
    await assentar();
    expect(a.cheia()).toBeNull();
  });
});
