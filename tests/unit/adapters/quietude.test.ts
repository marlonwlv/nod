import { describe, expect, it } from "vitest";
import { aguardarQuietude, baseDaPagina, jsQuietude, type PortaQuietude } from "../../../src/adapters/navegador/quietude.ts";
import { HISTORICO_MAX, INTERVALO_MS, QUIETUDE_MS } from "../../../src/domain/navegador-quietude.ts";
import { lerValor } from "../../../src/adapters/navegador/operacoes-remotas.ts";

/**
 * XUM-64: o laço da quietude com relógio e comandos falsos. Cada leitura devolve o estado do "quadro" atual; o relógio
 * só anda no `dormir`, então o teste não depende de tempo de verdade. O Chrome de verdade: navegador-quietude-fumaca.
 */
type Quadro = { pronto?: string; quietoMs?: number; documento?: string; requisicoes?: unknown[]; terminados?: unknown[]; evalFalha?: boolean };

function porta(quadros: Quadro[], o: { base?: Quadro; dialogo?: boolean } = {}) {
  let agora = 0;
  let i = 0;
  const js: string[] = [];
  let limpou = 0;
  const atual = () => quadros[Math.min(i, quadros.length - 1)]!;
  const p: PortaQuietude = {
    avaliar: async (codigo) => {
      js.push(codigo.includes("if (true) { if (q)") ? "desligar" : codigo.includes("if (true) q.ultima") ? "iniciar" : "ler");
      const q = js[js.length - 1] === "iniciar" ? (o.base ?? {}) : atual();
      if (js[js.length - 1] === "desligar") return true;
      if (q.evalFalha) throw new Error("Execution context was destroyed");
      return { documento: q.documento ?? "doc-1", pronto: q.pronto ?? "complete", quietoMs: q.quietoMs ?? 1_000, agora: 500, terminados: q.terminados ?? [] };
    },
    requisicoes: async () => ({ requests: (js[js.length - 1] === "iniciar" ? o.base?.requisicoes : atual().requisicoes) ?? [] }),
    limpar: async () => { limpou++; return {}; },
    dialogoAberto: async () => o.dialogo === true,
    agora: () => agora,
    dormir: async (ms) => { agora += ms; i++; },
  };
  return { p, js, limpou: () => limpou, leituras: () => js.filter((x) => x === "ler").length };
}

const fetchAberto = (id: string, url = "http://x/busca") => ({ requestId: id, url, resourceType: "Fetch", timestamp: 1 });
const fetchPronto = (id: string, url = "http://x/busca") => ({ ...fetchAberto(id, url), status: 200 });

describe("aguardarQuietude", () => {
  it("página parada: estável em duas leituras seguidas, limpa o histórico da rede e desliga o observador no fim", async () => {
    const f = porta([{}]);
    const base = (await baseDaPagina(f.p, true))!;
    expect(await aguardarQuietude(f.p, base, 5_000)).toEqual({ estavel: true, ms: INTERVALO_MS });
    expect(f.leituras()).toBe(2);
    expect(f.limpou()).toBe(1);
    expect(f.js[f.js.length - 1]).toBe("desligar");
  });

  it("espera a requisição que a ação abriu voltar e o DOM parar depois dela", async () => {
    const f = porta([
      { requisicoes: [fetchAberto("n")] },
      { requisicoes: [fetchAberto("n")] },
      { requisicoes: [fetchPronto("n")], quietoMs: 10 },
      { requisicoes: [fetchPronto("n")], quietoMs: QUIETUDE_MS + 10 },
      { requisicoes: [fetchPronto("n")], quietoMs: QUIETUDE_MS + 70 },
    ]);
    const base = (await baseDaPagina(f.p, true))!;
    const a = await aguardarQuietude(f.p, base, 5_000);
    expect(a).toEqual({ estavel: true, ms: 4 * INTERVALO_MS });
  });

  it("uma leitura quieta isolada no meio da carga não basta: a seguinte voltou a mexer", async () => {
    const f = porta([{}, { quietoMs: 0 }, {}, {}]);
    const base = (await baseDaPagina(f.p, true))!;
    expect(await aguardarQuietude(f.p, base, 5_000)).toEqual({ estavel: true, ms: 3 * INTERVALO_MS });
  });

  it("no teto, volta sem lançar, com o motivo e quantas requisições seguem abertas", async () => {
    const f = porta([{ requisicoes: [fetchAberto("a", "http://x/a"), fetchAberto("b", "http://x/b")] }]);
    const base = (await baseDaPagina(f.p, true))!;
    const a = await aguardarQuietude(f.p, base, 1_000);
    expect(a).toMatchObject({ estavel: false, motivo: "rede", pendentes: 2 });
    expect(a.ms).toBeLessThanOrEqual(1_000);
    expect(f.js[f.js.length - 1]).toBe("desligar");
    // Não assentou: o que segue aberto fica no histórico para o navegador_esperar seguinte ver.
    expect(f.limpou()).toBe(0);
  });

  it("animação que mexe sem parar e página que não sai de loading: motivos dom e carregando", async () => {
    const dom = porta([{ quietoMs: 20 }]);
    expect(await aguardarQuietude(dom.p, (await baseDaPagina(dom.p, true))!, 600)).toMatchObject({ estavel: false, motivo: "dom" });
    const carregando = porta([{ pronto: "loading" }]);
    expect(await aguardarQuietude(carregando.p, (await baseDaPagina(carregando.p, true))!, 600)).toMatchObject({ estavel: false, motivo: "carregando" });
  });

  it("navegação no meio (o eval morre) não conta como quieta; o documento novo assenta depois", async () => {
    const f = porta([{ evalFalha: true }, { evalFalha: true }, { documento: "doc-2" }, { documento: "doc-2" }]);
    const base = (await baseDaPagina(f.p, true))!;
    expect(await aguardarQuietude(f.p, base, 5_000)).toEqual({ estavel: true, ms: 3 * INTERVALO_MS });
  });

  it("diálogo aberto: volta na hora com o motivo, sem ler a página (o eval travaria)", async () => {
    const f = porta([{}], { dialogo: true });
    const base = (await baseDaPagina(f.p, true))!;
    expect(await aguardarQuietude(f.p, base, 5_000)).toEqual({ estavel: false, ms: 0, motivo: "dialogo" });
    expect(f.leituras()).toBe(0);
  });

  it("teto zero ou negativo (prazo da fila no fim): uma leitura só, sem dormir", async () => {
    const f = porta([{ requisicoes: [fetchAberto("n")] }]);
    const base = (await baseDaPagina(f.p, true))!;
    expect(await aguardarQuietude(f.p, base, -50)).toMatchObject({ estavel: false, ms: 0, motivo: "rede" });
    expect(f.leituras()).toBe(1);
  });
});

