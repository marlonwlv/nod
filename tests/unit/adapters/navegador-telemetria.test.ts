import { describe, expect, it, vi } from "vitest";
import { criarTelemetriaNavegador, FILA_GUARDA_MS, FILA_LOGA_MS } from "../../../src/adapters/navegador/telemetria.ts";

/** XUM-70: o anel de eventos por bot e a política do log. */
const BOT = "00000000-0000-4000-8000-0000000000b1";
const OUTRO = "00000000-0000-4000-8000-0000000000b2";

function montar(o: { eventosMax?: number; botsMax?: number } = {}) {
  let agora = 1_000;
  const linhas: { nivel: string; evento: string; campos: Record<string, unknown> }[] = [];
  const t = criarTelemetriaNavegador({ agora: () => agora, logar: (nivel, evento, campos) => { linhas.push({ nivel, evento, campos }); }, ...o });
  return { t, linhas, andar: (ms: number) => { agora += ms; } };
}

const op = (o: Record<string, unknown> = {}) => ({ tipo: "operacao" as const, ferramenta: "navegador_ler", lugar: "nod", desfecho: "ok", codigo: null, duracao_ms: 10, geracao_antes: 1, geracao: 1, aba_antes: "t1", aba: "t1", target: "t1", turno_id: null, ...o });

