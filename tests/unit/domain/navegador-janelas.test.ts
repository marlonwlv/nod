import { describe, expect, it } from "vitest";
import { ehJanelaDoSite, escolherAlvo, guardavelNaPausa, JANELA_EM_BRANCO_MS, janelaEmBrancoTransitoria, observarJanelas, registroVazio, temJanelaDoSite, voltaFeita, type AbaObservada } from "../../../src/domain/navegador-janelas.ts";

const aba = (id: string, url: string, ativa = false): AbaObservada => ({ id, url, ativa });
const ORIGEM = "https://loja.com.br/entrar";
const OAUTH = "https://accounts.google.com/o/oauth2/auth?client_id=x";

/** O registro depois de ver só a aba de origem (a linha de base). */
const base = () => observarJanelas(registroVazio(), [aba("t1", ORIGEM, true)], null, 0).registro;

describe("XUM-65: janelas novas do site", () => {
  it("a primeira observação só aprende as abas (as reabertas da pausa não são janelas novas)", () => {
    const o = observarJanelas(registroVazio(), [aba("t1", ORIGEM, true), aba("t2", "https://b.com")], null, 0);
    expect(o.abertas).toEqual([]);
    expect([...o.registro.vistas!]).toEqual(["t1", "t2"]);
  });

  it("aba que não estava antes é janela nova, aberta pela aba em que o bot estava", () => {
    const o = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", "about:blank", true)], "t1", 1_000);
    expect(o.abertas).toEqual([{ id: "t2", abertaPor: "t1", desde: 1_000, origem: "pagina" }]);
    expect(ehJanelaDoSite(o.registro, "t2")).toBe(true);
  });

  it("a aba aberta pelo nod (abaNova, nova_aba) é registrada como do nod, não do site", () => {
    const o = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", "https://b.com", true)], "t1", 1_000, "nod");
    expect(o.abertas[0]?.origem).toBe("nod");
    expect(ehJanelaDoSite(o.registro, "t2")).toBe(false);
    // Regression: QA-XUM65-1 — só a janela do site faz o portão conferir as abas antes de cada passo.
    expect(temJanelaDoSite(o.registro)).toBe(false);
    const doSite = observarJanelas(o.registro, [aba("t1", ORIGEM), aba("t2", "https://b.com"), aba("t3", "about:blank", true)], "t2", 2_000).registro;
    expect(temJanelaDoSite(doSite)).toBe(true);
    expect(temJanelaDoSite(observarJanelas(doSite, [aba("t1", ORIGEM), aba("t2", "https://b.com", true)], "t3", 3_000).registro)).toBe(false);
  });

  it("a mesma janela não é aberta duas vezes", () => {
    const r1 = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", "about:blank", true)], "t1", 1_000).registro;
    const o2 = observarJanelas(r1, [aba("t1", ORIGEM), aba("t2", OAUTH, true)], "t2", 2_000);
    expect(o2.abertas).toEqual([]);
    expect(o2.registro.janelas.get("t2")?.desde).toBe(1_000);
  });

  it("origem desconhecida (o alvo de antes não era aba vista) fica null", () => {
    const o = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", "about:blank", true)], "t9", 1_000);
    expect(o.abertas[0]?.abertaPor).toBeNull();
  });
});

describe("XUM-65: about:blank transitório", () => {
  const comPopup = () => observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", "about:blank", true)], "t1", 1_000).registro;

  it("o popup em about:blank continua sendo o alvo (antes: voltava para a aba de origem e o login ficava escondido)", () => {
    const abas = [aba("t1", ORIGEM), aba("t2", "about:blank", true)];
    expect(escolherAlvo(comPopup(), abas, 1_500)?.id).toBe("t2");
    expect(janelaEmBrancoTransitoria(comPopup(), abas[1], 1_500)).toBe(true);
  });

  it("depois do prazo, o popup que nunca carregou cai na regra antiga (a primeira página http)", () => {
    const abas = [aba("t1", ORIGEM), aba("t2", "about:blank", true)];
    expect(escolherAlvo(comPopup(), abas, 1_000 + JANELA_EM_BRANCO_MS)?.id).toBe("t1");
  });

  it("about:blank que não é janela nova (Chrome reaberto) continua cedendo à página http", () => {
    const r = observarJanelas(registroVazio(), [aba("t1", "about:blank", true), aba("t2", ORIGEM)], null, 0).registro;
    expect(escolherAlvo(r, [aba("t1", "about:blank", true), aba("t2", ORIGEM)], 10)?.id).toBe("t2");
  });

  it("sem aba ativa nem página http, fica a ativa (ou nada)", () => {
    expect(escolherAlvo(registroVazio(), [aba("t1", "about:blank", true)], 0)?.id).toBe("t1");
    expect(escolherAlvo(registroVazio(), [], 0)).toBeUndefined();
  });

  it("a ativa com página de verdade sempre vence", () => {
    expect(escolherAlvo(comPopup(), [aba("t1", ORIGEM), aba("t2", OAUTH, true)], 1_500)?.id).toBe("t2");
  });
});

