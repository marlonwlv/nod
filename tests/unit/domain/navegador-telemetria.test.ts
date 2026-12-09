import { describe, expect, it } from "vitest";
import { abaSegura, desfechoDoResultado, divergenciaDaAba, duracaoDe, ferramentaSegura, normalizarEventoNavegador, resumirTelemetria, targetCurto } from "../../../src/domain/navegador-telemetria.ts";
import type { EventoTelemetriaNavegador } from "../../../src/contracts/navegador-telemetria.ts";

/** XUM-70: a parte pura da telemetria do navegador. O que importa mais: nada do site atravessa o normalizador. */
const T = 1_700_000_000_000;
const SEGREDOS = ["https://ana:senha@banco.exemplo/conta?token=abc123", "Pagar R$ 1.200,00", "#senha", "hunter22", "banco.exemplo"];

describe("normalizarEventoNavegador", () => {
  it("remonta a operação só com os campos do contrato: string do site em qualquer campo não passa", () => {
    const e = normalizarEventoNavegador({
      tipo: "operacao", ferramenta: SEGREDOS[0], lugar: SEGREDOS[1], desfecho: "erro", codigo: SEGREDOS[2], duracao_ms: 1234.6,
      geracao_antes: 3, geracao: 4, aba_antes: SEGREDOS[3], aba: "t2", target: SEGREDOS[4], turno_id: SEGREDOS[0],
      url: SEGREDOS[0], titulo: SEGREDOS[1], detalhe: SEGREDOS[3],
    }, T);
    expect(e).toEqual({ em: T, tipo: "operacao", ferramenta: "outra", lugar: "nod", desfecho: "erro", codigo: "outro", duracao_ms: 1235, geracao_antes: 3, geracao: 4, aba_antes: null, aba: "t2", target: "opaco", turno_id: null });
    for (const s of SEGREDOS) expect(JSON.stringify(e)).not.toContain(s);
  });

  it("aceita os valores conhecidos e limita números (negativo, NaN, gigante)", () => {
    expect(normalizarEventoNavegador({ tipo: "operacao", ferramenta: "navegador_texto", lugar: "mac", desfecho: "ok", codigo: "tempo_esgotado", duracao_ms: -5, geracao_antes: Number.NaN, geracao: 1e12, aba: "t1", target: "ABCDEF0123456789ABCDEF0123456789", turno_id: "00000000-0000-4000-8000-0000000000AA" }, T))
      .toMatchObject({ ferramenta: "navegador_texto", lugar: "mac", desfecho: "ok", codigo: null, duracao_ms: 0, geracao_antes: 0, geracao: 1_000_000, target: "abcdef01", turno_id: "00000000-0000-4000-8000-0000000000aa" });
    expect(normalizarEventoNavegador({ tipo: "fila", lugar: "maquina", espera_ms: 9e9, a_frente: 2.7 }, T)).toEqual({ em: T, tipo: "fila", lugar: "maquina", espera_ms: 600_000, a_frente: 2 });
  });

  it("tipo, causa, divergência, recuperação ou evento do stream desconhecidos não viram evento", () => {
    expect(normalizarEventoNavegador({ tipo: "url", url: SEGREDOS[0] }, T)).toBeNull();
    expect(normalizarEventoNavegador({ tipo: "geracao", causa: "pagina_nova" }, T)).toBeNull();
    expect(normalizarEventoNavegador({ tipo: "reconciliacao", divergencia: "outra" }, T)).toBeNull();
    expect(normalizarEventoNavegador({ tipo: "recuperacao", acao: "reiniciou_servidor" }, T)).toBeNull();
    expect(normalizarEventoNavegador({ tipo: "stream", evento: "x" }, T)).toBeNull();
    expect(normalizarEventoNavegador(null, T)).toBeNull();
    expect(normalizarEventoNavegador("operacao", T)).toBeNull();
  });

  it("cada tipo sai só com as próprias chaves", () => {
    expect(Object.keys(normalizarEventoNavegador({ tipo: "geracao", causa: "navegou", geracao: 2, aba: "t1", url: "x" }, T)!).sort()).toEqual(["aba", "causa", "em", "geracao", "tipo"]);
    expect(normalizarEventoNavegador({ tipo: "reconciliacao", divergencia: "aba_diferente", religou: "sim", abas: 2, duracao_ms: 10, geracao: 5, aba: "t2", target: "t2" }, T))
      .toEqual({ em: T, tipo: "reconciliacao", divergencia: "aba_diferente", religou: false, abas: 2, duracao_ms: 10, geracao: 5, aba: "t2", target: "t2" });
    expect(normalizarEventoNavegador({ tipo: "reconexao", voltou: true, espera_ms: 3000 }, T)).toEqual({ em: T, tipo: "reconexao", voltou: true, espera_ms: 3000 });
    expect(normalizarEventoNavegador({ tipo: "recuperacao", acao: "religou", abas: 3 }, T)).toEqual({ em: T, tipo: "recuperacao", acao: "religou", abas: 3 });
    expect(normalizarEventoNavegador({ tipo: "recuperacao", acao: "chrome_caiu", abas: null }, T)).toEqual({ em: T, tipo: "recuperacao", acao: "chrome_caiu", abas: null });
    // QA XUM-70 (mutante): a recuperação também é remontada; a chave de fora (a URL guardada) não passa.
    expect(normalizarEventoNavegador({ tipo: "recuperacao", acao: "religou", abas: 1, urls: [SEGREDOS[0]] }, T)).toEqual({ em: T, tipo: "recuperacao", acao: "religou", abas: 1 });
    expect(normalizarEventoNavegador({ tipo: "stream", evento: "retomou", seq: 9 }, T)).toEqual({ em: T, tipo: "stream", evento: "retomou" });
  });
});

