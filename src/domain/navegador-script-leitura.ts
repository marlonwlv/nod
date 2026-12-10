/**
 * XUM-57 (política única para ações do navegador): `navegador_avaliar` só roda JavaScript que LÊ a página. Puro.
 *
 * definido em 2026-12-07 (benchmark XUM-51: "avaliar usa blacklist textual; JavaScript não pode contornar políticas"):
 * clicar, enviar formulário e navegar têm ferramenta própria, que passa pela classificação e pela aprovação do portão. Um
 * script que fizesse o mesmo (`el.click()`, `form.submit()`, `location = …`, ou a função do próprio site, `app.pagar()`)
 * seria um atalho em volta da aprovação. Por isso a regra é de LISTA DE PERMITIDOS, sobre tokens (strings, templates e
 * regex separados do código), e não uma lista de palavras proibidas sobre o texto cru:
 *  - só se chamam métodos e funções de leitura conhecidos (querySelectorAll, map, trim, JSON.stringify…) e funções
 *    escritas no próprio script; método do site (`app.pagar()`), valor calculado (`a[0]()`) e template com função não;
 *  - quem recebe callback (map, forEach, replace, then…) recebe a função escrita ali (`x => …`), nunca uma referência
 *    (`[0].forEach(app.pagar)` chamaria a função do site);
 *  - nada grava em propriedade (`a.b = …`, `a[0] += …`, `a.b++`, destruturação para propriedade) nem em global
 *    (`location = …`); só em `let`/`var` do próprio script;
 *  - propriedade só por nome escrito ou literal (`el[k]` monta `click` sem escrever `click`); chave calculada em objeto,
 *    escape no código (`click`), comentário, `with`, `class`, `import` e `/` ambígua recusam;
 *  - nomes que leem segredo ou escapam da regra (cookie, localStorage, prototype, constructor, Reflect…) recusam mesmo
 *    só lidos, e parâmetro ou variável não pode se chamar como uma função permitida (`String => String()`).
 * Na dúvida, recusa: uma leitura legítima tem outro jeito de ser escrita, e o motivo diz qual. Fica de fora o que é
 * código do próprio site rodando por baixo de uma leitura (getter, `toJSON`): esse o site já roda sozinho. O sandbox de
 * verdade (sem DOM vivo) é o do lote (XUM-73, `navegador-lote.ts`), que chama `navegador_avaliar` com esta mesma trava: o
 * avaliar roda na página, com o DOM vivo, e o segredo na página (L3) continua valendo.
 */

export type VeredictoScript = { ok: true } | { ok: false; motivo: string; trecho: string };

