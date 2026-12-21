/**
 * XUM-73: o sandbox do lote do navegador. Roda o `codigo` de `navegador_rodar_script` num QuickJS em WASM
 * (quickjs-emscripten-core, MIT), um módulo novo por lote: sem DOM, rede, arquivo, módulo, timer nem processo. O único
 * caminho para fora é `nav.<ferramenta>(args)`, que devolve uma Promise e chega a `chamar` (o portão do navegador).
 *
 * Contrato com quem chama (`navegadores.ts`):
 *  - as chamadas ao `nav` são servidas uma de cada vez, na ordem (um `Promise.all` não dispara duas no Chrome);
 *  - `chamar` responde `ok` (a Promise resolve com o conteúdo), `erro` (rejeita com `ErroDoNavegador`, que o código pode
 *    tratar) ou `parar` (o lote acaba ali, e a Promise nunca resolve: nenhuma linha depois do `await` roda);
 *  - limite estourado (CPU, chamadas, prazo, tamanho) também para sem o código poder capturar. Memória e pilha são do
 *    próprio QuickJS, que lança um `InternalError` que o código pode capturar (o teto continua valendo); sem captura,
 *    o lote para como `limite`.
 * O conteúdo que entra é o que a ferramenta devolveu (dado da página: não confiável, como sempre); o que sai é o
 * `return` do código, em JSON.
 */
import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSDeferredPromise, type QuickJSHandle, type QuickJSSyncVariant } from "quickjs-emscripten-core";
import * as pacoteDaVariante from "@jitl/quickjs-wasmfile-release-sync";
import type { LimitesDoLote } from "../../domain/navegador-lote.ts";

export type RespostaDaChamada = { tipo: "ok"; conteudo: unknown } | { tipo: "erro"; conteudo: unknown; mensagem: string } | { tipo: "parar" };

export type ParadaDoSandbox = "limite" | "sintaxe" | "execucao" | "externa";

export type ResultadoDoSandbox =
  | { ok: true; resultado: unknown; logs: string[]; cpuMs: number; chamadas: number }
  | { ok: false; parada: ParadaDoSandbox; mensagem: string; linha?: number; logs: string[]; cpuMs: number; chamadas: number };

export type EntradaDoSandboxNaThread = {
  codigo: string;
  /** Nome curto no `nav` → ferramenta (`ler` → `navegador_ler`). */
  nomes: Readonly<Record<string, string>>;
  chamar: (ferramenta: string, args: Record<string, unknown>) => Promise<RespostaDaChamada>;
  limites: LimitesDoLote;
  /** Relógio de parede do prazo (testes injetam). A CPU usa sempre `performance.now()`. */
  agora?: () => number;
  /** Avisa o host que o QuickJS terminou de subir e vai começar a executar código do bot. */
  aoExecutar?: () => void;
  /** O host em outra thread aplica o prazo e pode encerrar até operações nativas do WASM. */
  prazoExterno?: boolean;
};

/** A primeira linha do código do bot dentro do arquivo que o QuickJS vê (o embrulho `async` ocupa a linha 1). */
const LINHA_DO_EMBRULHO = 1;
const ARQUIVO = "lote.js";
const ESTOUROU = "o sandbox estourou a memória (out of memory)";

class Parada extends Error {
  readonly tipo: ParadaDoSandbox;
  constructor(tipo: ParadaDoSandbox, mensagem: string) { super(mensagem); this.tipo = tipo; }
}

/**
 * O pacote da variante tem tipos de CommonJS (`export { variant as default }`) e entrega ESM em runtime: sob NodeNext o
 * `default` tipado é o módulo inteiro. Normaliza os dois jeitos.
 */
const VARIANTE: QuickJSSyncVariant = (() => {
  const m = pacoteDaVariante as unknown as { default?: QuickJSSyncVariant & { default?: QuickJSSyncVariant } };
  return (m.default?.default ?? m.default ?? m) as QuickJSSyncVariant;
})();

/** A memória inicial que o módulo WASM da variante declara (16 MB, em páginas de 64 KB): o piso do `WebAssembly.Memory`. */
const PAGINAS_INICIAIS = 256;
const PAGINA = 64 * 1024;

