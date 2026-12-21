import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { LIMITES_DO_LOTE, type LimitesDoLote } from "../../../src/domain/navegador-lote.ts";
import { rodarNoSandbox, type RespostaDaChamada } from "../../../src/adapters/navegador/sandbox-lote.ts";

const NOMES = { ler: "navegador_ler", texto: "navegador_texto", clicar: "navegador_clicar" };

function rodar(codigo: string, o: { chamar?: (f: string, a: Record<string, unknown>) => Promise<RespostaDaChamada>; limites?: Partial<LimitesDoLote> } = {}) {
  const chamadas: { f: string; a: Record<string, unknown> }[] = [];
  const chamar = o.chamar ?? (async (f: string, a: Record<string, unknown>): Promise<RespostaDaChamada> => ({ tipo: "ok", conteudo: { ferramenta: f, args: a } }));
  const r = rodarNoSandbox({
    codigo,
    nomes: NOMES,
    limites: { ...LIMITES_DO_LOTE, ...o.limites },
    chamar: async (f, a) => { chamadas.push({ f, a }); return chamar(f, a); },
  });
  return { r, chamadas };
}

describe("XUM-73: sandbox do lote", () => {
  it("roda o código, chama o navegador pelo nav e devolve o return em JSON", async () => {
    const { r, chamadas } = rodar(`
      const a = await nav.ler({ so_interativos: false });
      const b = await nav.texto();
      console.log("li", a.ferramenta);
      return { primeira: a.ferramenta, segunda: b.ferramenta, n: [1, 2, 3].map((x) => x * 2) };
    `);
    expect(await r).toMatchObject({ ok: true, resultado: { primeira: "navegador_ler", segunda: "navegador_texto", n: [2, 4, 6] }, logs: ["li navegador_ler"], chamadas: 2 });
    expect(chamadas).toEqual([{ f: "navegador_ler", a: { so_interativos: false } }, { f: "navegador_texto", a: {} }]);
  });

  it("não tem rede, arquivo, módulo, timer nem processo", async () => {
    const { r } = rodar(`return [typeof fetch, typeof XMLHttpRequest, typeof require, typeof process, typeof setTimeout, typeof globalThis.os, typeof globalThis.std, typeof WebAssembly];`);
    expect(await r).toMatchObject({ ok: true, resultado: ["undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "undefined"] });
    const imp = await rodar(`const m = await import("fs"); return 1;`).r;
    expect(imp).toMatchObject({ ok: false, parada: "execucao" });
  });

  it("o conteúdo que entra é dado do sandbox: o construtor não chega ao Node", async () => {
    const { r } = rodar(`
      const v = await nav.ler();
      try { return v.constructor.constructor("return typeof process")(); } catch (e) { return "bloqueado:" + e.name; }
    `);
    expect(await r).toMatchObject({ ok: true, resultado: "undefined" });
  });

  it("laço sem fim para no teto de CPU, sem o código capturar", async () => {
    const { r } = rodar(`try { while (true) {} } catch (e) { return "capturei"; }`, { limites: { cpuMs: 50 } });
    expect(await r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("CPU") });
  });

  it("mantém o timer do processo responsivo durante um laço infinito", async () => {
    let liberarInicio!: () => void;
    const iniciou = new Promise<void>((resolve) => { liberarInicio = resolve; });
    const chamar = async (): Promise<RespostaDaChamada> => { liberarInicio(); return { tipo: "ok", conteudo: null }; };
    let terminou = false;
    const execucao = rodar(`await nav.ler(); while (true) {}`, { chamar, limites: { cpuMs: 150 } }).r.then((r) => { terminou = true; return r; });
    await iniciou;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(terminou).toBe(false);
    expect(await execucao).toMatchObject({ ok: false, parada: "limite" });
  });

  it("mantém uma requisição do processo responsiva e corta BigInt nativo no teto", async () => {
    const servidor = createServer((_req, res) => { res.end("vivo"); });
    await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", resolve));
    try {
      let liberarInicio!: () => void;
      const iniciou = new Promise<void>((resolve) => { liberarInicio = resolve; });
      const chamar = async (): Promise<RespostaDaChamada> => { liberarInicio(); return { tipo: "ok", conteudo: null }; };
      let terminou = false;
      const execucao = rodar(`await nav.ler(); const b = (1n << 1000000n) - 1n; return String(b).length;`, { chamar, limites: { cpuMs: 150 } }).r.then((r) => { terminou = true; return r; });
      await iniciou;
      const porta = (servidor.address() as AddressInfo).port;
      expect(await (await fetch(`http://127.0.0.1:${porta}`)).text()).toBe("vivo");
      expect(terminou).toBe(false);
      expect(await execucao).toMatchObject({ ok: false, parada: "limite" });
    } finally {
      await new Promise<void>((resolve, reject) => servidor.close((erro) => erro ? reject(erro) : resolve()));
    }
  }, 10_000); // medido em 2026-12-21: ~300 ms; o prazo cobre inicialização do worker sob carga.

  it("o tempo esperando o navegador não conta como CPU", async () => {
    const devagar = async (): Promise<RespostaDaChamada> => { await new Promise((ok) => setTimeout(ok, 60)); return { tipo: "ok", conteudo: {} }; };
    const { r } = rodar(`await nav.ler(); await nav.ler(); return "ok";`, { chamar: devagar, limites: { cpuMs: 40 } });
    expect(await r).toMatchObject({ ok: true, resultado: "ok" });
  });

  it("memória acima do teto falha no sandbox, e o Node segue", async () => {
    const { r } = rodar(`const a = []; while (true) a.push({ i: a.length });`, { limites: { memoriaBytes: 4 * 1024 * 1024 } });
    // Revisão XUM-73: estourar a memória é limite do lote (parou: "limite"), não erro do código.
    expect(await r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("out of memory") });
  });

  // Regression: QA XUM-73 — o teto de memória não valia para ArrayBuffer, array grande nem string
  // Found by /qa on 2026-12-10
  // O QuickJS desta variante não tem malloc_usable_size: o setMemoryLimit conta 8 bytes por bloco, e um laço de
  // Uint8Array levava o heap do WASM (e o RSS do servidor) a mais de 1 GB em 1 s com teto de 16 MB.
  it("QA: o teto de memória vale para buffers grandes, não só para contar objetos", async () => {
    const { r } = rodar(`const a = []; try { while (true) a.push(new Uint8Array(65536)); } catch (e) { return [a.length, e.message]; }`, { limites: { memoriaBytes: 4 * 1024 * 1024, cpuMs: 300 } });
    const res = await r;
    expect(res).toMatchObject({ ok: true, resultado: [expect.any(Number), expect.stringContaining("out of memory")] });
    // 4 MB do teto mais o que sobra da memória inicial do WASM (16 MB): bem longe das centenas de MB de antes.
    expect((res as { resultado: [number, string] }).resultado[0] * 65536).toBeLessThan(24 * 1024 * 1024);
  });

  it("QA: memória cheia e capturada, seguida de recursão, para no limite sem derrubar quem chama", async () => {
    const { r } = rodar(`const a = []; try { while (true) a.push(new Uint8Array(65536)); } catch (e) {} function f() { return f() + 1; } return f();`, { limites: { memoriaBytes: 4 * 1024 * 1024, cpuMs: 300 } });
    expect(await r).toMatchObject({ ok: false, parada: "limite" });
    // O `null` que o QuickJS lança sem memória para o erro só vira limite com a memória cheia; o do bot é erro do código.
    expect(await rodar(`throw null;`).r).toMatchObject({ ok: false, parada: "execucao" });
  });

  it("recursão sem fim esbarra no teto da pilha", async () => {
    const { r } = rodar(`function f() { return f() + 1; } return f();`);
    expect(await r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringMatching(/stack/i) });
  });

  it("passa do teto de chamadas: para sem rodar a chamada a mais", async () => {
    const { r, chamadas } = rodar(`for (let i = 0; i < 10; i++) { try { await nav.ler(); } catch (e) {} } return "fim";`, { limites: { chamadasMax: 3 } });
    expect(await r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("3 chamadas"), chamadas: 3 });
    expect(chamadas).toHaveLength(3);
  });

  it("enxurrada de chamadas sem await para no teto de chamadas na hora do pedido, sem encher a memória do Node", async () => {
    // Revisão XUM-73: cada `nav.x()` pendente guarda uma Promise do QuickJS e um elo da fila no heap do Node, fora do
    // teto de memória do sandbox; num laço síncrono eram ~170 MB/s até a CPU acabar.
    const { r, chamadas } = rodar(`while (true) nav.ler();`, { limites: { chamadasMax: 5 } });
    expect(await r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("5 chamadas") });
    expect(chamadas.length).toBeLessThanOrEqual(1);
  });

  it("chamadas em paralelo são servidas uma de cada vez, na ordem", async () => {
    let emCurso = 0;
    let pico = 0;
    const chamar = async (f: string, a: Record<string, unknown>): Promise<RespostaDaChamada> => {
      emCurso++; pico = Math.max(pico, emCurso);
      await new Promise((ok) => setTimeout(ok, 5));
      emCurso--;
      return { tipo: "ok", conteudo: { alvo: a.alvo } };
    };
    const { r, chamadas } = rodar(`const r = await Promise.all(["@e1", "@e2", "@e3"].map((alvo) => nav.clicar({ alvo }))); return r.map((x) => x.alvo);`, { chamar });
    expect(await r).toMatchObject({ ok: true, resultado: ["@e1", "@e2", "@e3"] });
    expect(pico).toBe(1);
    expect(chamadas.map((c) => c.a.alvo)).toEqual(["@e1", "@e2", "@e3"]);
  });

  it("erro de ação vira exceção que o código pode tratar, com o resultado da ferramenta", async () => {
    const chamar = async (f: string): Promise<RespostaDaChamada> => (f === "navegador_clicar" ? { tipo: "erro", conteudo: { erro: "alvo_invalido" }, mensagem: "navegador_clicar falhou (alvo_invalido)" } : { tipo: "ok", conteudo: { ok: true } });
    const { r } = rodar(`
      let aviso = null;
      try { await nav.clicar({ alvo: "@e9" }); } catch (e) { aviso = e.name + "/" + e.resultado.erro; }
      const depois = await nav.ler();
      return { aviso, depois: depois.ok };
    `, { chamar });
    expect(await r).toMatchObject({ ok: true, resultado: { aviso: "ErroDoNavegador/alvo_invalido", depois: true } });
  });

  it("erro não tratado para o lote com a linha do código do bot", async () => {
    const chamar = async (): Promise<RespostaDaChamada> => ({ tipo: "erro", conteudo: { erro: "alvo_invalido" }, mensagem: "navegador_clicar falhou (alvo_invalido)" });
    const { r } = rodar(`const x = 1;\nawait nav.clicar({ alvo: "@e9" });\nreturn x;`, { chamar });
    expect(await r).toMatchObject({ ok: false, parada: "execucao", mensagem: expect.stringContaining("alvo_invalido") });
  });

  it("o portão manda parar: nenhuma linha depois do await roda, nem dentro de um catch", async () => {
    const vistos: string[] = [];
    const chamar = async (f: string): Promise<RespostaDaChamada> => { vistos.push(f); return f === "navegador_clicar" ? { tipo: "parar" } : { tipo: "ok", conteudo: {} }; };
    const { r } = rodar(`try { await nav.clicar({ alvo: "@e1" }); } catch (e) {} finally { await nav.ler(); } await nav.texto(); return 1;`, { chamar });
    expect(await r).toMatchObject({ ok: false, parada: "externa" });
    expect(vistos).toEqual(["navegador_clicar"]);
  });

  it("prazo vencido com uma chamada no Chrome: espera ela acabar e não começa outra", async () => {
    let agora = 0;
    let acabou = false;
    const chamar = async (): Promise<RespostaDaChamada> => { agora += 2_000; await new Promise((ok) => setTimeout(ok, 40)); acabou = true; return { tipo: "ok", conteudo: {} }; };
    const chamadas: string[] = [];
    const r = await rodarNoSandbox({ codigo: `await nav.ler(); await nav.ler(); return 1;`, nomes: NOMES, limites: { ...LIMITES_DO_LOTE, prazoMs: 1_000 }, agora: () => agora, chamar: async (f) => { chamadas.push(f); return chamar(); } });
    expect(r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("s") });
    expect(acabou).toBe(true);
    expect(chamadas).toHaveLength(1);
  });

  it("o relógio injetado não desliga o prazo real de um código que espera para sempre", async () => {
    const r = await rodarNoSandbox({
      codigo: `await new Promise(() => {});`,
      nomes: NOMES,
      limites: { ...LIMITES_DO_LOTE, prazoMs: 40 },
      agora: () => 0,
      chamar: async () => ({ tipo: "ok", conteudo: {} }),
    });
    expect(r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("0 s") });
  });

  // Regression: QA XUM-73 — mutante que tirava o prazo na hora da chamada passava (só o timer cobria)
  // Found by /qa on 2026-12-10
  it("QA: com o prazo vencido no relógio do lote, a chamada seguinte não começa, mesmo antes do timer", async () => {
    let agora = 0;
    const chamadas: string[] = [];
    const r = await rodarNoSandbox({ codigo: `await nav.ler(); await nav.texto(); return 1;`, nomes: NOMES, limites: { ...LIMITES_DO_LOTE, prazoMs: 60_000 }, agora: () => agora, chamar: async (f) => { chamadas.push(f); agora += 61_000; return { tipo: "ok", conteudo: {} }; } });
    expect(r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("60 s") });
    expect(chamadas).toEqual(["navegador_ler"]);
  });

  it("código que nem compila volta como sintaxe, sem rodar nada", async () => {
    const { r, chamadas } = rodar(`await nav.ler();\nconst = 3;`);
    expect(await r).toMatchObject({ ok: false, parada: "sintaxe", linha: 2 });
    expect(chamadas).toHaveLength(0);
  });

  it("código grande demais e resultado grande demais param no limite", async () => {
    expect(await rodar("1;".repeat(5000), { limites: { codigoMax: 100 } }).r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("100 caracteres") });
    expect(await rodar(`return "x".repeat(500);`, { limites: { resultadoMax: 100 } }).r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("resultado") });
  });

  it("argumento que não é objeto rejeita com TypeError", async () => {
    const { r, chamadas } = rodar(`try { await nav.clicar("@e1"); } catch (e) { return e.name; }`);
    expect(await r).toMatchObject({ ok: true, resultado: "TypeError" });
    expect(chamadas).toHaveLength(0);
  });

  it("console.log tem teto de linhas", async () => {
    const { r } = rodar(`for (let i = 0; i < 100; i++) console.log("linha", i); return 0;`, { limites: { logsMax: 5 } });
    const res = await r;
    expect(res.logs).toHaveLength(5);
  });

  // Revisão XUM-73: o código do bot roda também quando o host mexe na VM (resolver a Promise, montar o erro, ler o
  // resultado, `Promise.resolve` trocado). Fora do relógio de CPU, um laço sem fim ali travava o processo do servidor.
  // Cada caso gasta 300 ms de relógio com teto de 50 ms: antes passava inteiro; agora para no limite de CPU.
  const OCUPADO = "const t0 = Date.now(); while (Date.now() - t0 < 300) {}";
  const CODIGO_FORA_DO_RELOGIO: Record<string, string> = {
    "getter de then no Object.prototype (resolver a chamada)": `Object.defineProperty(Object.prototype, "then", { get() { ${OCUPADO}; return undefined; } }); await nav.ler(); return 1;`,
    "setter de message no Error.prototype (montar o ErroDoNavegador)": `Object.defineProperty(Error.prototype, "message", { set(v) { ${OCUPADO} }, get() { return "x"; } }); try { await nav.clicar({ alvo: "@e1" }); } catch (e) {} return 1;`,
    "toJSON do resultado": `return { toJSON() { ${OCUPADO}; return 1; } };`,
    "Promise.resolve trocado": `const orig = Promise.resolve.bind(Promise); Promise.resolve = (p) => { ${OCUPADO}; return orig(p); }; return 1;`,
    "getter no erro lançado": `throw { get message() { ${OCUPADO}; return "m"; } };`,
  };
  for (const [caso, codigo] of Object.entries(CODIGO_FORA_DO_RELOGIO)) {
    it(`o código que o host dispara também conta CPU: ${caso}`, async () => {
      const chamar = async (f: string): Promise<RespostaDaChamada> => (f === "navegador_clicar" ? { tipo: "erro", conteudo: { erro: "alvo_invalido" }, mensagem: "falhou" } : { tipo: "ok", conteudo: { a: 1 } });
      expect(await rodar(codigo, { chamar, limites: { cpuMs: 50 } }).r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("CPU") });
    });
  }

  it("o código que quebra o Promise.prototype.then para o lote como erro do código, sem derrubar quem chama", async () => {
    expect(await rodar(`Promise.prototype.then = function () { throw new Error("nao"); }; return 1;`).r).toMatchObject({ ok: false, parada: "execucao" });
  });

  it("conteúdo maior que a memória do sandbox para no limite, sem derrubar quem chama", async () => {
    const chamar = async (): Promise<RespostaDaChamada> => ({ tipo: "ok", conteudo: { t: "é".repeat(3_000_000) } });
    expect(await rodar(`const a = await nav.ler(); return a.t.length;`, { chamar, limites: { memoriaBytes: 1024 * 1024 } }).r).toMatchObject({ ok: false, parada: "limite", mensagem: expect.stringContaining("memory") });
  });

  it("falha de quem chama sobe (não vira erro do código)", async () => {
    const chamar = async (): Promise<RespostaDaChamada> => { throw new Error("banco caiu"); };
    await expect(rodar(`try { await nav.ler(); } catch (e) { return "engoli"; }`, { chamar }).r).rejects.toThrow("banco caiu");
  });
});
