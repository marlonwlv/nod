import { describe, expect, it } from "vitest";
import type { SuaVezDto } from "../../../src/contracts/api.ts";
import type { QuadroDto } from "../../../src/contracts/quadro.ts";
import { alvoDaPendencia, documentoDoApp, lerPedidoDoApp, pedidoPermitido, pendenciasParaApp } from "../../../web/lib/app-instalado.ts";

const D = "11111111-1111-4111-8111-111111111111";
const Q = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const janela = {};
const msg = (data: unknown, o: { source?: unknown; origin?: string } = {}) => ({ source: o.source ?? janela, origin: o.origin ?? "null", data });

describe("ADA-351: o documento do app", () => {
  it("a CSP sem rede e a ponte vêm antes do HTML do terceiro", () => {
    const d = documentoDoApp("<script>fetch('https://x')</script>", { modo: "claro", cores: { ink: "#1c1c1c" } });
    expect(d.indexOf("default-src 'none'")).toBeLessThan(d.indexOf("fetch("));
    expect(d.indexOf("window,\"nod\"")).toBeLessThan(d.indexOf("fetch("));
    expect(d).toContain("--nod-ink:#1c1c1c");
  });
  it("o tema não escapa do <style> nem do <script>", () => {
    const d = documentoDoApp("", { modo: "escuro", cores: { ink: "red;}</style><script>x()</script>" } });
    expect(d).not.toContain("</style><script>x()");
  });
});

describe("ADA-351: o filtro dos pedidos do app", () => {
  it("só a janela do iframe, origem opaca, pedidos conhecidos", () => {
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 1, tipo: "ler", o_que: "pendencias" }), janela)).toEqual({ n: 1, tipo: "ler", o_que: "pendencias" });
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 1, tipo: "ler", o_que: "pendencias" }, { source: {} }), janela)).toBeNull();
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 1, tipo: "ler", o_que: "pendencias" }, { origin: "https://nodbot.ai" }), janela)).toBeNull();
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 1, tipo: "ler", o_que: "segredos" }), janela)).toBeNull();
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 2, tipo: "responder", id: `d:${D}`, texto: " sim " }), janela)).toEqual({ n: 2, tipo: "responder", id: `d:${D}`, texto: "sim" });
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 2, tipo: "responder", id: "d:../x", texto: "sim" }), janela)).toBeNull();
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 2, tipo: "responder", id: `d:${D}`, texto: "x".repeat(5000) }), janela)).toBeNull();
    expect(lerPedidoDoApp(msg({ nod: "pedido", n: 3, tipo: "aprovar", id: `d:${D}` }), janela)).toBeNull();
  });
  it("cada pedido exige a permissão dele", () => {
    const ler = { n: 1, tipo: "ler", o_que: "pendencias" } as const;
    expect(pedidoPermitido(ler, [])).toBe(false);
    expect(pedidoPermitido(ler, ["quadro.ler"])).toBe(true);
    expect(pedidoPermitido({ n: 1, tipo: "responder", id: `d:${D}`, texto: "x" }, ["conversa.ler"])).toBe(false);
    expect(pedidoPermitido({ n: 1, tipo: "responder", id: `t:${Q}:${T}`, texto: "x" }, ["conversa.escrever"])).toBe(false);
    expect(pedidoPermitido({ n: 1, tipo: "responder", id: `t:${Q}:${T}`, texto: "x" }, ["quadro.escrever"])).toBe(true);
    expect(pedidoPermitido({ n: 1, tipo: "abrir", id: `d:${D}` }, [])).toBe(true);
    expect(alvoDaPendencia(`t:${Q}:${T}`)).toEqual({ tipo: "tarefa", quadroId: Q, tarefaId: T });
  });
});

describe("ADA-351: a fila que o app vê", () => {
  const decisao = (tipo: string, id = D) => ({ id, tipo, agenteId: "a1", conversaId: "c1", frase: `frase ${tipo}`, criadoEm: "2026-12-06T10:00:00.000Z" });
  const suaVez = {
    itens: [
      { decisao: decisao("pergunta"), estadoColuna: "pendente", agenteNome: "Ada", pedido: { texto: "Qual prazo?", opcoes: ["Hoje", "Amanhã"], recomendada: 0, origem: null } },
      { decisao: decisao("aprovacao", "44444444-4444-4444-8444-444444444444"), estadoColuna: "pendente", agenteNome: "Gil", pedido: null },
      { decisao: decisao("pergunta", "55555555-5555-4555-8555-555555555555"), estadoColuna: "vencido", agenteNome: "Gil", pedido: null },
    ],
  } as unknown as SuaVezDto;
  const quadro = { id: Q, agenteId: "a1", tarefas: [{ id: T, codigo: "ADA-1", titulo: "Logo", esperaPessoa: true, pergunta: "Azul ou preto?", agenteId: "a1", agenteNome: "Ada", mudadoEm: 1, decide: null }, { id: "x", esperaPessoa: false, pergunta: null }] } as unknown as QuadroDto;
  it("com as duas leituras: perguntas, aprovações (só abrir) e tarefas; vencida fora", () => {
    const itens = pendenciasParaApp({ suaVez, quadros: [quadro], nomes: new Map(), dadas: ["conversa.ler", "quadro.ler"] });
    expect(itens.map((i) => [i.tipo, i.respondivel])).toEqual([["tarefa", true], ["pergunta", true], ["aprovacao", false]]);
    expect(itens[1]).toMatchObject({ texto: "Qual prazo?", opcoes: ["Hoje", "Amanhã"], recomendada: 0, bot: "Ada" });
    expect(itens[0]).toMatchObject({ id: `t:${Q}:${T}`, contexto: "Tarefa ADA-1 · Logo" });
  });
  it("sem permissão de leitura, nada", () => {
    expect(pendenciasParaApp({ suaVez, quadros: [quadro], nomes: new Map(), dadas: [] })).toEqual([]);
    expect(pendenciasParaApp({ suaVez, quadros: [quadro], nomes: new Map(), dadas: ["quadro.ler"] }).map((i) => i.tipo)).toEqual(["tarefa"]);
  });
});

describe("ADA-351: o card Instalar", () => {
  it("cabe nas 3 linhas do cardProposta e escapa o texto do pacote", async () => {
    const { renderCardApp } = await import("../../../web/telas/card-app.ts");
    const pac = { repo: "a/b", slug: "a/b", versao: "1.0.0", hash: "h", autor: "Ana", descricao: "<img src=x onerror=alert(1)>", permissoes: [{ id: "conversa.ler", motivo: "ver <b>", frase: "Ver as perguntas" }], conteudo: {} };
    const html = renderCardApp({ id: "p1", estado: "pendente" }, { kind: "app", alvoId: "x", alvoNome: "Vera", nome: "Inbox", icone: "lista", fonte: "pacote", fonteRef: "a/b", forma: "html", quemVe: "so_eu", regraPede: null, pacote: pac }, true);
    expect(html).toContain("Instalar o app Inbox em Vera");
    expect(html).toContain('data-act="recusar-decisao"');
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("Detalhes");
  });
});
