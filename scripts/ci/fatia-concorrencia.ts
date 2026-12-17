/**
 * definido em 2026-11-04: a CI divide os testes de concorrência (que rodam em série, singleFork) em jobs paralelos. Este
 * script imprime, um por linha, os arquivos de uma fatia, para o `vitest run --project concurrency <arquivos>`:
 *
 *   node scripts/ci/fatia-concorrencia.ts 1/2     # a metade 1 de 2, sem os arquivos de navegador
 *   node scripts/ci/fatia-concorrencia.ts navegador  # só os que precisam do Chromium (todos)
 *   node scripts/ci/fatia-concorrencia.ts navegador:1/2  # a metade 1 deles (jobs `navegador N/2`)
 *
 * Os arquivos de navegador (`*-chrome`, a tela.capturar e o bot de QA) ficam fora das fatias numeradas porque pedem a
 * web montada e o Chromium. A distribuição é gulosa pelo tamanho do arquivo (do maior para o menor, cada um na fatia
 * mais leve): determinística e, medido em 2026-11-04 contra os tempos reais da main, equilibra melhor que o rodízio
 * alfabético (6,9 min × 4,3 min, contra 3,4 × 7,8; o tamanho correlaciona 0,67 com o tempo). Por que um script e não
 * `--exclude`/`--shard` do vitest: com projetos, o `--exclude` da linha de comando não entra no `include` do projeto,
 * e a lista explícita é conferível (`vitest list`).
 */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const PASTA = "tests/concurrency";

/** Precisam do Chromium (NOD_CHROME) e da web montada: rodam só no job `navegador`. */
export function ehDeNavegador(arquivo: string): boolean {
  return /-chrome\.test\.ts$/.test(arquivo) || /\/(tela-capturar|qa-pelas-acoes)\.test\.ts$/.test(arquivo);
}

export type Arquivo = { caminho: string; bytes: number };

/**
 * definido em 2026-12-03 (vazão da esteira): o tamanho não prevê bem o tempo dos arquivos de navegador. As três
 * jornadas mais pesadas (jornadas-ia-b 205 s, falas-durante-trabalho 158 s, comportamentos 144 s) caíam juntas na
 * fatia 2: 651 s de testes contra 308 s da fatia 1, e o `navegador 2/2` virou o caminho crítico da CI (11,2 min de
 * média contra 7,0 min). Os arquivos com tempo medido (segundos, run 47188249867 de 03/12, só os ≥ 10 s) entram na
 * gulosa pelo tempo (convertido em bytes equivalentes por BYTES_POR_SEGUNDO); os outros, pelo tamanho. Arquivo novo pesado:
 * acrescente aqui o tempo do log do vitest.
 */
export const SEGUNDOS_MEDIDOS: Readonly<Record<string, number>> = {
  "tests/concurrency/jornadas-ia-b-chrome.test.ts": 205,
  "tests/concurrency/quadro-rolagem-chrome.test.ts": 168,
  "tests/concurrency/falas-durante-trabalho-chrome.test.ts": 158,
  "tests/concurrency/comportamentos-chrome.test.ts": 144,
  "tests/concurrency/quadro-chrome.test.ts": 49,
  "tests/concurrency/quadro-pilula-chrome.test.ts": 34,
  "tests/concurrency/entregas-card-chrome.test.ts": 19,
  "tests/concurrency/quadro-jornada-chrome.test.ts": 13,
  "tests/concurrency/dialogos-react-chrome.test.ts": 13,
  "tests/concurrency/quadro-composer-chrome.test.ts": 12,
  "tests/concurrency/conversa-ada2-f5-chrome.test.ts": 12,
  "tests/concurrency/qa-pelas-acoes.test.ts": 11,
};

/** Bytes por segundo de teste: a ordem de grandeza dos arquivos leves medidos. */
export const BYTES_POR_SEGUNDO = 4000;

/**
 * Peso do arquivo na gulosa, na escala de bytes (inteiro, para empate exato): o tempo medido convertido em bytes
 * equivalentes, senão o próprio tamanho.
 */
export function peso(a: Arquivo): number {
  const medido = SEGUNDOS_MEDIDOS[a.caminho];
  return medido === undefined ? a.bytes : medido * BYTES_POR_SEGUNDO;
}

export function listarArquivos(raiz: string): Arquivo[] {
  return readdirSync(join(raiz, PASTA))
    .filter((n) => n.endsWith(".test.ts"))
    .sort()
    .map((n) => ({ caminho: `${PASTA}/${n}`, bytes: statSync(join(raiz, PASTA, n)).size }));
}

/**
 * A fatia `n` de `total` (1-based) dos arquivos sem navegador: do maior para o menor, cada arquivo vai para a fatia
 * mais leve até ali (empate: a de menor índice). "navegador" devolve os outros; "navegador:N/TOTAL" divide esses do
 * mesmo jeito (definido em 2026-11-17: o job navegador era o mais lento da CI, 8,5 min, e passou a duas fatias). A
 * saída vem em ordem alfabética.
 */
export function fatia(arquivos: Arquivo[], pedido: string): string[] {
  const deNavegador = arquivos.filter((a) => ehDeNavegador(a.caminho));
  if (pedido === "navegador") return deNavegador.map((a) => a.caminho);
  const m = /^(navegador:)?([1-9]\d*)\/([1-9]\d*)$/.exec(pedido);
  if (!m) throw new Error(`fatia inválida: ${pedido} (use N/TOTAL, ex. 1/2, navegador ou navegador:N/TOTAL)`);
  const n = Number(m[2]);
  const total = Number(m[3]);
  if (n > total) throw new Error(`fatia ${n} maior que o total ${total}`);
  return distribuir(m[1] ? deNavegador : arquivos.filter((a) => !ehDeNavegador(a.caminho)), total)[n - 1]!.sort();
}

/** Gulosa pelo peso (tempo medido ou estimado): do mais pesado para o mais leve, cada arquivo vai para a fatia mais leve até ali (empate: a de menor índice). */
function distribuir(arquivos: Arquivo[], total: number): string[][] {
  const carga = new Array<number>(total).fill(0);
  const fatias = Array.from({ length: total }, () => [] as string[]);
  const porPeso = [...arquivos].sort((a, b) => peso(b) - peso(a) || a.caminho.localeCompare(b.caminho));
  for (const a of porPeso) {
    const i = carga.indexOf(Math.min(...carga));
    fatias[i]!.push(a.caminho);
    carga[i]! += peso(a);
  }
  return fatias;
}

if (process.argv[1]?.endsWith("fatia-concorrencia.ts")) {
  const pedido = process.argv[2] ?? "";
  const lista = fatia(listarArquivos(process.cwd()), pedido);
  if (lista.length === 0) {
    process.stderr.write(`fatia ${pedido} vazia\n`);
    process.exit(1);
  }
  process.stdout.write(lista.join("\n") + "\n");
}