describe("telemetria do navegador (anel por bot)", () => {
  it("guarda do mais novo ao mais velho, com o instante do relógio, e resume", () => {
    const { t, andar } = montar();
    t.registrar(BOT, op());
    andar(5);
    t.registrar(BOT, op({ ferramenta: "navegador_clicar", desfecho: "erro", codigo: "tempo_esgotado" }));
    const d = t.diagnostico(BOT);
    expect(d.eventos.map((e) => [e.em, e.tipo === "operacao" ? e.ferramenta : null])).toEqual([[1_005, "navegador_clicar"], [1_000, "navegador_ler"]]);
    expect(d.resumo).toMatchObject({ eventos: 2, prazos: { tempo_esgotado: 1 } });
    expect(t.diagnostico(OUTRO)).toMatchObject({ eventos: [], resumo: { eventos: 0 } });
  });

  it("o anel corta os mais velhos no teto por bot; o teto de bots tira o que ficou mais tempo sem evento", () => {
    const { t } = montar({ eventosMax: 3, botsMax: 2 });
    for (let i = 0; i < 5; i++) t.registrar(BOT, op({ duracao_ms: i }));
    expect(t.diagnostico(BOT).eventos.map((e) => (e.tipo === "operacao" ? e.duracao_ms : -1))).toEqual([4, 3, 2]);
    t.registrar(OUTRO, op());
    t.registrar(BOT, op());
    t.registrar("terceiro", op());
    expect(t.bots()).toBe(2);
    expect(t.diagnostico(OUTRO).eventos).toEqual([]);
    expect(t.diagnostico(BOT).eventos).toHaveLength(3);
  });

  it("a fila só guarda a espera notável e só loga a de 1 s ou mais", () => {
    const { t, linhas } = montar();
    t.registrar(BOT, { tipo: "fila", lugar: "nod", espera_ms: FILA_GUARDA_MS - 1, a_frente: 0 });
    expect(t.diagnostico(BOT).eventos).toEqual([]);
    t.registrar(BOT, { tipo: "fila", lugar: "nod", espera_ms: 0, a_frente: 1 });
    t.registrar(BOT, { tipo: "fila", lugar: "mac", espera_ms: FILA_GUARDA_MS, a_frente: 0 });
    expect(t.diagnostico(BOT).eventos).toHaveLength(2);
    expect(linhas).toEqual([]);
    t.registrar(BOT, { tipo: "fila", lugar: "nod", espera_ms: FILA_LOGA_MS, a_frente: 3 });
    expect(linhas).toEqual([{ nivel: "aviso", evento: "navegador_telemetria", campos: { agente_id: BOT, tipo: "fila", lugar: "nod", espera_ms: FILA_LOGA_MS, a_frente: 3 } }]);
  });

  it("política do log: operação sempre (aviso nos prazos e quedas); geração nunca; reconciliação só com religar ou divergência", () => {
    const { t, linhas } = montar();
    t.registrar(BOT, op());
    t.registrar(BOT, op({ desfecho: "erro", codigo: "efeito_desconhecido" }));
    t.registrar(BOT, op({ desfecho: "erro", codigo: "alvo_invalido" }));
    t.registrar(BOT, { tipo: "geracao", causa: "navegou", geracao: 2, aba: "t1" });
    t.registrar(BOT, { tipo: "reconciliacao", divergencia: "nenhuma", religou: false, abas: 1, duracao_ms: 3, geracao: 2, aba: "t1", target: "t1" });
    t.registrar(BOT, { tipo: "reconciliacao", divergencia: "target_desconhecido", religou: true, abas: 1, duracao_ms: 3, geracao: 3, aba: "t1", target: "t1" });
    t.registrar(BOT, { tipo: "reconciliacao", divergencia: "aba_diferente", religou: true, abas: 2, duracao_ms: 3, geracao: 4, aba: "t2", target: "t2" });
    t.registrar(BOT, { tipo: "reconexao", voltou: true, espera_ms: 100 });
    t.registrar(BOT, { tipo: "reconexao", voltou: false, espera_ms: 100 });
    t.registrar(BOT, { tipo: "recuperacao", acao: "religou", abas: 1 });
    t.registrar(BOT, { tipo: "recuperacao", acao: "chrome_caiu", abas: null });
    t.registrar(BOT, { tipo: "stream", evento: "retomou" });
    t.registrar(BOT, { tipo: "stream", evento: "fonte_falhou" });
    expect(linhas.map((l) => `${l.nivel}:${String(l.campos.tipo)}`)).toEqual([
      "info:operacao", "aviso:operacao", "info:operacao",
      "info:reconciliacao", "aviso:reconciliacao",
      "info:reconexao", "aviso:reconexao",
      "info:recuperacao", "aviso:recuperacao",
      "info:stream", "aviso:stream",
    ]);
    expect(linhas.every((l) => l.evento === "navegador_telemetria" && l.campos.agente_id === BOT && !("em" in l.campos))).toBe(true);
    expect(t.diagnostico(BOT).eventos).toHaveLength(13);
  });

  it("nada do site chega ao log nem ao diagnóstico, e evento inválido é ignorado", () => {
    const { t, linhas } = montar();
    const url = "https://ana:senha@banco.exemplo/conta?token=abc123";
    t.registrar(BOT, op({ ferramenta: url, aba: url, target: url, codigo: url, url, titulo: "Extrato" }));
    t.registrar(BOT, { tipo: "url", url } as never);
    const tudo = JSON.stringify([linhas, t.diagnostico(BOT)]);
    for (const s of ["banco.exemplo", "abc123", "senha", "Extrato"]) expect(tudo).not.toContain(s);
    expect(t.diagnostico(BOT).eventos).toHaveLength(1);
  });

  it("revisão XUM-70: no log de verdade, o evento do stream não troca o nome da linha (navegador_telemetria)", () => {
    const saidas: string[] = [];
    const espiao = vi.spyOn(console, "log").mockImplementation((linha: unknown) => { saidas.push(String(linha)); });
    try {
      const t = criarTelemetriaNavegador();
      t.registrar(BOT, { tipo: "stream", evento: "caiu_sem_heartbeat" });
    } finally {
      espiao.mockRestore();
    }
    const linhas = saidas.map((s) => JSON.parse(s) as Record<string, unknown>);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ nivel: "aviso", evento: "navegador_telemetria", agente_id: BOT, tipo: "stream", evento_stream: "caiu_sem_heartbeat" });
  });

  it("log quebrado não derruba quem registrou", () => {
    const t = criarTelemetriaNavegador({ logar: () => { throw new Error("disco cheio"); } });
    expect(() => t.registrar(BOT, op())).not.toThrow();
  });
});
