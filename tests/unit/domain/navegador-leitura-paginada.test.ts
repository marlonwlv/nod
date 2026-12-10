import { describe, expect, it } from "vitest";
import {
  type BaseDaLeitura, contarMudancas, cursorDe, diffDeLinhas, entregaDaLeitura, lerCursor, type Op, PAGINA_ARVORE_CHARS, PAGINA_ARVORE_MIN_CHARS,
  paginarArvore, tamanhoDaPagina, textoDoDiff,
} from "../../../src/domain/navegador-leitura-paginada.ts";

/** XUM-51 (épico P2): a árvore em páginas por cursor e o diff contra a leitura anterior, sem Chrome. */
const SNAP = "00000000-0000-4000-8000-000000000001";
const arvoreDe = (n: number, prefixo = "item") => Array.from({ length: n }, (_, i) => `- link "${prefixo} ${i + 1}" [ref=e${i + 1}]`).join("\n");

/** Aplica o roteiro: as linhas que ficam e as que entram, na ordem, têm de dar a árvore nova. */
function aplicar(ops: readonly Op[], antes: readonly string[], depois: readonly string[]): string[] {
  const r: string[] = [];
  for (const o of ops) {
    if (o.tipo === "=") { expect(antes[o.a]).toBe(depois[o.b]); r.push(antes[o.a]!); } else if (o.tipo === "+") r.push(depois[o.b]!);
  }
  return r;
}

describe("tamanho da página", () => {
  it("segue 60% do teto de resultado, entre o piso e o padrão", () => {
    expect(tamanhoDaPagina()).toBe(PAGINA_ARVORE_CHARS);
    expect(tamanhoDaPagina(75_000)).toBe(PAGINA_ARVORE_CHARS);
    expect(tamanhoDaPagina(10_000)).toBe(6_000);
    expect(tamanhoDaPagina(1_000)).toBe(PAGINA_ARVORE_MIN_CHARS);
  });
});

describe("paginarArvore", () => {
  it("corta só entre linhas, cada página no limite e nada se perde", () => {
    const arvore = arvoreDe(2_000);
    const paginas = paginarArvore(arvore, 5_000);
    expect(paginas.length).toBeGreaterThan(1);
    for (const p of paginas) expect(p.length).toBeLessThanOrEqual(5_000);
    expect(paginas.join("\n")).toBe(arvore);
    // Nenhuma linha partida: cada página começa e termina numa linha inteira da árvore.
    const linhas = new Set(arvore.split("\n"));
    for (const p of paginas) for (const l of p.split("\n")) expect(linhas.has(l)).toBe(true);
  });

  it("árvore pequena é uma página só; vazia também", () => {
    expect(paginarArvore("- button \"Ok\" [ref=e1]", 5_000)).toEqual(["- button \"Ok\" [ref=e1]"]);
    expect(paginarArvore("", 5_000)).toEqual([""]);
  });

  it("uma linha maior que a página é a única cortada no meio", () => {
    const longa = `- paragraph: ${"x".repeat(12_000)}`;
    const paginas = paginarArvore(`- heading "Topo"\n${longa}\n- link "Fim"`, 5_000);
    expect(paginas[0]).toBe("- heading \"Topo\"");
    expect(paginas.at(-1)).toBe("- link \"Fim\"");
    expect(paginas.slice(1, -1).join("")).toBe(longa);
  });
});

describe("cursor", () => {
  it("ida e volta; recusa o que não é snapshot + página", () => {
    expect(lerCursor(cursorDe(SNAP, 3))).toEqual({ snapshotId: SNAP, pagina: 3 });
    for (const ruim of [undefined, 3, "", `${SNAP}.0`, `${SNAP}.-1`, `${SNAP}`, "abc.2", `${SNAP}.2;rm`, `${SNAP}.99999`]) expect(lerCursor(ruim)).toBeNull();
  });
});

describe("diffDeLinhas", () => {
  it("o roteiro reconstrói a árvore nova (aleatório, 300 casos)", () => {
    let semente = 7;
    const rnd = (n: number) => { semente = (semente * 1_103_515_245 + 12_345) % 2_147_483_648; return semente % n; };
    for (let caso = 0; caso < 300; caso++) {
      const antes = Array.from({ length: rnd(40) }, () => `l${rnd(8)}`);
      const depois = antes.filter(() => rnd(5) !== 0).flatMap((l) => (rnd(6) === 0 ? [l, `n${rnd(8)}`] : [l]));
      if (rnd(3) === 0) depois.unshift(`n${rnd(8)}`);
      const ops = diffDeLinhas(antes, depois, 10_000);
      expect(ops).not.toBeNull();
      expect(aplicar(ops!, antes, depois)).toEqual(depois);
      expect(ops!.filter((o) => o.tipo !== "+").map((o) => antes[o.a])).toEqual(antes);
    }
  });

  it("é mínimo no caso simples e respeita o teto de edições", () => {
    const antes = ["a", "b", "c", "d"];
    const depois = ["a", "x", "c", "d", "e"];
    expect(contarMudancas(diffDeLinhas(antes, depois)!)).toBe(3);
    expect(diffDeLinhas(arvoreDe(100).split("\n"), arvoreDe(100, "outro").split("\n"), 50)).toBeNull();
    expect(diffDeLinhas([], ["a", "b"], 1)).toBeNull();
  });
});