/** Métodos de leitura (DOM, lista, texto, data): permitidos em qualquer objeto, como `x.nome(…)`. */
const METODOS_DE_LEITURA: ReadonlySet<string> = new Set([
  // DOM
  "querySelector", "querySelectorAll", "getElementById", "getElementsByClassName", "getElementsByTagName", "getElementsByName", "closest", "matches", "contains", "getAttribute", "getAttributeNames", "hasAttribute", "hasAttributes", "hasChildNodes", "getBoundingClientRect", "getClientRects", "getPropertyValue", "checkVisibility", "elementFromPoint", "elementsFromPoint", "getSelection", "item", "namedItem", "compareDocumentPosition", "isEqualNode", "isSameNode", "getRootNode", "checkValidity",
  // listas
  "map", "filter", "forEach", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "reduce", "reduceRight", "flatMap", "flat", "slice", "concat", "join", "includes", "indexOf", "lastIndexOf", "at", "keys", "values", "entries", "from", "of", "isArray", "toSorted", "toReversed", "fromEntries", "has", "getAll",
  // texto, número e data
  "toString", "trim", "trimStart", "trimEnd", "toLowerCase", "toUpperCase", "toLocaleLowerCase", "toLocaleUpperCase", "split", "replace", "replaceAll", "substring", "substr", "startsWith", "endsWith", "padStart", "padEnd", "repeat", "charAt", "charCodeAt", "codePointAt", "normalize", "match", "matchAll", "search", "localeCompare", "test", "exec", "toFixed", "toPrecision", "toLocaleString", "toISOString", "toDateString", "toTimeString", "toLocaleDateString", "toLocaleTimeString", "getTime", "getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes", "getSeconds", "valueOf", "now", "parse", "stringify", "min", "max", "round", "floor", "ceil", "abs", "trunc", "sign", "pow", "sqrt", "format", "isInteger", "isFinite", "isNaN", "parseInt", "parseFloat", "all", "allSettled", "resolve", "then", "catch", "finally",
]);
/** Métodos que mudam a lista ou o conjunto: só numa variável do próprio script (`saida.push(x)`), nunca num objeto do site. */
const METODOS_DA_VARIAVEL: ReadonlySet<string> = new Set(["push", "pop", "shift", "unshift", "sort", "reverse", "splice", "set", "add", "delete", "clear", "get"]);
/** Funções globais de leitura, chamadas sem objeto (`String(x)`). */
const GLOBAIS_CHAMAVEIS: ReadonlySet<string> = new Set(["String", "Number", "Boolean", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "encodeURI", "getComputedStyle", "Array", "Date", "Object"]);
/** O que dá para criar com `new`. */
const CONSTRUTORES: ReadonlySet<string> = new Set(["URL", "URLSearchParams", "Set", "Map", "Date", "RegExp", "Array", "Error", "Promise", "NumberFormat", "DateTimeFormat", "Collator", "PluralRules"]);
/** Quem recebe callback, e em que posição dos argumentos: lá só vale a função escrita no próprio script. */
const CALLBACKS: Readonly<Record<string, readonly number[]>> = {
  stringify: [1], parse: [1], map: [0], filter: [0], forEach: [0], some: [0], every: [0], find: [0], findIndex: [0], findLast: [0], findLastIndex: [0], flatMap: [0], reduce: [0], reduceRight: [0], sort: [0], toSorted: [0], from: [1], replace: [1], replaceAll: [1], then: [0, 1], catch: [0], finally: [0], Promise: [0],
};
/** Referências que podem ir como callback (`.filter(Boolean)`). */
const CALLBACKS_DE_REFERENCIA: ReadonlySet<string> = new Set(["String", "Number", "Boolean"]);
/**
 * Nomes recusados mesmo só lidos: segredo e sessão; o que escapa da regra (protótipo, construtor de função, Reflect);
 * e as ações que já têm ferramenta, para a recusa dizer qual usar.
 */
const NOMES_PROIBIDOS: ReadonlySet<string> = new Set([
  "cookie", "cookieStore", "localStorage", "sessionStorage", "indexedDB", "caches", "credentials", "clipboard", "password", "senha",
  "prototype", "constructor", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__", "Reflect", "Proxy", "eval", "Function", "AsyncFunction", "GeneratorFunction",
  "click", "dblclick", "submit", "requestSubmit", "dispatchEvent", "fetch", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "postMessage", "importScripts", "Worker", "opener",
]);
const PALAVRAS_PROIBIDAS: ReadonlySet<string> = new Set(["with", "class", "import", "export", "debugger", "delete", "super", "yield"]);
/** Palavras da linguagem: `x (` depois delas não é chamada; `/` depois delas começa uma regex. */
const PALAVRAS_CHAVE: ReadonlySet<string> = new Set(["if", "for", "while", "switch", "catch", "return", "typeof", "void", "await", "in", "of", "new", "case", "do", "else", "instanceof", "throw", "function", "async", "const", "let", "var", "try", "finally", "break", "continue", "default"]);
/** Reservadas de verdade: `/` depois delas é regex (elas nunca são variável; como propriedade, `a.in`, é divisão). */
const ANTES_DE_REGEX: ReadonlySet<string> = new Set(["return", "typeof", "instanceof", "in", "new", "void", "throw", "case", "do", "else", "delete"]);
/** Palavras que podem ser variável ou palavra-chave conforme o lugar: `/` depois delas é ambígua, e o script não as declara. */
const AMBIGUAS: ReadonlySet<string> = new Set(["of", "await", "yield", "let", "async", "get", "set", "static"]);
const DECLARA: ReadonlySet<string> = new Set(["const", "let", "var"]);
const OPERADORES_DE_ATRIBUICAO: ReadonlySet<string> = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**=", "<<=", ">>=", ">>>=", "&=", "|=", "^=", "&&=", "||=", "??="]);
const PONTUACAO = [">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "%=", "&=", "|=", "^=", "**", "<<", ">>", "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "%", "&", "|", "^", "!", "~", "?", ":", "=", "."] as const;
const ABRE: ReadonlySet<string> = new Set(["(", "[", "{", "${"]);
const FECHA: ReadonlySet<string> = new Set([")", "]", "}", "}$"]);

