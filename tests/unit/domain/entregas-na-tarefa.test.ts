import { describe, expect, it } from "vitest";
import { LIMITE_POR_FAMILIA } from "../../../src/contracts/anexo.ts";
import { classificar, exibicaoDe, familiaDaMidia, pareceTextoUtf8 } from "../../../src/domain/midia.ts";
import { lerOp } from "../../../src/domain/quadro.ts";
import { png } from "../../fixtures/midia/construir.ts";

/** XUM-40: o relatório markdown como entrega do bot e o `anexos` do comentar (o domínio puro). */
const txt = (s: string) => new TextEncoder().encode(s);

describe("markdown como mídia do bot (XUM-40)", () => {
  it("entra pelo nome .md/.markdown com bytes de texto UTF-8; vira cartão (prévia), nunca prévia de mídia", () => {
    expect(classificar(txt("# Título\n\n- item ☕\n"), 22, "README.md")).toEqual({ mime: "text/markdown", familia: "markdown", semBytes: false });
    expect(classificar(txt("x"), 1, "notas.MARKDOWN")).toMatchObject({ mime: "text/markdown" });
    expect(familiaDaMidia("text/markdown")).toBe("markdown");
    expect(exibicaoDe("markdown", false)).toBe("cartao");
    expect(classificar(txt("x"), LIMITE_POR_FAMILIA.markdown + 1, "grande.md")?.semBytes).toBe(true);
  });

  it("sem o nome, com outra extensão ou com bytes que não são texto: recusado; magic bytes ganham do nome", () => {
    expect(classificar(txt("# Título"), 8)).toBeNull();
    expect(classificar(txt("# Título"), 8, "notas.txt")).toBeNull();
    expect(classificar(new Uint8Array([0x23, 0x00, 0x41]), 3, "x.md")).toBeNull();
    expect(classificar(new Uint8Array([0xc3, 0x28]), 2, "x.md")).toBeNull();
    // Um PNG chamado .md continua PNG (o tipo vem dos bytes).
    expect(classificar(png(4, 4), 100, "capa.md")).toMatchObject({ mime: "image/png" });
  });

  it("pareceTextoUtf8: UTF-8 bem formado, sem controle; a sequência cortada no fim só vale na cabeça cortada", () => {
    expect(pareceTextoUtf8(txt("ação ☕ 😀\n\tok\r\n"), false)).toBe(true);
    expect(pareceTextoUtf8(new Uint8Array(), false)).toBe(false);
    expect(pareceTextoUtf8(new Uint8Array([0x41, 0x00]), false)).toBe(false);
    expect(pareceTextoUtf8(new Uint8Array([0x1b, 0x5b]), false)).toBe(false);
    expect(pareceTextoUtf8(new Uint8Array([0xc0, 0xaf]), false)).toBe(false); // sobrelongo
    expect(pareceTextoUtf8(new Uint8Array([0xed, 0xa0, 0x80]), false)).toBe(false); // surrogate
    expect(pareceTextoUtf8(new Uint8Array([0xf4, 0x90, 0x80, 0x80]), false)).toBe(false); // acima de U+10FFFF
    const cortado = txt("abc😀").subarray(0, 5); // "abc" + 2 dos 4 bytes do emoji
    expect(pareceTextoUtf8(cortado, false)).toBe(false);
    expect(pareceTextoUtf8(cortado, true)).toBe(true);
    expect(pareceTextoUtf8(new Uint8Array([0x41, 0xf0, 0x41]), true)).toBe(false);
  });
});

describe("gerir_quadro comentar {anexos} (XUM-40)", () => {
  it("aceita ids e nomes, sem repetir; ausente fica de fora", () => {
    expect(lerOp({ tipo: "comentar", tarefa: "XUM-40", texto: "evidência", anexos: ["evidencia.mp4", "  README.md ", "evidencia.mp4"] }))
      .toEqual({ tipo: "comentar", tarefa: "XUM-40", texto: "evidência", anexos: ["evidencia.mp4", "README.md"] });
    expect(lerOp({ tipo: "comentar", tarefa: "XUM-40", texto: "oi" })).toEqual({ tipo: "comentar", tarefa: "XUM-40", texto: "oi" });
  });

  it("recusa lista inválida, caminho com pasta e mais de 20, com a frase que diz o que fazer", () => {
    expect(lerOp({ tipo: "comentar", tarefa: "T", texto: "x", anexos: "a.mp4" })).toMatchObject({ erro: expect.stringContaining("lista") });
    expect(lerOp({ tipo: "comentar", tarefa: "T", texto: "x", anexos: [""] })).toMatchObject({ erro: expect.stringContaining("lista") });
    expect(lerOp({ tipo: "comentar", tarefa: "T", texto: "x", anexos: ["docs/evidencias/a.mp4"] })).toMatchObject({ erro: expect.stringContaining("anexar_midia") });
    expect(lerOp({ tipo: "comentar", tarefa: "T", texto: "x", anexos: Array.from({ length: 21 }, (_, i) => `a${i}.png`) })).toMatchObject({ erro: expect.stringContaining("20") });
  });
});