/**
 * QA XUM-73: o teto de memória de verdade. Esta build do QuickJS (2025-09-13) não tem `malloc_usable_size`, então o
 * `setMemoryLimit` conta só 8 bytes por bloco: um laço de `Uint8Array` levava o heap do WASM a mais de 1 GB em 1 s com
 * teto de 16 MB. A memória do módulo passa a ter máximo: a inicial (pilha, dados e o começo do heap) mais o teto do lote.
 * O que passa disso falha no `malloc`, e o QuickJS lança `out of memory`.
 */
const paginasMaximas = (bytes: number): number => PAGINAS_INICIAIS + Math.max(1, Math.ceil(bytes / PAGINA));
/** O `WebAssembly` do runtime: o tsconfig não carrega a lib DOM, e os tipos do Node não trazem `Memory` nem `RuntimeError`. */
type MemoriaWasm = { readonly buffer: ArrayBuffer };
const WASM = (globalThis as unknown as { WebAssembly: { Memory: new (d: { initial: number; maximum: number }) => MemoriaWasm; RuntimeError: new () => Error } }).WebAssembly;
const memoriaDoLote = (bytes: number): MemoriaWasm => new WASM.Memory({ initial: PAGINAS_INICIAIS, maximum: paginasMaximas(bytes) });

/** Uma trap do WASM (acesso fora da memória depois de um `malloc` que falhou): o sandbox estourou, não o servidor. */
const ehTrapDoWasm = (err: unknown): boolean => err instanceof WASM.RuntimeError;