describe("textoDoDiff", () => {
  it("diff unificado com linhas 1-based e uma linha de contexto", () => {
    const antes = ["- heading \"Loja\"", "- button \"Carrinho (0)\" [ref=e1]", "- link \"A\" [ref=e2]", "- link \"B\" [ref=e3]", "- link \"C\" [ref=e4]", "- link \"D\" [ref=e5]"];
    const depois = [...antes];
    depois[1] = "- button \"Carrinho (1)\" [ref=e1]";
    depois.push("- alert \"Adicionado\" [ref=e6]");
    const t = textoDoDiff(diffDeLinhas(antes, depois)!, antes, depois);
    expect(t).toBe([
      "@@ -1,3 +1,3 @@", " - heading \"Loja\"", "-- button \"Carrinho (0)\" [ref=e1]", "+- button \"Carrinho (1)\" [ref=e1]", " - link \"A\" [ref=e2]",
      "@@ -6,1 +6,2 @@", " - link \"D\" [ref=e5]", "+- alert \"Adicionado\" [ref=e6]",
    ].join("\n"));
  });

  it("inserção numa lista vazia e remoção total dizem a posição", () => {
    expect(textoDoDiff(diffDeLinhas([], ["a"])!, [], ["a"])).toBe("@@ -0,0 +1,1 @@\n+a");
    expect(textoDoDiff(diffDeLinhas(["a"], [])!, ["a"], [])).toBe("@@ -1,1 +0,0 @@\n-a");
    expect(textoDoDiff(diffDeLinhas(["a"], ["a"])!, ["a"], ["a"])).toBe("");
  });
});

describe("entregaDaLeitura", () => {
  const base = (o: Partial<BaseDaLeitura> = {}): BaseDaLeitura => ({ snapshotId: SNAP, identidade: "turno|1|t1|i", arvore: arvoreDe(300), inteiraEntregue: true, ...o });
  const mudada = () => { const l = arvoreDe(300).split("\n"); l[10] = "- button \"Comprar\" [ref=e11]"; return l.join("\n"); };

  it("mesma identidade e base vista inteira: só o diff", () => {
    const e = entregaDaLeitura({ base: base(), identidade: "turno|1|t1|i", arvore: mudada(), tamanhoPagina: PAGINA_ARVORE_CHARS });
    expect(e).toMatchObject({ tipo: "incremental", base: SNAP, mudancas: 2 });
    expect(e.tipo === "incremental" && e.diff).toContain("+- button \"Comprar\" [ref=e11]");
  });

  it("nada mudou: incremental vazio", () => {
    expect(entregaDaLeitura({ base: base(), identidade: "turno|1|t1|i", arvore: arvoreDe(300), tamanhoPagina: PAGINA_ARVORE_CHARS })).toEqual({ tipo: "incremental", base: SNAP, diff: "", mudancas: 0 });
  });

  it("outra identidade, base vista pela metade, sem base ou pedido de completa: árvore inteira", () => {
    const a = mudada();
    for (const p of [
      { base: base(), identidade: "turno|2|t1|i" },
      { base: base({ inteiraEntregue: false }), identidade: "turno|1|t1|i" },
      { base: null, identidade: "turno|1|t1|i" },
      { base: base(), identidade: "turno|1|t1|i", completa: true },
    ]) expect(entregaDaLeitura({ ...p, arvore: a, tamanhoPagina: PAGINA_ARVORE_CHARS })).toEqual({ tipo: "completa", paginas: [a] });
  });

  it("diff maior que metade da árvore ou que a página: árvore inteira", () => {
    const outra = arvoreDe(300, "novo");
    expect(entregaDaLeitura({ base: base(), identidade: "turno|1|t1|i", arvore: outra, tamanhoPagina: PAGINA_ARVORE_CHARS }).tipo).toBe("completa");
    const pouca = mudada();
    expect(entregaDaLeitura({ base: base(), identidade: "turno|1|t1|i", arvore: pouca, tamanhoPagina: 50 }).tipo).toBe("completa");
  });
});
