/**
 * definido em 2026-12-02 ("CI só no lançamento"): imprime, um por linha, os arquivos com teste em quarentena
 * (tests/quarentena.ts) de uma pasta, para o passo "Quarentena (não bloqueia)" da CI rodar só eles com
 * `NOD_QUARENTENA=so npx vitest run --project <projeto> <arquivos>`. Sem nada em quarentena ali, não imprime nada (o
 * passo pula). O filtro opcional separa os de navegador (pedem a web montada e o Chromium) dos outros, como as fatias:
 *
 *   node scripts/ci/quarentena.ts tests/windows
 *   node scripts/ci/quarentena.ts tests/concurrency navegador
 *   node scripts/ci/quarentena.ts tests/concurrency sem-navegador
 */
import { arquivosEmQuarentena } from "../../tests/helpers/quarentena.ts";
import { QUARENTENA } from "../../tests/quarentena.ts";
import { ehDeNavegador } from "./fatia-concorrencia.ts";

export function arquivosDoPasso(pasta: string, filtro?: string): string[] {
  if (filtro !== undefined && filtro !== "navegador" && filtro !== "sem-navegador") throw new Error(`filtro inválido: ${filtro} (use navegador ou sem-navegador)`);
  const f = filtro === "navegador" ? ehDeNavegador : filtro === "sem-navegador" ? (a: string) => !ehDeNavegador(a) : undefined;
  return arquivosEmQuarentena(QUARENTENA, pasta, f);
}

if (process.argv[1]?.endsWith("quarentena.ts")) {
  const pasta = process.argv[2];
  if (!pasta) {
    process.stderr.write("uso: node scripts/ci/quarentena.ts <pasta> [navegador|sem-navegador]\n");
    process.exit(2);
  }
  const lista = arquivosDoPasso(pasta, process.argv[3]);
  if (lista.length) process.stdout.write(lista.join("\n") + "\n");
}