/** definido em 2026-12-07: o contrato já limita a 4000 caracteres. */
const EXPRESSAO_MAX = 4_000;

/** `tpl` é o começo de um template; `${` e `}$` abrem e fecham cada substituição dentro dele. */
type Token = { t: "nome" | "num" | "str" | "tpl" | "regex" | "p"; v: string };

class Recusa extends Error {
  readonly motivo: string;
  readonly trecho: string;
  constructor(motivo: string, trecho: string) { super(motivo); this.motivo = motivo; this.trecho = trecho; }
}

const ehInicioDeNome = (c: string) => /[A-Za-z_$]/.test(c) || c.charCodeAt(0) > 0x7f;
const ehParteDeNome = (c: string) => /[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) > 0x7f;
const ehP = (t: Token | undefined, ...v: string[]) => t?.t === "p" && v.includes(t.v);
const ehNome = (t: Token | undefined, ...v: string[]) => t?.t === "nome" && (v.length === 0 || v.includes(t.v));
const ehAtribuicao = (t: Token | undefined) => t?.t === "p" && OPERADORES_DE_ATRIBUICAO.has(t.v);
/** O token fecha um valor: um `[` logo depois é acesso a propriedade, uma `/` é divisão, um template é tag. */
const fechaValor = (t: Token | undefined) => !!t && (t.t === "num" || t.t === "str" || t.t === "regex" || t.t === "tpl" || (t.t === "nome" && !PALAVRAS_CHAVE.has(t.v)) || ehP(t, ")", "]", "}$"));

