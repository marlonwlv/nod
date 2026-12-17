import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESENCA_MS } from "../../../src/adapters/navegador/canal-maquina.ts";
import { criarSeuChrome, type IdentidadeSeuChrome } from "../../../src/adapters/navegador/seu-chrome.ts";
import type { Db, Escopo } from "../../../src/shared/types.ts";

/**
 * Ajustes › Máquinas só relê "Seu Chrome" com `seu_chrome.mudou` (o `aoMudar`): a extensão que passa a puxar e a que
 * some (presença vencida) têm de avisar sozinhas, sem a pessoa fechar e reabrir a tela.
 */
const dona: Escopo = { tenantId: "t1", pessoaId: "p1" };
const chrome: IdentidadeSeuChrome = { ...dona, id: "c1", nome: "Chrome no Mac", plataforma: "darwin", usar: true };

describe("seu Chrome avisa a tela quando liga e quando sai", () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });

  const montar = () => {
    const avisos: Escopo[] = [];
    const s = criarSeuChrome({ db: {} as Db, agora: () => Date.now(), aoMudar: (e) => avisos.push(e) });
    return { s, avisos };
  };

  it("a primeira presença avisa na hora; as puxadas seguintes não repetem o aviso", () => {
    const { s, avisos } = montar();
    s.presenca(chrome, []);
    expect(avisos).toEqual([dona]);
    expect(s.canal.ligada(dona, "c1")).toBe(true);
    vi.advanceTimersByTime(20_000);
    s.presenca(chrome, []);
    vi.advanceTimersByTime(20_000);
    s.presenca(chrome, []);
    expect(avisos).toHaveLength(1);
  });

  it("sem puxada nova, a presença vence e avisa uma vez (a linha volta a Desligado)", () => {
    const { s, avisos } = montar();
    s.presenca(chrome, []);
    vi.advanceTimersByTime(PRESENCA_MS - 1);
    expect(avisos).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    expect(s.canal.ligada(dona, "c1")).toBe(false);
    expect(avisos).toEqual([dona, dona]);
    vi.advanceTimersByTime(10 * PRESENCA_MS);
    expect(avisos).toHaveLength(2);
  });

  it("puxadas no meio adiam o aviso de saída para o prazo da última; voltar depois de sair avisa de novo", () => {
    const { s, avisos } = montar();
    s.presenca(chrome, []);
    vi.advanceTimersByTime(30_000);
    s.presenca(chrome, []);
    vi.advanceTimersByTime(PRESENCA_MS - 1_000);
    expect(avisos).toHaveLength(1);
    vi.advanceTimersByTime(30_000);
    expect(avisos).toHaveLength(2);
    s.presenca(chrome, []);
    expect(avisos).toHaveLength(3);
  });

  it("um aviso que lança não derruba a puxada nem o relógio", () => {
    const s = criarSeuChrome({ db: {} as Db, agora: () => Date.now(), aoMudar: () => { throw new Error("barramento fora"); } });
    expect(() => s.presenca(chrome, [])).not.toThrow();
    expect(() => vi.advanceTimersByTime(PRESENCA_MS + 2_000)).not.toThrow();
  });
});
