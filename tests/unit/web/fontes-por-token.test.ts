import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Design system (ADR-167, docs/design-system/componentes.md): a fonte mora em web/tokens.css (`--font-*`) e o resto usa
 * `var(--font-…)` ou `inherit`. Este teste impede `font-family` escrita direto num CSS de componente. As linhas abaixo
 * são o legado de antes da regra (item de migração em componentes.md); linha nova entra pelo token, ou numa linha marcada
 * com "fonte-fixa: <motivo>" quando for de propósito. A cor literal já é barrada por cores-por-token.test.ts e
 * react-regras.test.ts; nos .ts/.tsx, cor e fonte literais são barradas pelo ESLint (eslint.config.mjs).
 */
const RAIZ = new URL("../../../web/", import.meta.url);
/** Arquivo → quantas `font-family` literais ele ainda tem (legado de antes da regra; só pode cair). */
const LEGADO: Record<string, number> = { "chat-formato.css": 1, "interface.css": 1 };

const cssDe = (dir: URL, prefixo = ""): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === "public" || e.name === "vendor" ? [] : cssDe(new URL(`${e.name}/`, dir), `${prefixo}${e.name}/`);
    return e.name.endsWith(".css") && e.name !== "tokens.css" ? [`${prefixo}${e.name}`] : [];
  });

const literais = (texto: string): number =>
  texto.split("\n").filter((l) => !l.includes("fonte-fixa:")).join("\n")
    .match(/font-family\s*:\s*(?!\s*(?:var\(--font|inherit))[^;}]+/g)?.length ?? 0;

describe("fontes só por token", () => {
  it("nenhum CSS de componente escreve font-family fora de var(--font-…)/inherit além do legado contado", () => {
    const acima = cssDe(RAIZ)
      .map((nome) => ({ nome, n: literais(readFileSync(new URL(nome, RAIZ), "utf8")) }))
      .filter(({ nome, n }) => n > (LEGADO[nome] ?? 0))
      .map(({ nome, n }) => `${nome}: ${n} font-family literal(is); use var(--font-…) de web/tokens.css`);
    expect(acima).toEqual([]);
  });
});