/** Quebra a expressão em tokens. Recusa o que um leitor de tokens não lê sem ambiguidade. */
function tokens(fonte: string): Token[] {
  const saida: Token[] = [];
  /** Uma entrada por substituição de template aberta: as chaves abertas dentro dela. */
  const templates: number[] = [];
  let i = 0;
  const trecho = (de: number) => fonte.slice(Math.max(0, de - 20), de + 20);
  /** O miolo de um template a partir de i, até ` (fim) ou `${` (código). */
  const lerTemplate = () => {
    while (i < fonte.length) {
      const c = fonte[i]!;
      if (c === "\\") { i += 2; continue; }
      if (c === "`") { i++; return; }
      if (c === "$" && fonte[i + 1] === "{") { i += 2; templates.push(0); saida.push({ t: "p", v: "${" }); return; }
      i++;
    }
    throw new Recusa("template sem fim", trecho(i));
  };
  while (i < fonte.length) {
    const c = fonte[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && (fonte[i + 1] === "/" || fonte[i + 1] === "*")) throw new Recusa("comentário no código", trecho(i));
    if (c === "\\") throw new Recusa("escape fora de uma string", trecho(i));
    if (c === "#") throw new Recusa("campo privado", trecho(i));
    if (c === "'" || c === "\"") {
      let v = "";
      let j = i + 1;
      for (; j < fonte.length && fonte[j] !== c; j++) {
        if (fonte[j] === "\n") throw new Recusa("string sem fim", trecho(i));
        if (fonte[j] === "\\") { v += fonte[j + 1] ?? ""; j++; continue; }
        v += fonte[j];
      }
      if (j >= fonte.length) throw new Recusa("string sem fim", trecho(i));
      saida.push({ t: "str", v });
      i = j + 1;
      continue;
    }
    if (c === "`") { saida.push({ t: "tpl", v: "`" }); i++; lerTemplate(); continue; }
    if (c === "}" && templates.length && templates[templates.length - 1] === 0) {
      templates.pop();
      saida.push({ t: "p", v: "}$" });
      i++;
      lerTemplate();
      continue;
    }
    if (c === "/") {
      const anterior = saida[saida.length - 1];
      if (ehP(anterior, ")", "}") || (anterior?.t === "nome" && AMBIGUAS.has(anterior.v))) throw new Recusa("barra ambígua (divisão ou regex?): guarde o valor numa variável antes de dividir", trecho(i));
      const propriedade = anterior?.t === "nome" && ehP(saida[saida.length - 2], ".", "?.");
      const regex = !propriedade && (!anterior || (anterior.t === "nome" ? ANTES_DE_REGEX.has(anterior.v) : !fechaValor(anterior)));
      if (!regex) { const op = fonte[i + 1] === "=" ? "/=" : "/"; saida.push({ t: "p", v: op }); i += op.length; continue; }
      // Regex: até a barra que fecha, fora de [ ] e sem escape; as flags vêm depois.
      let j = i + 1;
      let classe = false;
      for (; j < fonte.length; j++) {
        const d = fonte[j]!;
        if (d === "\n") throw new Recusa("regex sem fim", trecho(i));
        if (d === "\\") { j++; continue; }
        if (d === "[") classe = true;
        else if (d === "]") classe = false;
        else if (d === "/" && !classe) break;
      }
      if (j >= fonte.length) throw new Recusa("regex sem fim", trecho(i));
      j++;
      while (j < fonte.length && /[a-z]/.test(fonte[j]!)) j++;
      saida.push({ t: "regex", v: "/" });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(fonte[i + 1] ?? ""))) {
      let j = i + 1;
      while (j < fonte.length && /[0-9A-Za-z_.]/.test(fonte[j]!)) j++;
      saida.push({ t: "num", v: fonte.slice(i, j) });
      i = j;
      continue;
    }
    if (ehInicioDeNome(c)) {
      let j = i + 1;
      while (j < fonte.length && ehParteDeNome(fonte[j]!)) j++;
      saida.push({ t: "nome", v: fonte.slice(i, j) });
      i = j;
      continue;
    }
    const op = PONTUACAO.find((p) => fonte.startsWith(p, i));
    if (!op) throw new Recusa(`caractere inesperado ${JSON.stringify(c)}`, trecho(i));
    if (templates.length) {
      if (op === "{") templates[templates.length - 1]! += 1;
      else if (op === "}") templates[templates.length - 1]! -= 1;
    }
    saida.push({ t: "p", v: op });
    i += op.length;
  }
  if (templates.length) throw new Recusa("template sem fim", trecho(i));
  return saida;
}

/** O índice do token que fecha o agrupamento aberto em `de` (qualquer tipo; os tokens já vêm balanceados ou recusam). */
function fechamento(ts: readonly Token[], de: number): number {
  let prof = 0;
  for (let k = de; k < ts.length; k++) {
    const t = ts[k]!;
    if (t.t === "p" && ABRE.has(t.v)) prof++;
    else if (t.t === "p" && FECHA.has(t.v) && --prof === 0) return k;
  }
  throw new Recusa("parêntese, colchete ou chave sem fechar", "");
}

/** O índice do token que abre o agrupamento fechado em `ate`. */
function abertura(ts: readonly Token[], ate: number): number {
  let prof = 0;
  for (let k = ate; k >= 0; k--) {
    const t = ts[k]!;
    if (t.t === "p" && FECHA.has(t.v)) prof++;
    else if (t.t === "p" && ABRE.has(t.v) && --prof === 0) return k;
  }
  throw new Recusa("parêntese, colchete ou chave sem abrir", "");
}

