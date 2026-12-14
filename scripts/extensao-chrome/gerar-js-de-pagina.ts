// Gera `extensao-chrome/js-de-pagina.js` a partir dos JS de página fixos do motor do navegador (ADR-208): a extensão
// roda exatamente o mesmo texto que o navegador do bot roda no servidor. Uso: `node scripts/extensao-chrome/gerar-js-de-pagina.ts`.
// O teste `tests/unit/navegador/extensao-chrome.test.ts` falha se o arquivo gerado ficar diferente da fonte.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { JS_CAMPOS_LOGIN, JS_FOCADO, jsDescreverElemento } from "../../src/adapters/navegador/motor-agent-browser.ts";

const MARCA = "const bruto = document.activeElement;";

export function gerarJsDePagina(): string {
  const molde = jsDescreverElemento(null);
  if (molde.split(MARCA).length !== 2) throw new Error("o molde de jsDescreverElemento mudou: ajuste a marca do gerador");
  return [
    "// GERADO por scripts/extensao-chrome/gerar-js-de-pagina.ts a partir de src/adapters/navegador/motor-agent-browser.ts.",
    "// Não edite à mão: mude a fonte e rode o gerador.",
    "",
    `export const JS_CAMPOS_LOGIN = ${JSON.stringify(JS_CAMPOS_LOGIN)};`,
    "",
    `export const JS_FOCADO = ${JSON.stringify(JS_FOCADO)};`,
    "",
    `const MOLDE_DESCREVER = ${JSON.stringify(molde)};`,
    "",
    "/** O elemento sob o ponto (ou o focado); o ponto entra como número. */",
    "export function jsDescreverElemento(ponto) {",
    `  if (!ponto) return MOLDE_DESCREVER;`,
    `  return MOLDE_DESCREVER.replace(${JSON.stringify(MARCA)}, () => \`const bruto = document.elementFromPoint(\${Number(ponto.x)}, \${Number(ponto.y)});\`);`,
    "}",
    "",
  ].join("\n");
}

if (process.argv[1]?.endsWith("gerar-js-de-pagina.ts")) writeFileSync(join(process.cwd(), "extensao-chrome", "js-de-pagina.js"), gerarJsDePagina());