describe("XUM-65: a janela fecha e o alvo volta à aba de origem", () => {
  it("a janela-alvo fechou: o alvo volta à aba que a abriu, mesmo que o agent-browser ative outra", () => {
    const r1 = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", "https://outra.com")], "t1", 0).registro;
    const r2 = observarJanelas(r1, [aba("t1", ORIGEM), aba("t2", "https://outra.com"), aba("t3", OAUTH, true)], "t1", 1_000).registro;
    const o = observarJanelas(r2, [aba("t1", ORIGEM), aba("t2", "https://outra.com", true)], "t3", 2_000);
    expect(o.fechadas.map((j) => j.id)).toEqual(["t3"]);
    expect(o.registro.voltarPara).toBe("t1");
    expect(escolherAlvo(o.registro, [aba("t1", ORIGEM), aba("t2", "https://outra.com", true)], 2_000)?.id).toBe("t1");
    expect(voltaFeita(o.registro).voltarPara).toBeNull();
  });

  it("fechar uma janela de fundo não mexe no alvo", () => {
    const r = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", OAUTH, true)], "t1", 1_000).registro;
    const o = observarJanelas(r, [aba("t1", ORIGEM, true)], "t1", 2_000);
    expect(o.fechadas.map((j) => j.id)).toEqual(["t2"]);
    expect(o.registro.voltarPara).toBeNull();
  });

  it("a aba de origem também fechou: não há para onde voltar", () => {
    const r = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", OAUTH, true)], "t1", 1_000).registro;
    const o = observarJanelas(r, [aba("t5", "https://x.com", true)], "t2", 2_000);
    expect(o.registro.voltarPara).toBeNull();
  });

  it("revisão: a janela-alvo fecha e o site abre outra na mesma observação (consentimento seguinte, 3DS): a nova vence a volta", () => {
    const r = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", OAUTH, true)], "t1", 1_000).registro;
    const abas = [aba("t1", ORIGEM), aba("t3", "about:blank", true)];
    const o = observarJanelas(r, abas, "t2", 2_000);
    expect(o.fechadas.map((j) => j.id)).toEqual(["t2"]);
    expect(o.abertas.map((j) => j.id)).toEqual(["t3"]);
    expect(o.registro.voltarPara).toBeNull();
    expect(escolherAlvo(o.registro, abas, 2_500)?.id).toBe("t3");
  });

  it("revisão: a URL com credencial do OAuth (code, state, token no fragmento) não volta na retomada; a busca comum volta", () => {
    expect(guardavelNaPausa("https://accounts.google.com/o/oauth2/auth?client_id=x&state=abc")).toBe(false);
    expect(guardavelNaPausa("https://loja.com.br/auth/callback?code=xyz")).toBe(false);
    expect(guardavelNaPausa("https://loja.com.br/#access_token=xyz")).toBe(false);
    expect(guardavelNaPausa("https://loja.com.br/busca?q=sapato&page=2")).toBe(true);
    expect(guardavelNaPausa("https://loja.com.br/entrar")).toBe(true);
  });

  it("a volta pendente some quando a aba de origem fecha antes de ser usada", () => {
    const r = observarJanelas(base(), [aba("t1", ORIGEM), aba("t2", OAUTH, true)], "t1", 1_000).registro;
    const fechou = observarJanelas(r, [aba("t1", ORIGEM, true), aba("t4", "https://y.com")], "t2", 2_000).registro;
    expect(fechou.voltarPara).toBe("t1");
    expect(observarJanelas(fechou, [aba("t4", "https://y.com", true)], "t1", 3_000).registro.voltarPara).toBeNull();
  });
});