/** Começa em `k` uma função escrita ali: `function …`, `async …`, `x => …` ou `(a, b) => …`? */
function funcaoEscrita(ts: readonly Token[], k: number): boolean {
  const t = ts[k];
  if (ehNome(t, "function")) return true;
  if (ehNome(t, "async")) return ehNome(ts[k + 1], "function") || funcaoEscrita(ts, k + 1);
  if (t?.t === "nome" && ehP(ts[k + 1], "=>")) return true;
  if (ehP(t, "(")) return ehP(ts[fechamento(ts, k) + 1], "=>");
  return false;
}

/** Os argumentos de uma chamada aberta em `abre`: [início, fim) de cada um, separados por vírgula no nível de cima. */
function argumentos(ts: readonly Token[], abre: number): [number, number][] {
  const fim = fechamento(ts, abre);
  const saida: [number, number][] = [];
  let inicio = abre + 1;
  for (let k = abre + 1; k < fim; k++) {
    const t = ts[k]!;
    if (t.t === "p" && ABRE.has(t.v)) { k = fechamento(ts, k); continue; }
    if (ehP(t, ",")) { saida.push([inicio, k]); inicio = k + 1; }
  }
  if (inicio < fim) saida.push([inicio, fim]);
  return saida;
}

/** Os nomes do script: declarados, só `let`/`var` (dá para regravar), funções escritas nele e parâmetros. */
function nomesDoScript(ts: readonly Token[]) {
  const declarados = new Set<string>();
  const regravaveis = new Set<string>();
  const funcoes = new Set<string>();
  const naoFuncoes = new Set<string>();
  const parametros = new Set<string>();
  /** Onde cada nome é declarado (o `=` logo depois é a inicialização, não uma gravação). */
  const posicoes = new Set<number>();
  const nomesDoGrupo = (de: number, ate: number) => { for (let k = de; k < ate; k++) { const t = ts[k]!; if (t.t === "nome" && !ehP(ts[k + 1], ":")) parametros.add(t.v); } };
  /** Um nome (ou padrão) declarado em `k` por `tipo` (const/let/var). */
  const declarar = (tipo: string, k: number) => {
    const alvo = ts[k];
    if (alvo?.t === "nome") {
      posicoes.add(k);
      declarados.add(alvo.v);
      if (tipo !== "const") regravaveis.add(alvo.v);
      if (ehP(ts[k + 1], "=") && funcaoEscrita(ts, k + 2)) funcoes.add(alvo.v); else naoFuncoes.add(alvo.v);
    } else if (ehP(alvo, "{", "[")) {
      // const {a, b} = … / const [a, b] = …: os nomes do padrão são variáveis (não funções).
      const fim = fechamento(ts, k);
      for (let j = k + 1; j < fim; j++) { const x = ts[j]!; if (x.t === "nome" && !ehP(ts[j + 1], ":")) { declarados.add(x.v); naoFuncoes.add(x.v); if (tipo !== "const") regravaveis.add(x.v); } }
    }
  };
  for (let k = 0; k < ts.length; k++) {
    const t = ts[k]!;
    if (t.t === "nome" && DECLARA.has(t.v)) {
      declarar(t.v, k + 1);
      // `const a = 1, b = 2`: as vírgulas do nível da declaração declaram mais nomes; `;`, um fechamento ou um nome logo
      // depois de um valor (nova instrução sem `;`) terminam a declaração.
      for (let j = k + 2; j < ts.length; j++) {
        const x = ts[j]!;
        if (x.t === "p" && ABRE.has(x.v)) { j = fechamento(ts, j); continue; }
        if (ehP(x, ";") || (x.t === "p" && FECHA.has(x.v)) || (x.t === "nome" && fechaValor(ts[j - 1]))) break;
        if (ehP(x, ",")) declarar(t.v, j + 1);
      }
    }
    if (ehNome(t, "function")) {
      let j = k + 1;
      if (ts[j]?.t === "nome") { declarados.add(ts[j]!.v); funcoes.add(ts[j]!.v); j++; }
      if (ehP(ts[j], "(")) nomesDoGrupo(j + 1, fechamento(ts, j));
    }
    if (ehP(t, "=>")) {
      const ant = ts[k - 1];
      if (ant?.t === "nome") parametros.add(ant.v);
      else if (ehP(ant, ")")) nomesDoGrupo(abertura(ts, k - 1) + 1, k - 1);
    }
  }
  for (const n of naoFuncoes) funcoes.delete(n);
  return { declarados, regravaveis, funcoes, parametros, posicoes };
}

