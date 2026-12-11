// XUM-74 (QA-459): a ficha da vigia é secreta por bot e só entra na avaliação pela troca da marca.
import { describe, expect, it } from "vitest";
import { comFichaDaVigia, fichaDaVigia, jsVigiaPermissoes, MARCA_FICHA_VIGIA } from "../../../src/adapters/navegador/vigia-permissoes.ts";
import { DETECTAR_DESAFIO } from "../../../src/adapters/fundo/navegadores.ts";

const segredo = Buffer.alloc(32, 7);

describe("vigia de permissões: ficha secreta", () => {
  it("a ficha é estável por bot, muda entre bots e entre segredos, e é só hex", () => {
    const a = fichaDaVigia(segredo, "bot-a");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(fichaDaVigia(segredo, "bot-a")).toBe(a);
    expect(fichaDaVigia(segredo, "bot-b")).not.toBe(a);
    expect(fichaDaVigia(Buffer.alloc(32, 8), "bot-a")).not.toBe(a);
  });

  it("o script da vigia não põe nada no window nem leva nome do nod", () => {
    const js = jsVigiaPermissoes(fichaDaVigia(segredo, "bot-a"));
    expect(js).not.toMatch(/Symbol|window\s*\[|defineProperty\(window|nod/i);
  });

  it("DETECTAR_DESAFIO leva a marca, e a troca põe a ficha no lugar dela (sem a troca, a marca impede a leitura)", () => {
    expect(DETECTAR_DESAFIO).toContain(`"${MARCA_FICHA_VIGIA}"`);
    expect(DETECTAR_DESAFIO).not.toContain("nod.permissoes");
    const ficha = fichaDaVigia(segredo, "bot-a");
    const js = comFichaDaVigia(DETECTAR_DESAFIO, ficha);
    expect(js).not.toContain(MARCA_FICHA_VIGIA);
    expect(js).toContain(`"${ficha}"`);
    expect(comFichaDaVigia("1 + 1", ficha)).toBe("1 + 1");
  });

  it("ficha fora do formato não entra no JS", () => {
    expect(() => comFichaDaVigia(DETECTAR_DESAFIO, '"); alert(1); ("')).toThrow();
    expect(() => jsVigiaPermissoes("abc")).toThrow();
  });
});