describe("ids opacos", () => {
  it("aba só no formato t<n>; target vira oito hex, a própria aba ou `opaco`", () => {
    expect([abaSegura("t1"), abaSegura("t0"), abaSegura("https://x"), abaSegura(1)]).toEqual(["t1", null, null, null]);
    expect([targetCurto("A1B2C3D4E5F6"), targetCurto("t3"), targetCurto("chrome-a"), targetCurto(""), targetCurto(null)]).toEqual(["a1b2c3d4", "t3", "opaco", null, null]);
    // QA XUM-70 (mutante): o id tem de ser o valor inteiro; uma URL que contém `t1` ou oito hex não vira id (nem metade dela).
    expect([abaSegura("https://t1.banco.exemplo/"), targetCurto("https://t1.banco.exemplo/"), targetCurto("https://deadbeef.banco.exemplo/")]).toEqual([null, "opaco", "opaco"]);
    expect([ferramentaSegura("navegador_ler"), ferramentaSegura("navegador_texto"), ferramentaSegura("navegador_rodar_script"), ferramentaSegura("rm -rf")]).toEqual(["navegador_ler", "navegador_texto", "navegador_rodar_script", "outra"]);
  });
});

describe("desfechoDoResultado", () => {
  it("negação, aprovação pendente, erro do motor, espera do portão e sucesso", () => {
    expect(desfechoDoResultado({ ok: false, negacao: {} })).toEqual({ desfecho: "negada", codigo: null });
    expect(desfechoDoResultado({ aguardar: "decisao-1" })).toEqual({ desfecho: "aguardando_aprovacao", codigo: null });
    expect(desfechoDoResultado({ ok: true, isError: true, conteudo: JSON.stringify({ erro: "tempo_esgotado", detalhe: SEGREDOS[0] }) })).toEqual({ desfecho: "erro", codigo: "tempo_esgotado" });
    expect(desfechoDoResultado({ ok: true, isError: true, conteudo: JSON.stringify({ erro: "espera", instrucao: "..." }) })).toEqual({ desfecho: "espera", codigo: "espera" });
    expect(desfechoDoResultado({ ok: true, isError: true, conteudo: JSON.stringify({ erro: "frase nova que ninguém conhece" }) })).toEqual({ desfecho: "erro", codigo: "outro" });
    expect(desfechoDoResultado({ ok: true, isError: true, conteudo: "não é json" })).toEqual({ desfecho: "erro", codigo: "outro" });
    expect(desfechoDoResultado({ ok: true, conteudo: JSON.stringify({ estado: "na_fila", instrucao: "..." }) })).toEqual({ desfecho: "espera", codigo: "na_fila" });
    expect(desfechoDoResultado({ ok: true, conteudo: JSON.stringify({ estado: "pessoa_no_controle" }) })).toEqual({ desfecho: "espera", codigo: "pessoa_no_controle" });
    expect(desfechoDoResultado({ ok: true, conteudo: JSON.stringify({ estado: "aguardando_pessoa" }) })).toEqual({ desfecho: "espera", codigo: "aguardando_pessoa" });
  });

  it("sucesso não analisa o conteúdo da página, mesmo que ele traga um `erro` ou um `estado` no meio", () => {
    expect(desfechoDoResultado({ ok: true, conteudo: JSON.stringify({ url: "x", arvore: '{"erro":"tempo_esgotado"} {"estado":"na_fila"}' }) })).toEqual({ desfecho: "ok", codigo: null });
    expect(desfechoDoResultado({ ok: true, conteudo: JSON.stringify({ estado: "carregando" }) })).toEqual({ desfecho: "ok", codigo: null });
    // QA XUM-70 (mutante): só o resultado que COMEÇA pelo `estado` do portão é espera; um `estado` no meio de um sucesso não é lido.
    expect(desfechoDoResultado({ ok: true, conteudo: JSON.stringify({ url: "x", estado: "na_fila" }) })).toEqual({ desfecho: "ok", codigo: null });
  });
});