/**
 * A expressão só lê? Devolve o motivo da recusa (curto, para o bot reescrever) e o trecho onde parou.
 */
export function scriptSoLeitura(expressao: string): VeredictoScript {
  let trecho = expressao.slice(0, 40);
  try {
    if (expressao.length > EXPRESSAO_MAX) throw new Recusa("expressão longa demais", trecho);
    const ts = tokens(expressao);
    const { declarados, regravaveis, funcoes, parametros, posicoes } = nomesDoScript(ts);
    for (const n of [...parametros, ...declarados]) {
      if (AMBIGUAS.has(n) || PALAVRAS_CHAVE.has(n)) throw new Recusa(`\`${n}\` como nome de variável é ambíguo; dê outro nome`, n);
      if (GLOBAIS_CHAMAVEIS.has(n) || CONSTRUTORES.has(n)) throw new Recusa(`\`${n}\` é uma função permitida; dê outro nome à variável`, n);
      if (parametros.has(n) && funcoes.has(n)) throw new Recusa(`\`${n}\` é função e parâmetro ao mesmo tempo; dê outro nome`, n);
    }
    /** A pilha de agrupamentos abertos: "(", "[", "${", "{obj" (objeto ou padrão) ou "{bloco"; com a declaração. */
    const pilha: { tipo: string; declaracao: boolean }[] = [];
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k]!;
      const ant = ts[k - 1];
      const prox = ts[k + 1];
      trecho = ts.slice(Math.max(0, k - 3), k + 3).map((x) => (x.t === "str" ? JSON.stringify(x.v.slice(0, 20)) : x.t === "tpl" ? "`…`" : x.t === "regex" ? "/…/" : x.v)).join(" ");
      if (t.t === "tpl") {
        if (fechaValor(ant)) throw new Recusa("template com função (tag)", trecho);
        continue;
      }
      if (t.t === "nome") {
        if (PALAVRAS_PROIBIDAS.has(t.v)) throw new Recusa(`\`${t.v}\` não cabe numa leitura`, trecho);
        if (NOMES_PROIBIDOS.has(t.v)) throw new Recusa(`\`${t.v}\` não é leitura da página (para clicar, enviar ou ler segredo há outro caminho)`, trecho);
        const propriedade = ehP(ant, ".", "?.");
        if (propriedade && (ehAtribuicao(prox) || ehP(prox, "++", "--"))) throw new Recusa("gravar numa propriedade", trecho);
        // `for (a.b of …)`: o laço grava em a.b.
        if (propriedade && ehNome(prox, "of", "in")) throw new Recusa("gravar numa propriedade", trecho);
        if (!propriedade && ehAtribuicao(prox) && !posicoes.has(k) && !regravaveis.has(t.v)) throw new Recusa(`gravar em \`${t.v}\` (só em let/var do próprio script)`, trecho);
        if (!propriedade && ehAtribuicao(prox) && !posicoes.has(k) && funcoes.has(t.v)) throw new Recusa(`regravar a função \`${t.v}\``, trecho);
        if (ehNome(t, "new")) {
          // new A(…) / new Intl.NumberFormat(…): o último nome da cadeia é o construtor.
          let j = k + 1;
          if (ts[j]?.t !== "nome") throw new Recusa("`new` de um valor calculado", trecho);
          while (ehP(ts[j + 1], ".") && ts[j + 2]?.t === "nome") j += 2;
          if (!CONSTRUTORES.has(ts[j]!.v)) throw new Recusa(`\`new ${ts[j]!.v}\` não está entre os permitidos`, trecho);
          if (ehP(ts[j + 1], "(")) conferirCallbacks(ts, ts[j]!.v, j + 1, trecho);
        }
        continue;
      }
      if (t.t !== "p") continue;
      if (t.v === "++" || t.v === "--") {
        if (prox?.t === "nome" && (!regravaveis.has(prox.v) || ehP(ts[k + 2], ".", "?.", "["))) throw new Recusa("gravar numa propriedade", trecho);
        if (ant?.t === "nome" && !ehP(ts[k - 2], ".", "?.") && !regravaveis.has(ant.v)) throw new Recusa(`gravar em \`${ant.v}\``, trecho);
        if (ehP(ant, "]")) throw new Recusa("gravar numa propriedade", trecho);
        continue;
      }
      if (t.v === "(") {
        conferirChamada(ts, k, { declarados, funcoes }, trecho);
        pilha.push({ tipo: "(", declaracao: false });
        continue;
      }
      if (t.v === "${") { pilha.push({ tipo: "${", declaracao: false }); continue; }
      if (t.v === "{") {
        const objeto = !ant || ehP(ant, "(", "=", ",", ":", "[", "?", "||", "&&", "??", "...", "!", "${") || (ant.t === "nome" && ["return", "const", "let", "var", "typeof", "void", "await", "in", "of", "case"].includes(ant.v));
        pilha.push({ tipo: objeto ? "{obj" : "{bloco", declaracao: objeto && ant?.t === "nome" && DECLARA.has(ant.v) });
        continue;
      }
      if (t.v === "[") {
        if (fechaValor(ant) || ehP(ant, "?.")) {
          // `a[x]`: propriedade por nome calculado. Só número ou string literal (que não seja nome proibido).
          const chave = prox;
          const literal = (chave?.t === "num" || chave?.t === "str") && ehP(ts[k + 2], "]");
          if (!literal) throw new Recusa("propriedade por nome calculado (escreva o nome, a.b, ou use um índice numérico)", trecho);
          if (chave.t === "str" && (NOMES_PROIBIDOS.has(chave.v) || PALAVRAS_PROIBIDAS.has(chave.v))) throw new Recusa(`\`${chave.v}\` não é leitura da página`, trecho);
          if (ehAtribuicao(ts[k + 3]) || ehP(ts[k + 3], "++", "--")) throw new Recusa("gravar numa propriedade", trecho);
          if (ehP(ts[k + 3], "(")) throw new Recusa("chamada de valor calculado", trecho);
        } else if (pilha[pilha.length - 1]?.tipo === "{obj" && ehP(ant, "{", ",")) {
          // `{[k]: v}`: chave calculada num objeto ou padrão (`const {[k]: f} = el` monta qualquer nome).
          throw new Recusa("chave calculada num objeto", trecho);
        }
        pilha.push({ tipo: "[", declaracao: ehNome(ant, ...DECLARA) });
        continue;
      }
      if (t.v === ")" || t.v === "}$") { pilha.pop(); continue; }
      if (t.v === "]" || t.v === "}") {
        const era = pilha.pop();
        // `({a: el.value} = …)` / `[el.value] = …`: destruturação que grava; só a de declaração (`const {a} = …`).
        if ((era?.tipo === "{obj" || era?.tipo === "[") && ehAtribuicao(prox) && !era.declaracao) throw new Recusa("destruturação que grava", trecho);
        continue;
      }
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, motivo: e.motivo, trecho: (e.trecho || trecho).slice(0, 80) };
    throw e;
  }
}

