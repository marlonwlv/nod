/**
 * Árvore do navegador em páginas e em diferenças (XUM-51, épico P2: snapshots incrementais e paginados). Puro.
 *
 * Uma leitura grande (lojas, tabelas, painéis de admin) passava inteira e caía no corte genérico do proxy no meio de uma
 * linha, sem dizer de que geração era o resto. Aqui a árvore de UM snapshot se divide em páginas por linha; cada página
 * é pedida por um cursor que carrega o `snapshotId`, e o portão só a entrega enquanto a geração e as referências daquele
 * snapshot continuam valendo. Na leitura seguinte da mesma página (mesma geração, mesmas opções, mesmo turno, leitura
 * anterior inteira entregue), vai só o diff de linhas contra a anterior quando ele é bem menor que a árvore.
 */

/**
 * definido em 2026-12-10: 20 mil caracteres por página (~5 mil tokens), bem abaixo do corte do proxy (75 mil) e do
 * menor teto de resultado de ferramenta (8 mil, janela pequena: a página cai a 60% dele). 4 mil é o piso em que uma
 * página ainda mostra um formulário inteiro.
 */
export const PAGINA_ARVORE_CHARS = 20_000;
export const PAGINA_ARVORE_MIN_CHARS = 4_000;
/** Teto de edições do diff: acima disso a página mudou demais e a árvore inteira é mais clara para o modelo. */
export const DIFF_MAX_EDICOES = 400;
/** O diff só vale se for no máximo esta fração da árvore nova (OpenBot: diff maior que o full força o full). */
export const DIFF_FRACAO_MAX = 0.5;

/** O tamanho da página da árvore para o teto de resultado do turno (ausente = o padrão). */
export function tamanhoDaPagina(resultadoChars?: number): number {
  if (resultadoChars === undefined || !Number.isFinite(resultadoChars)) return PAGINA_ARVORE_CHARS;
  return Math.max(PAGINA_ARVORE_MIN_CHARS, Math.min(PAGINA_ARVORE_CHARS, Math.floor(resultadoChars * 0.6)));
}

/** Divide a árvore em páginas por linha; só uma linha maior que a página é cortada no meio. Árvore vazia = 1 página. */
export function paginarArvore(arvore: string, tamanho: number): string[] {
  const limite = Math.max(1, Math.floor(tamanho));
  const paginas: string[] = [];
  let atual: string[] = [];
  let chars = 0;
  const fechar = () => { if (atual.length > 0) { paginas.push(atual.join("\n")); atual = []; chars = 0; } };
  for (const linha of arvore.split("\n")) {
    if (linha.length > limite) {
      fechar();
      for (let i = 0; i < linha.length; i += limite) paginas.push(linha.slice(i, i + limite));
      continue;
    }
    const custo = linha.length + (atual.length > 0 ? 1 : 0);
    if (chars + custo > limite) fechar();
    chars += linha.length + (atual.length > 0 ? 1 : 0);
    atual.push(linha);
  }
  fechar();
  return paginas.length > 0 ? paginas : [""];
}

/** O cursor de uma página: o snapshot e o número (1-based). Opaco para o modelo; o portão confere a geração. */
export function cursorDe(snapshotId: string, pagina: number): string {
  return `${snapshotId}.${pagina}`;
}

export function lerCursor(v: unknown): { snapshotId: string; pagina: number } | null {
  if (typeof v !== "string") return null;
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([1-9]\d{0,3})$/u.exec(v.trim());
  if (!m) return null;
  return { snapshotId: m[1]!, pagina: Number(m[2]) };
}

export type Op = { tipo: "=" | "-" | "+"; a: number; b: number };

/**
 * O roteiro de edição mínimo entre duas listas de linhas (Myers, O((N+M)·D)), com prefixo e sufixo comuns cortados antes.
 * Mais de `maxEdicoes` = null (não vale o diff). Memória O(D²): o vetor de cada passo só tem as diagonais até D.
 */
