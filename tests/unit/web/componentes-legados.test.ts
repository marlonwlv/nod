import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * docs/design-system/componentes.md: a lista de componentes legados (eslint/componentes-legados.mjs) é a fonte da regra
 * de lint e da allowlist. Este teste mantém as três coisas juntas: todo nome da lista tem `@deprecated` no export, a
 * documentação cita o nome, e a allowlist só encolhe (arquivo que já migrou sai da lista).
 */
type Legado = { modulo: string; nomes: string[]; substituto: string; usos: string[] };
// O .mjs é o mesmo que o eslint.config.mjs lê (sem tipos: importado por caminho em variável).
const MODULO = "../../../eslint/componentes-legados.mjs";
const LEGADOS = ((await import(MODULO)) as { COMPONENTES_LEGADOS: Legado[] }).COMPONENTES_LEGADOS;
const RAIZ = new URL("../../../", import.meta.url);
const ler = (caminho: string): string => readFileSync(new URL(caminho, RAIZ), "utf8");

describe("componentes legados do design system", () => {
  for (const c of LEGADOS) {
    for (const nome of c.nomes) {
      it(`${c.modulo}: ${nome} está marcado com @deprecated e na documentação`, () => {
        const linhas = ler(c.modulo).split("\n");
        const i = linhas.findIndex((l) => new RegExp(`^export (async )?(function|const) ${nome}\\b`).test(l));
        expect(i).toBeGreaterThan(0);
        const jsdoc = linhas.slice(Math.max(0, i - 12), i).join("\n");
        expect(jsdoc.slice(jsdoc.lastIndexOf("/**"))).toContain("@deprecated");
        expect(ler("docs/design-system/componentes.md")).toContain(`\`${nome}\``);
      });
    }
    for (const uso of c.usos) {
      it(`${uso} ainda importa ${c.nomes.join("/")} (se migrou, tire-o de eslint/componentes-legados.mjs)`, () => {
        const imports = [...ler(uso).matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)"/g)];
        const modulo = c.modulo.split("/").slice(-2).join("/");
        const usa = imports.some(([, nomes = "", de = ""]) => de.endsWith(modulo) && c.nomes.some((n) => new RegExp(`\\b${n}\\b`).test(nomes)));
        expect(usa).toBe(true);
      });
    }
  }
});