describe("divergenciaDaAba", () => {
  const t1 = { id: "t1", url: "https://a.test/" };
  const t2 = { id: "t2", url: "https://b.test/" };
  it("cada ramo da reconciliação", () => {
    expect(divergenciaDaAba({ sessao: { abaId: null, targetId: null }, anunciada: null, escolhida: null, urlDoTarget: "" })).toBe("sem_aba");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "t1" }, anunciada: { id: "t3", url: "about:blank" }, escolhida: t1, urlDoTarget: "about:blank" })).toBe("ativa_em_branco");
    expect(divergenciaDaAba({ sessao: { abaId: null, targetId: null }, anunciada: null, escolhida: t1, urlDoTarget: "https://a.test/" })).toBe("ativa_em_branco");
    expect(divergenciaDaAba({ sessao: { abaId: null, targetId: null }, anunciada: t1, escolhida: t1, urlDoTarget: "https://a.test/" })).toBe("target_desconhecido");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "t1" }, anunciada: t2, escolhida: t2, urlDoTarget: "https://b.test/" })).toBe("aba_diferente");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "AAA" }, anunciada: t1, escolhida: { ...t1, targetId: "BBB" }, urlDoTarget: "https://a.test/" })).toBe("target_trocado");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "AAA" }, anunciada: t1, escolhida: { ...t1, targetId: "AAA" }, urlDoTarget: "https://a.test/" })).toBe("nenhuma");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "t1" }, anunciada: t1, escolhida: t1, urlDoTarget: "" })).toBe("target_sem_url");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "t1" }, anunciada: t1, escolhida: t1, urlDoTarget: "about:blank" })).toBe("url_diferente");
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "t1" }, anunciada: t1, escolhida: t1, urlDoTarget: "https://a.test/" })).toBe("nenhuma");
    // QA XUM-70 (mutante): só about:blank, sem página de verdade para escolher no lugar, não é `ativa_em_branco`.
    const branco = { id: "t1", url: "about:blank" };
    expect(divergenciaDaAba({ sessao: { abaId: "t1", targetId: "t1" }, anunciada: branco, escolhida: branco, urlDoTarget: "about:blank" })).toBe("nenhuma");
  });
});