/** Um `(` em `k`: se é chamada, de quê. Agrupamento, parâmetros e cabeçalho de `if`/`for` passam. */
function conferirChamada(ts: readonly Token[], k: number, nomes: { declarados: ReadonlySet<string>; funcoes: ReadonlySet<string> }, trecho: string): void {
  let ant = ts[k - 1];
  let i = k - 1;
  if (ehP(ant, "?.")) { i = k - 2; ant = ts[i]; }
  if (!ant) return;
  if (ant.t === "nome") {
    if (ant.v === "async") { if (!ehP(ts[fechamento(ts, k) + 1], "=>")) throw new Recusa("chamada de `async`", trecho); return; }
    if (PALAVRAS_CHAVE.has(ant.v)) return;
    if (ehNome(ts[i - 1], "function")) return;
    // Parênteses de parâmetros: `(a, b) =>` não chega aqui pelo nome; `function nome(` já saiu acima.
    const metodo = ehP(ts[i - 1], ".", "?.");
    // `new X(…)` confere o construtor no próprio `new`.
    let inicio = i;
    while (ehP(ts[inicio - 1], ".", "?.") && ts[inicio - 2]?.t === "nome") inicio -= 2;
    if (ehNome(ts[inicio - 1], "new")) return;
    if (metodo) {
      const receptor = ts[i - 2];
      const variavel = receptor?.t === "nome" && nomes.declarados.has(receptor.v) && !ehP(ts[i - 3], ".", "?.");
      // `get` de objeto do site pode ir à rede (`api.get(url)`): só numa variável do script ou em `url.searchParams.get(…)`.
      const parametrosDaUrl = ant.v === "get" && ehNome(receptor, "searchParams");
      if (METODOS_DE_LEITURA.has(ant.v) || parametrosDaUrl || (variavel && METODOS_DA_VARIAVEL.has(ant.v))) { conferirCallbacks(ts, ant.v, k, trecho); return; }
      throw new Recusa(`\`.${ant.v}(…)\` não é um método de leitura conhecido`, trecho);
    }
    if (GLOBAIS_CHAMAVEIS.has(ant.v) || nomes.funcoes.has(ant.v)) { conferirCallbacks(ts, ant.v, k, trecho); return; }
    throw new Recusa(`\`${ant.v}(…)\` não é uma função de leitura conhecida nem foi escrita no script`, trecho);
  }
  if (ehP(ant, ")")) {
    // `(() => …)()`: só a função escrita ali dentro pode ser chamada assim (e não `(0, app.pagar)()`).
    const abre = abertura(ts, i);
    if (funcaoEscrita(ts, abre + 1) && fechamentoDaFuncao(ts, abre + 1) === i - 1) return;
    throw new Recusa("chamada de valor calculado", trecho);
  }
  if (ehP(ant, "]", "}$") || ant.t === "str" || ant.t === "num" || ant.t === "regex") throw new Recusa("chamada de valor calculado", trecho);
}

