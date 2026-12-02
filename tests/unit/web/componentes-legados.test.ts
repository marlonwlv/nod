import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * docs/design-system/componentes.md: a lista de componentes legados (eslint/componentes-legados.mjs) é a fonte da regra
 * de lint e da allowlist. Este teste mantém as três coisas juntas: todo nome da lista tem `@deprecated` no export, a
 * documentação cita o nome, e a allowlist só encolhe (arquivo que já migrou sai da lista).
 */
type Legado = { modulo: string; nomes: string[]; substituto: string; usos: string[] };
// O .mjs é o mesmo que o eslint.config.mjs lê (sem tipos: importado por caminho em variável).
const MODULO = "../../../eslint/componentes-legados.mjs";
type PorUso = { padrao: string; usos: string[] };
const { COMPONENTES_LEGADOS: LEGADOS, AVISO_DE_ESTADO_ERRO, BOTAO_CHEIO } = (await import(MODULO)) as {
  COMPONENTES_LEGADOS: Legado[];
  AVISO_DE_ESTADO_ERRO: PorUso;
  BOTAO_CHEIO: PorUso;
};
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
        // O caminho do import resolvido a partir do arquivo (pega `./pecas.tsx` da mesma pasta e `../telas/x.ts`).
        const usa = imports.some(([, nomes = "", de = ""]) => de.startsWith(".") && posix.join(posix.dirname(uso), de) === c.modulo && c.nomes.some((n) => new RegExp(`\\b${n}\\b`).test(nomes)));
        expect(usa).toBe(true);
      });
    }
  }

  // Legados que não são um export: o uso é procurado no texto dos arquivos e comparado com a lista, que só encolhe.
  const arquivosDoFront = execFileSync("git", ["ls-files", "--", "web", "desktop", "tests"], { cwd: RAIZ, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(ts|tsx|css|html)$/.test(f) && !f.startsWith("web/vendor/") && f !== "tests/unit/web/componentes-legados.test.ts");
  const casos: [string, PorUso, (f: string) => boolean, string][] = [
    ["avisoDeEstado no tom erro", AVISO_DE_ESTADO_ERRO, (f) => /\.tsx?$/.test(f) && /\bavisoDeEstado\b/.test(ler(f)) && f !== "web/lib/aviso-estado.ts", "use avisoErro (web/lib/card-proposta.ts) ou AvisoDeErro"],
    ["botão cheio (.bt.pri)", BOTAO_CHEIO, (f) => !f.startsWith("tests/"), "use o .bt em pílula (.dlg-ds, XUM-6); o único botão cheio é o Enviar"],
  ];
  for (const [nome, lista, alcance, dica] of casos) {
    it(`${nome}: só nos arquivos de antes da regra (${dica})`, () => {
      const re = new RegExp(lista.padrao);
      const achados = arquivosDoFront.filter(alcance).filter((f) => re.test(ler(f)));
      expect(achados.filter((f) => !lista.usos.includes(f)), "uso novo de legado").toEqual([]);
      expect(lista.usos.filter((f) => !achados.includes(f)), "migrou? tire o arquivo de eslint/componentes-legados.mjs").toEqual([]);
    });
  }
});
