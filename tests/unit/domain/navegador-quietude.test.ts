import { describe, expect, it } from "vitest";
import {
  avaliarLeitura, baseDaQuietude, chaveDaUrl, type EstadoPagina, IDADE_MAX_PENDENTE_MS, instrucaoNaoAssentou, lerAssentamento, lerEstadoPagina,
  lerRequisicoes, pendentes, QUIETUDE_MS, type RequisicaoVista, URL_MAX,
} from "../../../src/domain/navegador-quietude.ts";

/** XUM-64: as regras de "a página assentou", sem Chrome (o laço e o Chrome de verdade ficam em quietude.test.ts). */
const req = (id: string, url: string, o: Partial<RequisicaoVista> = {}): RequisicaoVista => ({ id, url, tipo: "Fetch", status: null, inicio: 1_000, ...o });
const pagina = (o: Partial<EstadoPagina> = {}): EstadoPagina => ({ documento: "doc-1", pronto: "complete", quietoMs: 500, terminados: [], agora: 2_000, ...o });

describe("lerRequisicoes", () => {
  it("lê a forma medida do `network requests --json` (status só com resposta) e descarta o que não tem id ou url", () => {
    const v = { requests: [
      { requestId: "1.8", url: "http://x/lento", resourceType: "Fetch", timestamp: 1796700862913 },
      { requestId: "1.9", url: "http://x/", resourceType: "Document", status: 200, timestamp: 5 },
      { url: "http://x/sem-id" }, { requestId: "2" }, "lixo",
    ] };
    expect(lerRequisicoes(v)).toEqual([
      { id: "1.8", url: "http://x/lento", tipo: "Fetch", status: null, inicio: 1796700862913 },
      { id: "1.9", url: "http://x/", tipo: "Document", status: 200, inicio: 5 },
    ]);
    expect(lerRequisicoes({})).toEqual([]);
    expect(lerRequisicoes(null)).toEqual([]);
  });
});

describe("pendentes (o que a ação abriu e ainda não voltou)", () => {
  it("a requisição que já estava no ar antes da ação não segura; a nova sem status segura", () => {
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: [req("velha", "http://x/longa")], daAcao: true });
    expect(pendentes(base, [req("velha", "http://x/longa"), req("nova", "http://x/busca")], pagina(), 2_000)).toBe(1);
    expect(pendentes(base, [req("velha", "http://x/longa")], pagina(), 2_000)).toBe(0);
  });

  it("imagem, fonte, CSS, script e beacon não seguram; documento, fetch e XHR seguram", () => {
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: [], daAcao: true });
    const tipos = ["Image", "Font", "Stylesheet", "Script", "Ping", "Media", "Other"].map((t, i) => req(`r${i}`, `http://x/${t}`, { tipo: t }));
    expect(pendentes(base, tipos, pagina(), 2_000)).toBe(0);
    expect(pendentes(base, [req("a", "http://x/a", { tipo: "XHR" }), req("b", "http://x/b", { tipo: "Fetch" }), req("c", "http://x/c", { tipo: "Document" })], pagina(), 2_000)).toBe(3);
  });

  it("polling (o mesmo caminho duas vezes antes da ação, a query mudando) não segura; um caminho visto uma vez só segura", () => {
    const antes = [req("p1", "http://x/poll?t=1", { status: 200 }), req("p2", "http://x/poll?t=2", { status: 200 }), req("b1", "http://x/busca?q=a", { status: 200 })];
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: antes, daAcao: true });
    expect(pendentes(base, [req("p3", "http://x/poll?t=3")], pagina(), 2_000)).toBe(0);
    // Buscar de novo o que a pessoa já buscou uma vez não é polling: a ação espera.
    expect(pendentes(base, [req("b2", "http://x/busca?q=b")], pagina(), 2_000)).toBe(1);
  });

  it("a abortada ou recusada fica sem status no CDP para sempre: termina quando a página registra o recurso (um por um)", () => {
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: [], daAcao: true });
    const reqs = [req("a", "http://x/api"), req("b", "http://x/api")];
    expect(pendentes(base, reqs, pagina({ terminados: [{ url: "http://x/api", inicio: 150 }] }), 2_000)).toBe(1);
    expect(pendentes(base, reqs, pagina({ terminados: [{ url: "http://x/api", inicio: 150 }, { url: "http://x/api", inicio: 160 }] }), 2_000)).toBe(0);
  });

  it("um recurso que terminou antes da base (no mesmo documento) não fecha a requisição nova da ação", () => {
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: [], daAcao: true });
    expect(pendentes(base, [req("n", "http://x/api")], pagina({ terminados: [{ url: "http://x/api", inicio: 50 }] }), 2_000)).toBe(1);
    // No documento novo o relógio recomeça: o recurso de lá conta mesmo com início menor que o marco.
    expect(pendentes(base, [req("n", "http://x/api")], pagina({ documento: "doc-2", terminados: [{ url: "http://x/api", inicio: 50 }] }), 2_000)).toBe(0);
  });

  it("a URL comprida é comparada pelo mesmo corte que o JS da página faz", () => {
    const longa = `http://x/api?${"a".repeat(URL_MAX + 100)}`;
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: [], daAcao: true });
    expect(pendentes(base, [req("n", longa)], pagina({ terminados: [{ url: longa.slice(0, URL_MAX), inicio: 150 }] }), 2_000)).toBe(0);
  });

  it("o documento da navegação segura até o documento mudar (a página de erro do Chrome não tem status)", () => {
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: [], daAcao: true });
    const nav = [req("d", "http://x/outra", { tipo: "Document" })];
    expect(pendentes(base, nav, pagina({ documento: "doc-1" }), 2_000)).toBe(1);
    expect(pendentes(base, nav, pagina({ documento: "doc-2" }), 2_000)).toBe(0);
  });

  it("no esperar (sem ação), o que já estava no ar conta, menos o long-poll velho", () => {
    const agora = 1_000_000;
    const reqs = [req("a", "http://x/a", { inicio: agora - 1_000 }), req("v", "http://x/v", { inicio: agora - IDADE_MAX_PENDENTE_MS - 1 })];
    const base = baseDaQuietude({ documento: "doc-1", marco: 100, requisicoes: reqs, daAcao: false });
    expect(pendentes(base, reqs, pagina(), agora)).toBe(1);
  });
});