/** Onde termina a função escrita que começa em `k` (para conferir que ela ocupa o parêntese inteiro). */
function fechamentoDaFuncao(ts: readonly Token[], k: number): number {
  let j = k;
  if (ehNome(ts[j], "async")) j++;
  if (ehNome(ts[j], "function")) {
    j++;
    if (ts[j]?.t === "nome") j++;
    j = fechamento(ts, j) + 1;
    return ehP(ts[j], "{") ? fechamento(ts, j) : -1;
  }
  j = ts[j]?.t === "nome" ? j + 1 : fechamento(ts, j) + 1;
  j++; // =>
  if (ehP(ts[j], "{")) return fechamento(ts, j);
  // Corpo de expressão: vai até o fim do parêntese que contém a função.
  let prof = 0;
  for (; j < ts.length; j++) {
    const t = ts[j]!;
    if (t.t === "p" && ABRE.has(t.v)) prof++;
    else if (t.t === "p" && FECHA.has(t.v)) { if (prof === 0) return j - 1; prof--; }
    else if (prof === 0 && ehP(t, ",")) return -1;
  }
  return -1;
}

/** Quem recebe callback recebe a função escrita ali (ou String/Number/Boolean, ou o texto de troca do replace). */
function conferirCallbacks(ts: readonly Token[], nome: string, abre: number, trecho: string): void {
  const posicoes = CALLBACKS[nome];
  if (!posicoes) return;
  const args = argumentos(ts, abre);
  for (const p of posicoes) {
    const a = args[p];
    if (!a) continue;
    const [de, ate] = a;
    const unico = ate - de === 1 ? ts[de] : undefined;
    if (unico && (unico.t === "str" || unico.t === "num" || (unico.t === "nome" && CALLBACKS_DE_REFERENCIA.has(unico.v)))) continue;
    if (funcaoEscrita(ts, de)) continue;
    throw new Recusa(`\`${nome}\` recebe a função escrita ali (x => …), não uma referência`, trecho);
  }
}