describe("baseDaPagina", () => {
  it("sem resposta da página (eval falhou), não há base: a ação roda sem assentamento", async () => {
    const f = porta([{}], { base: { evalFalha: true } });
    expect(await baseDaPagina(f.p, true)).toBeNull();
  });

  it("o polling de antes da ação entra na base e não segura a ação", async () => {
    const poll = [fetchPronto("p1", "http://x/poll?t=1"), fetchPronto("p2", "http://x/poll?t=2")];
    const f = porta([{ requisicoes: [...poll, fetchAberto("p3", "http://x/poll?t=3")] }], { base: { requisicoes: poll } });
    const base = (await baseDaPagina(f.p, true))!;
    expect(await aguardarQuietude(f.p, base, 5_000)).toEqual({ estavel: true, ms: INTERVALO_MS });
  });

  it("histórico grande demais: limpa antes da ação (só na ação; o esperar precisa do que está no ar)", async () => {
    const muitas = Array.from({ length: HISTORICO_MAX + 1 }, (_, i) => fetchPronto(`r${i}`, `http://x/r${i}`));
    const acao = porta([{}], { base: { requisicoes: muitas } });
    await baseDaPagina(acao.p, true);
    expect(acao.limpou()).toBe(1);
    const esperar = porta([{}], { base: { requisicoes: muitas } });
    await baseDaPagina(esperar.p, false);
    expect(esperar.limpou()).toBe(0);
  });
});

describe("jsQuietude", () => {
  it("o JS fixo guarda o observador num Symbol e ignora mutação só de style", () => {
    const js = jsQuietude("ler");
    expect(js).toContain("Symbol.for('nod.quietude')");
    expect(js).toContain("r.attributeName !== 'style'");
    expect(js).toContain("type: 'resource', buffered: true");
    expect(jsQuietude("iniciar")).toContain("if (true) q.ultima = performance.now()");
    expect(jsQuietude("desligar")).toContain("if (true) { if (q)");
  });
});

describe("o assentamento que volta da máquina", () => {
  it("as ações trazem o assentamento conferido; o app de antes (nada) segue sem; o abrir leva o dele junto", () => {
    expect(lerValor("clicar", { estavel: true, ms: 812.4 })).toEqual({ estavel: true, ms: 812 });
    expect(lerValor("esperar", { estavel: false, ms: 10_000, motivo: "rede", pendentes: 1 })).toEqual({ estavel: false, ms: 10_000, motivo: "rede", pendentes: 1 });
    expect(lerValor("clicar", undefined)).toBeUndefined();
    expect(lerValor("tecla", { estavel: "talvez" })).toBeUndefined();
    expect(lerValor("abrir", { url: "https://a.com/", titulo: "A", assentamento: { estavel: true, ms: 5 } })).toEqual({ url: "https://a.com/", titulo: "A", assentamento: { estavel: true, ms: 5 } });
    expect(lerValor("abrir", { url: "https://a.com/", titulo: "A" })).toEqual({ url: "https://a.com/", titulo: "A" });
  });
});