describe("avaliarLeitura", () => {
  it("rede antes de carregando antes de DOM; estável só com as três quietas", () => {
    expect(avaliarLeitura(1, pagina({ pronto: "loading", quietoMs: 0 }))).toEqual({ estavel: false, motivo: "rede" });
    expect(avaliarLeitura(0, pagina({ pronto: "loading", quietoMs: 0 }))).toEqual({ estavel: false, motivo: "carregando" });
    expect(avaliarLeitura(0, pagina({ quietoMs: QUIETUDE_MS - 1 }))).toEqual({ estavel: false, motivo: "dom" });
    expect(avaliarLeitura(0, pagina({ quietoMs: QUIETUDE_MS }))).toEqual({ estavel: true });
    expect(avaliarLeitura(0, pagina({ pronto: "interactive", quietoMs: QUIETUDE_MS }))).toEqual({ estavel: true });
  });
});

describe("formas que atravessam a fronteira", () => {
  it("lerEstadoPagina: a forma do JS fixo; fora dela, null", () => {
    expect(lerEstadoPagina({ documento: "1.5", pronto: "complete", quietoMs: 10.5, agora: 99, terminados: [{ url: "u", inicio: 3 }, { url: 1 }] }))
      .toEqual({ documento: "1.5", pronto: "complete", quietoMs: 10.5, agora: 99, terminados: [{ url: "u", inicio: 3 }] });
    expect(lerEstadoPagina({ documento: "1", pronto: "complete", quietoMs: "x", agora: 1, terminados: [] })).toBeNull();
    expect(lerEstadoPagina(true)).toBeNull();
  });

  it("lerAssentamento: o que volta da máquina é conferido e limitado; o app antigo (undefined) não vira assentamento", () => {
    expect(lerAssentamento(undefined)).toBeUndefined();
    expect(lerAssentamento({ estavel: "sim", ms: 1 })).toBeUndefined();
    expect(lerAssentamento({ estavel: true, ms: 312.7, motivo: "rede", pendentes: 3 })).toEqual({ estavel: true, ms: 313 });
    expect(lerAssentamento({ estavel: false, ms: 9e12, motivo: "rede", pendentes: 2 })).toEqual({ estavel: false, ms: 600_000, motivo: "rede", pendentes: 2 });
    expect(lerAssentamento({ estavel: false, ms: 5000, motivo: "<script>" })).toEqual({ estavel: false, ms: 5000 });
  });

  it("a instrução diz o que segura a página e o próximo passo", () => {
    expect(instrucaoNaoAssentou({ estavel: false, ms: 5000, motivo: "rede", pendentes: 2 })).toMatch(/5 s: 2 requisição\(ões\).*navegador_esperar sem argumentos/u);
    expect(instrucaoNaoAssentou({ estavel: false, ms: 5000, motivo: "dialogo" })).toMatch(/navegador_dialogo/u);
  });

  it("chaveDaUrl tira query e fragmento", () => {
    expect(chaveDaUrl("https://a.com/x/y?t=1#z")).toBe("https://a.com/x/y");
  });
});
