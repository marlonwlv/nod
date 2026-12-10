import { describe, expect, it } from "vitest";
import {
  ABAS_DE_FUNDO_CARREGADAS_MAX, CONGELAR_APOS_MS, DESCARREGAR_APOS_MS, DESCARREGAR_SOB_PRESSAO_MS, MEMORIA_MAX_PADRAO_BYTES,
  acaoDoWatchdog, avaliarSaude, formatarMemoria, motivoDaReciclagem, planoDasAbas, type AbaZelada, type AmostraRecursos,
} from "../../../src/domain/navegador-watchdog.ts";

const AGORA = 10_000_000;
const aba = (id: string, p: Partial<AbaZelada> = {}): AbaZelada => ({ id, ativa: false, url: `https://site.com/${id}`, ciclo: "viva", usoEm: AGORA, ligadaAPopup: false, comTextoNaoEnviado: false, ...p });

describe("planoDasAbas (XUM-67)", () => {
  it("congela a aba de fundo parada há 2 min, não antes, e nunca a ativa", () => {
    const p = planoDasAbas([
      aba("t1", { ativa: true, usoEm: AGORA - 60 * 60_000 }),
      aba("t2", { usoEm: AGORA - CONGELAR_APOS_MS }),
      aba("t3", { usoEm: AGORA - CONGELAR_APOS_MS + 1 }),
    ], AGORA, { pressao: false });
    expect(p).toEqual({ acordar: [], congelar: ["t2"], descarregar: [] });
  });

  it("acorda a ativa e a ligada a popup que estão dormindo", () => {
    const p = planoDasAbas([
      aba("t1", { ativa: true, ciclo: "congelada" }),
      aba("t2", { ativa: true, ciclo: "descarregada" }),
      aba("t3", { ligadaAPopup: true, ciclo: "congelada", usoEm: 0 }),
      aba("t4", { ligadaAPopup: true, usoEm: 0 }),
    ], AGORA, { pressao: false });
    expect(p).toEqual({ acordar: ["t1", "t2", "t3"], congelar: [], descarregar: [] });
  });

  it("descarrega a parada há 15 min (5 sob pressão)", () => {
    const abas = [aba("t1", { ativa: true }), aba("t2", { usoEm: AGORA - DESCARREGAR_SOB_PRESSAO_MS, ciclo: "congelada" }), aba("t3", { usoEm: AGORA - DESCARREGAR_APOS_MS, ciclo: "congelada" })];
    expect(planoDasAbas(abas, AGORA, { pressao: false }).descarregar).toEqual(["t3"]);
    expect(planoDasAbas(abas, AGORA, { pressao: true }).descarregar).toEqual(["t2", "t3"]);
  });

  it("LRU: além da ativa só 3 abas de fundo ficam carregadas; a usada há mais tempo sai", () => {
    const fundo = [5, 1, 4, 2, 3].map((min) => aba(`t${min + 1}`, { usoEm: AGORA - min * 1000 }));
    const p = planoDasAbas([aba("t1", { ativa: true }), ...fundo], AGORA, { pressao: false });
    expect(ABAS_DE_FUNDO_CARREGADAS_MAX).toBe(3);
    expect(p.descarregar.sort()).toEqual(["t5", "t6"]);
    expect(p.congelar).toEqual([]);
  });

  it("a descarregada não conta no teto e não descarrega de novo", () => {
    const fundo = [aba("t2", { ciclo: "descarregada", usoEm: 0 }), aba("t3"), aba("t4"), aba("t5")];
    expect(planoDasAbas([aba("t1", { ativa: true }), ...fundo], AGORA, { pressao: false }).descarregar).toEqual([]);
  });

  it("texto não enviado, página que não é http(s) e popup nunca descarregam; o LRU pula para a seguinte", () => {
    const fundo = [
      aba("t2", { usoEm: 0, comTextoNaoEnviado: true }),
      aba("t3", { usoEm: 1, url: "about:blank" }),
      aba("t4", { usoEm: 2, ligadaAPopup: true }),
      aba("t5", { usoEm: 3 }),
      aba("t6", { usoEm: AGORA }),
      aba("t7", { usoEm: AGORA }),
    ];
    const p = planoDasAbas([aba("t1", { ativa: true }), ...fundo], AGORA, { pressao: false });
    // O popup não entra no teto: sobram t2, t3, t5, t6 e t7 carregadas; t2 e t3 não podem sair, então saem t5 e t6.
    expect(p.descarregar).toEqual(["t5", "t6"]);
    expect(p.congelar.sort()).toEqual(["t2", "t3"]);
  });

  it("aliviar descarrega e congela todo o fundo que pode, sem esperar prazo", () => {
    const p = planoDasAbas([aba("t1", { ativa: true }), aba("t2"), aba("t3", { comTextoNaoEnviado: true })], AGORA, { pressao: true, aliviar: true });
    expect(p).toEqual({ acordar: [], congelar: ["t3"], descarregar: ["t2"] });
  });

  // QA do PR #527 (2026-12-09): mutantes que sobreviviam às regras acima.
  it("a já congelada não entra de novo no congelar; página http (sem s) descarrega como a https", () => {
    const congelada = planoDasAbas([aba("t1", { ativa: true }), aba("t2", { ciclo: "congelada", usoEm: AGORA - DESCARREGAR_SOB_PRESSAO_MS })], AGORA, { pressao: false });
    expect(congelada).toEqual({ acordar: [], congelar: [], descarregar: [] });
    const http = planoDasAbas([aba("t1", { ativa: true }), aba("t2", { url: "http://intranet.exemplo.com/", usoEm: AGORA - DESCARREGAR_APOS_MS })], AGORA, { pressao: false });
    expect(http.descarregar).toEqual(["t2"]);
  });
});