describe("resumirTelemetria", () => {
  const op = (ferramenta: string, desfecho: "ok" | "erro" | "espera", codigo: string | null, duracao_ms: number): EventoTelemetriaNavegador =>
    ({ em: T, tipo: "operacao", ferramenta, lugar: "nod", desfecho, codigo: codigo as never, duracao_ms, geracao_antes: 1, geracao: 1, aba_antes: "t1", aba: "t1", target: "t1", turno_id: null });

  it("p50/p95 pelo posto mais próximo (sempre uma duração que aconteceu)", () => {
    expect(duracaoDe([])).toEqual({ n: 0, p50_ms: 0, p95_ms: 0, max_ms: 0 });
    expect(duracaoDe([30, 10, 20])).toEqual({ n: 3, p50_ms: 20, p95_ms: 30, max_ms: 30 });
    expect(duracaoDe(Array.from({ length: 100 }, (_v, i) => i + 1))).toEqual({ n: 100, p50_ms: 50, p95_ms: 95, max_ms: 100 });
  });

  it("conta desfechos, prazos, divergências inconsistentes, gerações, fila, reconexões, recuperações e stream", () => {
    const eventos: EventoTelemetriaNavegador[] = [
      op("navegador_ler", "ok", null, 100), op("navegador_ler", "ok", null, 300), op("navegador_clicar", "erro", "tempo_esgotado", 30_000),
      op("navegador_clicar", "erro", "efeito_desconhecido", 31_000), op("navegador_abrir", "espera", "na_fila", 2),
      { em: T - 5, tipo: "geracao", causa: "navegou", geracao: 2, aba: "t1" }, { em: T, tipo: "geracao", causa: "observada", geracao: 3, aba: "t2" },
      { em: T, tipo: "reconciliacao", divergencia: "aba_diferente", religou: true, abas: 2, duracao_ms: 40, geracao: 4, aba: "t2", target: "t2" },
      { em: T, tipo: "reconciliacao", divergencia: "target_desconhecido", religou: true, abas: 1, duracao_ms: 40, geracao: 1, aba: "t1", target: "t1" },
      { em: T, tipo: "reconciliacao", divergencia: "nenhuma", religou: false, abas: 1, duracao_ms: 5, geracao: 1, aba: "t1", target: "t1" },
      { em: T, tipo: "fila", lugar: "nod", espera_ms: 1500, a_frente: 2 },
      { em: T, tipo: "reconexao", voltou: true, espera_ms: 4000 }, { em: T, tipo: "reconexao", voltou: false, espera_ms: 30_000 },
      { em: T, tipo: "recuperacao", acao: "religou", abas: 2 }, { em: T, tipo: "recuperacao", acao: "pausou_ocioso", abas: 2 },
      { em: T, tipo: "stream", evento: "retomou" }, { em: T, tipo: "stream", evento: "caiu_sem_heartbeat" },
    ];
    const r = resumirTelemetria(eventos);
    expect(r).toMatchObject({
      eventos: eventos.length, desde: T - 5,
      operacoes: { total: 5, por_desfecho: { ok: 2, erro: 2, espera: 1 }, por_codigo: { tempo_esgotado: 1, efeito_desconhecido: 1, na_fila: 1 } },
      prazos: { tempo_esgotado: 1, efeito_desconhecido: 1 },
      reconciliacoes: { total: 3, religou: 2, inconsistentes: 1, por_divergencia: { aba_diferente: 1, target_desconhecido: 1, nenhuma: 1 } },
      geracoes: { total: 2, por_causa: { navegou: 1, observada: 1 } },
      fila: { esperas: 1, espera: { n: 1, p95_ms: 1500 }, a_frente_max: 2 },
      reconexoes: { total: 2, voltou: 1 },
      recuperacoes: { religou: 1, pausou_ocioso: 1 },
      stream: { retomou: 1, caiu_sem_heartbeat: 1 },
    });
    expect(r.por_ferramenta[0]).toEqual({ ferramenta: "navegador_clicar", n: 2, erros: 2, duracao: { n: 2, p50_ms: 30_000, p95_ms: 31_000, max_ms: 31_000 } });
    expect(r.por_ferramenta.map((f) => f.ferramenta)).toEqual(["navegador_clicar", "navegador_ler", "navegador_abrir"]);
  });

  it("QA XUM-70 (mutante): o target trocado (o Chrome reabriu por baixo) conta como inconsistente; o target ainda não confirmado, não", () => {
    const rec = (divergencia: "target_trocado" | "target_desconhecido"): EventoTelemetriaNavegador => ({ em: T, tipo: "reconciliacao", divergencia, religou: true, abas: 1, duracao_ms: 1, geracao: 2, aba: "t1", target: "bbbb2222" });
    expect(resumirTelemetria([rec("target_trocado"), rec("target_desconhecido")]).reconciliacoes).toEqual({ total: 2, religou: 2, inconsistentes: 1, por_divergencia: { target_trocado: 1, target_desconhecido: 1 } });
  });

  it("vazio não quebra e lista no máximo 12 ferramentas", () => {
    expect(resumirTelemetria([])).toMatchObject({ eventos: 0, desde: null, operacoes: { total: 0 } });
    const muitas = Array.from({ length: 15 }, (_v, i) => op(`f${i}`, "ok", null, 1));
    expect(resumirTelemetria(muitas).por_ferramenta).toHaveLength(12);
  });
});