export async function rodarNoSandboxNaThread(e: EntradaDoSandboxNaThread): Promise<ResultadoDoSandbox> {
  const agora = e.agora ?? Date.now;
  const limites = e.limites;
  const logs: string[] = [];
  let logsCaracteres = 0;
  let chamadas = 0;
  let cpuMs = 0;
  let trechoDesde: number | null = null;
  let parada: Parada | null = null;
  let avisarFim: (() => void) | null = null;
  const fim = new Promise<void>((ok) => { avisarFim = ok; });
  const parar = (p: Parada) => { if (!parada) { parada = p; avisarFim?.(); } };
  /** Lido por função: o TypeScript estreita o `let` para `null`, e quem o muda são os callbacks. */
  const paradaAtual = (): Parada | null => parada;

  const falha = (tipo: ParadaDoSandbox, mensagem: string, linha?: number): ResultadoDoSandbox => ({ ok: false, parada: tipo, mensagem, ...(linha !== undefined ? { linha } : {}), logs, cpuMs: Math.round(cpuMs), chamadas });

  if (e.codigo.length > limites.codigoMax) return falha("limite", `o código passa de ${limites.codigoMax} caracteres`);

  const memoria = memoriaDoLote(limites.memoriaBytes);
  const modulo = await newQuickJSWASMModuleFromVariant(newVariant(VARIANTE, { wasmMemory: memoria }));
  /**
   * A memória do módulo passou da metade do teto do lote. Sem espaço nem para montar o erro, o QuickJS lança `null`; um
   * `realloc` grande (array que dobra) falha antes de a memória chegar ao máximo, então a conta é pela metade do teto.
   */
  const memoriaNoTeto = (): boolean => memoria.buffer.byteLength > PAGINAS_INICIAIS * PAGINA + limites.memoriaBytes / 2;
  const rt = modulo.newRuntime();
  rt.setMemoryLimit(limites.memoriaBytes);
  rt.setMaxStackSize(limites.pilhaBytes);
  // O QuickJS chama isto de tempos em tempos enquanto roda código; `true` lança um erro que o código não captura.
  // Revisão XUM-73: código do bot rodando fora de um trecho medido (`naCpu`) é furo do host; falha fechado em vez de
  // deixar um laço sem fim travar o processo.
  rt.setInterruptHandler(() => {
    if (parada) return true;
    if (trechoDesde === null) return true;
    if (cpuMs + (performance.now() - trechoDesde) > limites.cpuMs) {
      parar(new Parada("limite", `o código passou de ${limites.cpuMs} ms de CPU (laço sem fim?)`));
      return true;
    }
    return false;
  });
  const vm = rt.newContext();
  const pendentes = new Set<QuickJSDeferredPromise>();
  const prazo = e.prazoExterno ? null : setTimeout(() => parar(new Parada("limite", `o lote passou de ${Math.round(limites.prazoMs / 1000)} s`)), Math.max(0, limites.prazoMs));
  const prazoEm = agora() + limites.prazoMs;

  /**
   * Roda um trecho de QuickJS contando a CPU (o tempo esperando o Chrome fica de fora). Revisão XUM-73: TODA operação
   * do host que pode rodar código do bot passa por aqui, não só o `evalCode` e os jobs: resolver uma Promise lê o
   * `then` (getter no `Object.prototype`), montar o erro grava `name`/`message` (setter no `Error.prototype`), ler o
   * resultado chama `toJSON` e `resolvePromise` chama o `Promise.resolve` do sandbox. Reentrante: o trecho de fora mede.
   */
  let profundidade = 0;
  const naCpu = <T>(fn: () => T): T => {
    if (profundidade > 0) return fn();
    profundidade++;
    const desde = performance.now();
    trechoDesde = desde;
    try { return fn(); } finally { cpuMs += performance.now() - desde; trechoDesde = null; profundidade--; }
  };
  const bombear = () => {
    if (parada || !vm.alive) return;
    naCpu(() => {
      const r = rt.executePendingJobs();
      if (r.error) {
        // Um job que falhou fora da Promise principal (`.then` solto): o erro fica com quem o produziu; aqui só se solta.
        r.error.dispose();
      }
    });
  };

  // JSON.parse de dentro do QuickJS: o conteúdo entra como valor do próprio sandbox, sem objeto do Node. O
  // JSON.stringify, pego antes do código do bot rodar, lê o resultado (o bot pode trocar o `JSON` global).
  const jsonDoSandbox = vm.getProp(vm.global, "JSON");
  const parse = vm.getProp(jsonDoSandbox, "parse");
  const stringify = vm.getProp(jsonDoSandbox, "stringify");
  jsonDoSandbox.dispose();
  const deJson = (valor: unknown): QuickJSHandle => {
    const texto = JSON.stringify(valor ?? null) ?? "null";
    return vm.newString(texto).consume((s) => vm.unwrapResult(vm.callFunction(parse, vm.undefined, s)));
  };

  // console.log com teto de linhas e caracteres; o resto some (e o resumo diz que cortou).
  const console_ = vm.newObject();
  const log = vm.newFunction("log", (...args) => {
    const linha = args.map((a) => { const v = vm.dump(a); return typeof v === "string" ? v : JSON.stringify(v) ?? String(v); }).join(" ");
    if (logs.length < limites.logsMax && logsCaracteres < limites.logsCaracteresMax) {
      const corte = linha.slice(0, limites.logsCaracteresMax - logsCaracteres);
      logs.push(corte);
      logsCaracteres += corte.length;
    }
  });
  vm.setProp(console_, "log", log);
  vm.setProp(console_, "info", log);
  vm.setProp(console_, "warn", log);
  vm.setProp(console_, "error", log);
  log.dispose();
  vm.setProp(vm.global, "console", console_);
  console_.dispose();

  let falhaExterna: { erro: unknown } | null = null;
  const falharPorFora = (err: unknown) => {
    if (!falhaExterna) falhaExterna = { erro: err };
    parar(new Parada("externa", "falha ao chamar o navegador"));
  };
  /**
   * Uma operação do host na VM que roda código do bot (ou aloca na memória dele). O que ela lança é do sandbox, não de
   * quem chama: memória ou pilha estouradas, um setter que lançou. Vira parada do lote, nunca exceção no servidor.
   */
  const pararPeloErroDaVm = (err: unknown): void => {
    if (ehTrapDoWasm(err)) { parar(new Parada("limite", ESTOUROU)); return; }
    const o = err instanceof Error ? { name: err.name, message: err.message } : err;
    parar(new Parada(tipoDoErro(o), mensagemDe(o)));
  };
  const naVm = (fn: () => void): void => {
    try { naCpu(fn); } catch (err) { pararPeloErroDaVm(err); }
  };
  // O `nav`: uma função por ferramenta permitida. A fila garante uma chamada por vez, na ordem.
  let fila: Promise<unknown> = Promise.resolve();
  let pedidas = 0;
  const nav = vm.newObject();
  for (const [curto, ferramenta] of Object.entries(e.nomes)) {
    const fn = vm.newFunction(curto, (argH) => {
      // Revisão XUM-73: o teto vale na hora do pedido. Cada chamada na fila guarda uma Promise e um elo no heap do Node,
      // fora do teto de memória do sandbox: um laço sem `await` enchia a memória do servidor até a CPU acabar. Como a
      // fila serve na ordem, a chamada a mais pararia o lote de todo jeito; parar já evita as anteriores pela metade.
      pedidas++;
      if (pedidas > limites.chamadasMax) { parar(new Parada("limite", `o lote passou de ${limites.chamadasMax} chamadas ao navegador`)); return vm.undefined; }
      const d = vm.newPromise();
      pendentes.add(d);
      const cru = argH === undefined ? {} : vm.dump(argH);
      const resolver = (h: QuickJSHandle, rejeitar: boolean) => {
        if (parada || !vm.alive || !d.alive) { h.dispose(); return; }
        if (rejeitar) d.reject(h); else d.resolve(h);
        h.dispose();
        pendentes.delete(d);
        d.dispose();
        bombear();
      };
      const erro = (nome: string, mensagem: string, conteudo?: unknown) => {
        const h = vm.newError({ name: nome, message: mensagem });
        if (conteudo !== undefined) { const c = deJson(conteudo); vm.setProp(h, "resultado", c); c.dispose(); }
        return h;
      };
      fila = fila.then(async () => {
        if (parada) return;
        if (cru === null || typeof cru !== "object" || Array.isArray(cru)) {
          naVm(() => resolver(erro("TypeError", `nav.${curto} recebe um objeto de argumentos ({...})`), true));
          return;
        }
        if (chamadas >= limites.chamadasMax) { parar(new Parada("limite", `o lote passou de ${limites.chamadasMax} chamadas ao navegador`)); return; }
        if (!e.prazoExterno && agora() >= prazoEm) { parar(new Parada("limite", `o lote passou de ${Math.round(limites.prazoMs / 1000)} s`)); return; }
        chamadas++;
        let r: RespostaDaChamada;
        try { r = await e.chamar(ferramenta, cru as Record<string, unknown>); } catch (err) {
          // Falha de quem chama (não do código do bot): o lote para e o erro sobe a `navegadores.ts`.
          falharPorFora(err);
          return;
        }
        if (r.tipo === "parar") { parar(new Parada("externa", "o portão parou o lote")); return; }
        const resposta = r;
        naVm(() => {
          if (parada) return;
          if (resposta.tipo === "ok") resolver(deJson(resposta.conteudo), false);
          else resolver(erro("ErroDoNavegador", resposta.mensagem, resposta.conteudo), true);
        });
      }).catch(falharPorFora);
      return d.handle;
    });
    vm.setProp(nav, curto, fn);
    fn.dispose();
  }
  vm.setProp(vm.global, "nav", nav);
  nav.dispose();

  const linhaDoErro = (dump: unknown): number | undefined => {
    const pilha = dump && typeof dump === "object" && "stack" in dump ? String((dump as { stack: unknown }).stack) : "";
    const m = new RegExp(`${ARQUIVO.replace(".", "\\.")}:(\\d+)`).exec(pilha);
    return m ? Math.max(1, Number(m[1]) - LINHA_DO_EMBRULHO) : undefined;
  };
  /** Memória e pilha estouradas no QuickJS são limite do lote, não erro do código. */
  const tipoDoErro = (dump: unknown): ParadaDoSandbox => {
    const o = dump && typeof dump === "object" ? dump as { name?: unknown; message?: unknown } : {};
    if (o.name === "InternalError" && typeof o.message === "string" && /out of memory|stack overflow/.test(o.message)) return "limite";
    return (dump === null || dump === undefined) && memoriaNoTeto() ? "limite" : "execucao";
  };
  const mensagemDe = (dump: unknown): string => {
    if ((dump === null || dump === undefined) && memoriaNoTeto()) return ESTOUROU;
    if (dump && typeof dump === "object") {
      const o = dump as { name?: unknown; message?: unknown };
      if (typeof o.message === "string") return `${typeof o.name === "string" ? `${o.name}: ` : ""}${o.message}`.slice(0, 500);
    }
    return String(dump).slice(0, 500);
  };

  /** A parada que já aconteceu vira o resultado (o que veio depois dela, de dentro do sandbox, não vale). */
  const daParada = (p: Parada) => falha(p.tipo, p.message);
  /** Lê um erro do sandbox; `name`/`message`/`stack` podem ser getters do bot, então mede a CPU. */
  const lerErro = (h: QuickJSHandle): unknown => {
    try { return naCpu(() => vm.dump(h)); } catch (err) { if (ehTrapDoWasm(err)) parar(new Parada("limite", ESTOUROU)); return err instanceof Error ? { name: err.name, message: err.message } : String(err); } finally { h.dispose(); }
  };

  e.aoExecutar?.();
  try {
    const avaliado = naCpu(() => vm.evalCode(`(async () => {\n${e.codigo}\n})()`, ARQUIVO));
    if (avaliado.error) {
      const dump = lerErro(avaliado.error);
      const p = paradaAtual();
      if (p) return daParada(p);
      const sintaxe = dump && typeof dump === "object" && (dump as { name?: unknown }).name === "SyntaxError";
      return falha(sintaxe ? "sintaxe" : tipoDoErro(dump), mensagemDe(dump), linhaDoErro(dump));
    }
    const promessa = avaliado.value;
    // `resolvePromise` chama o `Promise.resolve` e o `then` do sandbox, que o código pode ter trocado: mede a CPU, e o
    // que ele lançar é erro do código.
    let settled: Promise<{ r: Awaited<ReturnType<typeof vm.resolvePromise>> } | null>;
    try {
      settled = naCpu(() => vm.resolvePromise(promessa)).then((r) => ({ r }), (err: unknown) => { pararPeloErroDaVm(err); return null; });
    } catch (err) {
      pararPeloErroDaVm(err);
      settled = Promise.resolve(null);
    } finally { promessa.dispose(); }
    bombear();
    const venceu = await Promise.race([settled, fim.then(() => null)]);
    if (falhaExterna) throw (falhaExterna as { erro: unknown }).erro;
    const p = paradaAtual();
    if (p || !venceu) {
      if (venceu) (venceu.r.error ?? venceu.r.value)?.dispose();
      return p ? daParada(p) : falha("limite", "o lote parou");
    }
    const r = venceu.r;
    if (r.error) {
      const dump = lerErro(r.error);
      const p2 = paradaAtual();
      if (p2) return daParada(p2);
      return falha(tipoDoErro(dump), mensagemDe(dump), linhaDoErro(dump));
    }
    // O resultado sai pelo JSON.stringify do próprio sandbox (pego antes do código rodar): `toJSON` e getters do bot
    // rodam medidos, e o que não vira JSON (referência circular, BigInt) é erro do código, com o motivo.
    let texto: ReturnType<typeof vm.callFunction> | null = null;
    naVm(() => { texto = vm.callFunction(stringify, vm.undefined, r.value); });
    r.value.dispose();
    const t = texto as ReturnType<typeof vm.callFunction> | null;
    const p3 = paradaAtual();
    if (p3 || !t) { if (t) (t.error ?? t.value).dispose(); return p3 ? daParada(p3) : falha("execucao", "o resultado não pôde ser lido"); }
    if (t.error) {
      const dump = lerErro(t.error);
      const p4 = paradaAtual();
      if (p4) return daParada(p4);
      return falha(tipoDoErro(dump), `o resultado não vira JSON: ${mensagemDe(dump)}`);
    }
    const json = vm.typeof(t.value) === "string" ? vm.getString(t.value) : "null";
    t.value.dispose();
    if (json.length > limites.resultadoMax) return falha("limite", `o resultado passa de ${limites.resultadoMax} caracteres em JSON; devolva menos (filtre, resuma ou corte)`);
    return { ok: true, resultado: JSON.parse(json) as unknown, logs, cpuMs: Math.round(cpuMs), chamadas };
  } catch (err) {
    if (!ehTrapDoWasm(err)) throw err;
    const p = paradaAtual();
    return p ? daParada(p) : falha("limite", ESTOUROU);
  } finally {
    if (prazo) clearTimeout(prazo);
    parar(new Parada("externa", "fim"));
    // Uma chamada ainda no Chrome (o prazo venceu, ou o código não esperou a Promise): o lote só responde quando ela
    // acaba, para a próxima ferramenta do bot não correr junto com ela no portão. As que nem começaram não começam mais.
    await fila;
    for (const d of pendentes) { try { d.dispose(); } catch { /* já solto */ } }
    pendentes.clear();
    try { parse.dispose(); } catch { /* já solto */ }
    try { stringify.dispose(); } catch { /* já solto */ }
    try { vm.dispose(); } catch { /* handle vivo no sandbox: o módulo inteiro vai embora com o GC */ }
    try { rt.dispose(); } catch { /* idem */ }
  }
}