const amostras = (pares: Array<[number, number, number | null]>): AmostraRecursos[] => pares.map(([s, cpu, mem]) => ({ em: s * 1000, cpuSeg: cpu, memoriaBytes: mem }));

describe("avaliarSaude (XUM-67)", () => {
  const MB = 1024 * 1024;
  it("memória acima do teto é degradado; acima de 75% é pressão", () => {
    expect(avaliarSaude(amostras([[0, 0, MEMORIA_MAX_PADRAO_BYTES]]))).toEqual({ estado: "memoria", pressao: true, memoriaBytes: MEMORIA_MAX_PADRAO_BYTES });
    expect(avaliarSaude(amostras([[0, 0, MEMORIA_MAX_PADRAO_BYTES * 0.75]]))).toEqual({ estado: "ok", pressao: true });
    expect(avaliarSaude(amostras([[0, 0, 100 * MB]]))).toEqual({ estado: "ok", pressao: false });
    expect(avaliarSaude(amostras([[0, 0, null]]))).toEqual({ estado: "ok", pressao: false });
  });

  it("CPU só degrada com 3 intervalos seguidos acima de 0,9 núcleo", () => {
    expect(avaliarSaude(amostras([[0, 0, null], [60, 54, null], [120, 108, null], [180, 162, null]]))).toMatchObject({ estado: "cpu", nucleos: 0.9 });
    expect(avaliarSaude(amostras([[0, 0, null], [60, 54, null], [120, 108, null]])).estado).toBe("ok");
    expect(avaliarSaude(amostras([[0, 0, null], [60, 53, null], [120, 108, null], [180, 162, null]])).estado).toBe("ok");
  });

  it("CPU no máximo com a memória acima de 75% do teto também diz pressão (QA do PR #527)", () => {
    const mem = MEMORIA_MAX_PADRAO_BYTES * 0.8;
    expect(avaliarSaude(amostras([[0, 0, mem], [60, 60, mem], [120, 120, mem], [180, 180, mem]]))).toMatchObject({ estado: "cpu", pressao: true });
  });

  it("Chrome que reiniciou (CPU voltou) não conta como intervalo", () => {
    expect(avaliarSaude(amostras([[0, 500, null], [60, 54, null], [120, 108, null], [180, 162, null]])).estado).toBe("ok");
  });
});

describe("acaoDoWatchdog (XUM-67)", () => {
  const ruim = { estado: "memoria", pressao: true, memoriaBytes: 2e9 } as const;
  it("ok: nada", () => {
    expect(acaoDoWatchdog({ estado: "ok", pressao: false }, { trabalhando: false, comPessoa: false }, true)).toBe("nada");
  });
  it("degradado parado: alivia primeiro, recicla na volta seguinte", () => {
    expect(acaoDoWatchdog(ruim, { trabalhando: false, comPessoa: false }, false)).toBe("aliviar");
    expect(acaoDoWatchdog(ruim, { trabalhando: false, comPessoa: false }, true)).toBe("reciclar");
  });
  it("com o bot trabalhando ou a pessoa no Chrome, nunca recicla", () => {
    expect(acaoDoWatchdog(ruim, { trabalhando: true, comPessoa: false }, true)).toBe("aliviar");
    expect(acaoDoWatchdog(ruim, { trabalhando: false, comPessoa: true }, true)).toBe("aliviar");
  });
});

describe("frases (XUM-67)", () => {
  it("diz a memória em MB ou GB e o motivo", () => {
    expect(formatarMemoria(300 * 1024 * 1024)).toBe("300 MB");
    expect(formatarMemoria(1.5 * 1024 * 1024 * 1024)).toBe("1,5 GB");
    expect(motivoDaReciclagem({ estado: "memoria", pressao: true, memoriaBytes: 2 * 1024 ** 3 })).toBe("O Chrome passou de 2 GB de memória com o bot parado. Pausei e guardei as abas.");
    expect(motivoDaReciclagem({ estado: "cpu", pressao: false, nucleos: 1 })).toContain("CPU no máximo");
  });
});
