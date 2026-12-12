import { describe, expect, it } from "vitest";
import type { AnexoDaTarefa } from "../../../src/contracts/anexo.ts";
import type { TarefaDto } from "../../../src/contracts/quadro.ts";
import { citacaoDoNo, textoDaCitacao } from "../../../web/lib/citar-na-tela.ts";
import { criarComentariosNaTela } from "../../../web/lib/comentarios-na-tela.ts";

/**
 * 2026-11-10: o "Citar" e o estado local da lateral e do topo da tarefa aberta (o ⋯, o seletor do Quadro, a nota "vai
 * começar"). Importa código de DOM (sem jsdom: falsos mínimos); quem o checa é o tsconfig.web.json.
 */

describe("D · Citar", () => {
  /** Um falso mínimo do DOM: o alvo, o card e a thread (closest/matches/querySelector). */
  const falso = (o: { alvo: "com" | "desc" | null; th?: { pedido?: boolean; raiz: string } }) => {
    const raiz = { id: `com-${o.th?.raiz ?? ""}` };
    const th = o.th ? { classList: { contains: (c: string) => c === "ta-th-pedido" && !!o.th?.pedido }, querySelector: () => raiz } : null;
    const com = { querySelector: () => ({ textContent: " Vera " }), closest: () => th };
    const alvo = o.alvo ? { matches: (s: string) => o.alvo === "desc" && s.includes("ta-desc"), closest: () => com } : null;
    return { closest: () => alvo };
  };
  it("no texto de uma resposta: a thread é a raiz, o nome é o do card; na descrição e no pedido, o campo do fim", () => {
    expect(citacaoDoNo(falso({ alvo: "com", th: { raiz: "c1" } }) as never, "  um   trecho ")).toEqual({ raiz: "c1", nome: "Vera", trecho: "um trecho" });
    expect(citacaoDoNo(falso({ alvo: "desc" }) as never, "x")).toEqual({ raiz: null, nome: "Descrição", trecho: "x" });
    expect(citacaoDoNo(falso({ alvo: "com", th: { raiz: "p1", pedido: true } }) as never, "x")?.raiz).toBeNull();
    expect(citacaoDoNo(falso({ alvo: null }) as never, "x")).toBeNull();
    expect(citacaoDoNo(falso({ alvo: "com", th: { raiz: "c1" } }) as never, "   ")).toBeNull();
  });
  it("a citação é a do celular: '> Nome: trecho' e a linha em branco", () => {
    expect(textoDaCitacao({ nome: "Vera", trecho: "um trecho" })).toBe("> Vera: um trecho\n\n");
  });
  it("citar abre a thread e põe a citação no começo do campo (o que já havia fica depois)", () => {
    let redesenhos = 0;
    const coms = criarComentariosNaTela({ api: () => ({ comentariosDaTarefa: () => new Promise(() => {}) }), redesenhar: () => { redesenhos++; } });
    coms.abrir("a", "t1");
    const campo = { value: "já escrito", maxLength: 4000, focus() {}, setSelectionRange() {}, scrollIntoView() {} };
    const ids: string[] = [];
    const doc = { getElementById: (id: string) => { ids.push(id); return campo; } } as unknown as Document;
    coms.citar("c1", "> Vera: x\n\n", doc);
    expect(ids).toEqual(["qd-com-t1-c1"]);
    expect(campo.value).toBe("> Vera: x\n\njá escrito");
    expect(redesenhos).toBeGreaterThan(0);
    coms.citar(null, "> Descrição: y\n\n", doc);
    expect(ids.at(-1)).toBe("qd-com-t1");
  });
});

describe("o estado local da lateral (comentarios-na-tela)", () => {
  const doc = { querySelector: () => null, getElementById: () => null } as unknown as Document;
  it("o seletor do Quadro (P3) abre e fecha; o 'Mover para outro quadro…' do ⋯ o abre; o ⋯ abre e fecha; o fechar dos menus diz se havia algo aberto", () => {
    const coms = criarComentariosNaTela({ api: () => null, redesenhar: () => {} });
    expect(coms.aoClicar("quadro-mover", { dataset: {} }, doc)).toBe(true);
    expect(coms.lateral("t1").moverAberto).toBe(true);
    coms.aoClicar("quadro-mover", { dataset: {} }, doc);
    expect(coms.lateral("t1").moverAberto).toBe(false);
    coms.aoClicar("tmenu-mover", { dataset: {} }, doc);
    expect(coms.lateral("t1").moverAberto).toBe(true);
    coms.aoClicar("tmenu", { dataset: {} }, doc);
    expect(coms.lateral("t1").moverAberto).toBe(false);
    coms.aoClicar("tmenu", { dataset: {} }, doc);
    coms.aoClicar("tmenu-status", { dataset: {} }, doc);
    expect(coms.lateral("t1").menu).toEqual({ aberto: true, status: true });
    expect(coms.fecharMenus()).toBe(true);
    expect(coms.fecharMenus()).toBe(false);
  });
  it("a nota 'vai começar' vale alguns segundos depois da escolha", () => {
    const coms = criarComentariosNaTela({ api: () => null, redesenhar: () => {} });
    coms.notar("status", "Ada vai começar", 1_000);
    expect(coms.lateral("t1", 2_000).notas).toEqual({ status: "Ada vai começar" });
    expect(coms.lateral("t1", 60_000).notas).toEqual({});
  });
});

describe("o vídeo das Entregas que toca na lateral (XUM-85)", () => {
  const video: AnexoDaTarefa = { id: "a1b2c3d4-0000-4000-8000-000000000001", nome: "evidencia.mp4", mime: "video/mp4", tamanho: 2048, origem: "bot", comentarioId: null, entregueEm: 1, autorNome: "Bot Dev" };
  const tarefa = { id: "t1", quadroId: "q", titulo: "T", descricao: "", status: "fazendo", agenteId: null, movimentos: [], linhas: [] } as never as TarefaDto;
  const montar = async () => {
    const coms = criarComentariosNaTela({ api: () => ({ comentariosDaTarefa: async () => ({ comentarios: [], entregas: [video] }), urlEntrega: (_a: string, _t: string, id: string) => `/anexos/${id}` }), redesenhar: () => {} });
    coms.abrir("a", "t1");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const lado = (): string => coms.partes(tarefa, { colunas: [], agente: () => null, nomes: [], passos: () => null })!.entregas;
    return { coms, lado };
  };

  it("recolher e reabrir as Entregas não volta a tocar o vídeo sozinho (com som)", async () => {
    const { coms, lado } = await montar();
    const doc = { querySelector: () => null, getElementById: () => null } as never as Document;
    expect(lado()).not.toContain("<video");
    coms.aoClicar("entrega-tocar", { dataset: { anexoId: video.id } }, doc);
    expect(lado()).toContain(" autoplay ");
    coms.aoClicar("lado-sec", { dataset: { sec: "ent" } }, doc);
    coms.aoClicar("lado-sec", { dataset: { sec: "ent" } }, doc);
    expect(lado()).not.toContain("<video");
    expect(lado()).toContain('aria-expanded="false"');
  });
});