export function diffDeLinhas(antes: readonly string[], depois: readonly string[], maxEdicoes = DIFF_MAX_EDICOES): Op[] | null {
  let ini = 0;
  while (ini < antes.length && ini < depois.length && antes[ini] === depois[ini]) ini++;
  let fimA = antes.length;
  let fimB = depois.length;
  while (fimA > ini && fimB > ini && antes[fimA - 1] === depois[fimB - 1]) { fimA--; fimB--; }
  const n = fimA - ini;
  const m = fimB - ini;
  const meio: Op[] = [];
  if (n + m > 0) {
    if (n === 0 || m === 0) {
      if (n + m > maxEdicoes) return null;
      for (let i = 0; i < n; i++) meio.push({ tipo: "-", a: ini + i, b: ini });
      for (let j = 0; j < m; j++) meio.push({ tipo: "+", a: fimA, b: ini + j });
    } else {
      const max = Math.min(n + m, maxEdicoes);
      const off = max + 1;
      let v = new Int32Array(2 * max + 3);
      const rastro: Int32Array[] = [];
      let achou = -1;
      for (let d = 0; d <= max && achou < 0; d++) {
        rastro.push(v.slice());
        const novo = v.slice();
        for (let k = -d; k <= d; k += 2) {
          let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
          let y = x - k;
          while (x < n && y < m && antes[ini + x] === depois[ini + y]) { x++; y++; }
          novo[off + k] = x;
          if (x >= n && y >= m) { achou = d; break; }
        }
        v = novo;
      }
      if (achou < 0) return null;
      // Volta do fim ao começo pelos vetores guardados (rastro[d] = o vetor ANTES do passo d).
      let x = n;
      let y = m;
      const rev: Op[] = [];
      for (let d = achou; d > 0; d--) {
        const vp = rastro[d]!;
        const k = x - y;
        const kAnt = k === -d || (k !== d && vp[off + k - 1]! < vp[off + k + 1]!) ? k + 1 : k - 1;
        const xAnt = vp[off + kAnt]!;
        const yAnt = xAnt - kAnt;
        // A cobra (linhas iguais) depois do passo; o que sobra é o passo: para baixo = linha nova, para o lado = saiu.
        while (x > xAnt && y > yAnt) { x--; y--; rev.push({ tipo: "=", a: ini + x, b: ini + y }); }
        if (x === xAnt) { y--; rev.push({ tipo: "+", a: ini + x, b: ini + y }); } else { x--; rev.push({ tipo: "-", a: ini + x, b: ini + y }); }
      }
      while (x > 0 && y > 0) { x--; y--; rev.push({ tipo: "=", a: ini + x, b: ini + y }); }
      meio.push(...rev.reverse());
    }
  }
  const ops: Op[] = [];
  for (let i = 0; i < ini; i++) ops.push({ tipo: "=", a: i, b: i });
  ops.push(...meio);
  for (let i = 0; i < antes.length - fimA; i++) ops.push({ tipo: "=", a: fimA + i, b: fimB + i });
  return ops;
}

/** Quantas linhas saíram e entraram. */
export function contarMudancas(ops: readonly Op[]): number {
  return ops.reduce((t, o) => t + (o.tipo === "=" ? 0 : 1), 0);
}

/** O diff unificado (`@@ -a,b +c,d @@`, linhas 1-based, `contexto` linhas iguais em volta). Sem mudança = "". */
export function textoDoDiff(ops: readonly Op[], antes: readonly string[], depois: readonly string[], contexto = 1): string {
  const mudou = ops.map((o) => o.tipo !== "=");
  const saida: string[] = [];
  let i = 0;
  while (i < ops.length) {
    if (!mudou[i]) { i++; continue; }
    const ini = Math.max(0, i - contexto);
    let fim = i;
    // Junta mudanças separadas por até 2·contexto linhas iguais num bloco só.
    for (let j = i; j < ops.length; j++) {
      if (mudou[j]) fim = j;
      else if (j - fim > 2 * contexto) break;
    }
    const ate = Math.min(ops.length - 1, fim + contexto);
    const bloco = ops.slice(ini, ate + 1);
    const primeiro = bloco[0]!;
    const qtdA = bloco.filter((o) => o.tipo !== "+").length;
    const qtdB = bloco.filter((o) => o.tipo !== "-").length;
    const inicioA = qtdA === 0 ? primeiro.a : primeiro.a + 1;
    const inicioB = qtdB === 0 ? primeiro.b : primeiro.b + 1;
    saida.push(`@@ -${inicioA},${qtdA} +${inicioB},${qtdB} @@`);
    for (const o of bloco) saida.push(o.tipo === "=" ? ` ${antes[o.a]}` : o.tipo === "-" ? `-${antes[o.a]}` : `+${depois[o.b]}`);
    i = ate + 1;
  }
  return saida.join("\n");
}

/** A leitura anterior que pode servir de base ao diff. `identidade` junta turno, geração, aba e opções (o portão monta). */
export type BaseDaLeitura = { snapshotId: string; identidade: string; arvore: string; inteiraEntregue: boolean };

export type EntregaDaLeitura =
  | { tipo: "completa"; paginas: string[] }
  | { tipo: "incremental"; base: string; diff: string; mudancas: number };

/**
 * Como entregar a árvore nova: diff contra a base quando a base é da mesma identidade, foi vista inteira, o diff cabe
 * numa página e é no máximo metade da árvore; senão a árvore completa em páginas. `completa` força a árvore inteira.
 */
export function entregaDaLeitura(p: { base: BaseDaLeitura | null; identidade: string; arvore: string; completa?: boolean; tamanhoPagina: number }): EntregaDaLeitura {
  const completa = (): EntregaDaLeitura => ({ tipo: "completa", paginas: paginarArvore(p.arvore, p.tamanhoPagina) });
  const b = p.base;
  if (p.completa || !b || !b.inteiraEntregue || b.identidade !== p.identidade) return completa();
  if (b.arvore === p.arvore) return { tipo: "incremental", base: b.snapshotId, diff: "", mudancas: 0 };
  const antes = b.arvore.split("\n");
  const depois = p.arvore.split("\n");
  const ops = diffDeLinhas(antes, depois);
  if (!ops) return completa();
  const diff = textoDoDiff(ops, antes, depois);
  if (diff.length > p.tamanhoPagina || diff.length > p.arvore.length * DIFF_FRACAO_MAX) return completa();
  return { tipo: "incremental", base: b.snapshotId, diff, mudancas: contarMudancas(ops) };
}
