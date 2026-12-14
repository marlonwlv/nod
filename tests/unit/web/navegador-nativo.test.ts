import { describe, expect, it } from "vitest";
import type { VistaNavegador } from "../../../src/contracts/navegador-do-bot.ts";
import type { EventoVistaNativa, PonteNavegadorNativo } from "../../../src/contracts/navegador-nativo.ts";
import { areaCoberta, assinarNavegadorNativo, destaqueDaVista, pedidoDaVista, pontosDeAmostra, retanguloDoSite, vistaMostraOSite } from "../../../web/lib/navegador-nativo.ts";

/** ADR-209: quando o site de verdade aparece na vista do navegador (no app), em que retângulo, e quando ele sai. */
const vista = (x: Partial<VistaNavegador> = {}): VistaNavegador => ({
  agenteId: "a1", estado: "ao_vivo", controle: "bot", lugar: { tipo: "mac", nome: "Mac" }, abas: [], aviso: null, passo: null, pedido: null, gravacao: null, descarte: null,
  segredoNaPagina: false, ofertaGuardar: null, atividadeEm: 1_000, erro: null, viewport: { w: 1280, h: 800 }, ...x,
});

describe("quando o site de verdade aparece", () => {
  it("só com o navegador no computador da pessoa, ligado e sem segredo na página", () => {
    expect(vistaMostraOSite(vista())).toBe(true);
    expect(vistaMostraOSite(vista({ estado: "rede_fraca" }))).toBe(true);
    expect(vistaMostraOSite(null)).toBe(false);
    expect(vistaMostraOSite(vista({ lugar: { tipo: "nod" } }))).toBe(false);
    expect(vistaMostraOSite(vista({ lugar: { tipo: "maquina", maquinaId: "m", nome: "VM" } }))).toBe(false);
    expect(vistaMostraOSite(vista({ segredoNaPagina: true }))).toBe(false);
    for (const estado of ["desligado", "pausa", "ligando", "erro", "conectando"] as const) expect(vistaMostraOSite(vista({ estado })), estado).toBe(false);
  });

  it("terminou mostra a imagem esmaecida até a pessoa assumir", () => {
    expect(vistaMostraOSite(vista({ estado: "terminou" }))).toBe(false);
    expect(vistaMostraOSite(vista({ estado: "terminou", controle: "pessoa" }))).toBe(true);
  });
});

describe("o retângulo e o que está por cima", () => {
  it("a view ocupa a área da imagem: encostada em cima, centrada, em px inteiros da página", () => {
    expect(retanguloDoSite({ x: 300.4, y: 120.6, w: 800, h: 500 }, { w: 800, h: 500 })).toEqual({ x: 300, y: 121, w: 800, h: 500 });
    // Palco mais largo que o viewport do bot: sobra dos lados, como na imagem.
    expect(retanguloDoSite({ x: 0, y: 0, w: 1000, h: 500 }, { w: 800, h: 500 })).toEqual({ x: 100, y: 0, w: 800, h: 500 });
    expect(retanguloDoSite({ x: 0, y: 0, w: 60, h: 500 }, { w: 800, h: 500 })).toBeNull();
  });

  it("nove pontos, todos dentro do retângulo", () => {
    const r = { x: 100, y: 50, w: 400, h: 300 };
    const pontos = pontosDeAmostra(r);
    expect(pontos).toHaveLength(9);
    for (const p of pontos) { expect(p.x).toBeGreaterThan(r.x); expect(p.x).toBeLessThan(r.x + r.w); expect(p.y).toBeGreaterThan(r.y); expect(p.y).toBeLessThan(r.y + r.h); }
  });

  it("um menu por cima de um canto, ou a vista rolada para fora, já conta como coberta", () => {
    const r = { x: 0, y: 0, w: 400, h: 300 };
    const dentro = { nome: "filho" };
    const palco = { contains: (n: unknown) => n === dentro };
    expect(areaCoberta(r, palco, () => dentro)).toBe(false);
    expect(areaCoberta(r, palco, (x, y) => (x > 300 && y > 200 ? { nome: "menu" } : dentro))).toBe(true);
    expect(areaCoberta(r, palco, (_x, y) => (y > 200 ? null : dentro))).toBe(true);
  });
});

describe("o pedido que vai ao app", () => {
  const ret = { x: 10, y: 20, w: 640, h: 400 };
  it("mostra com a vista visível e livre; guarda em qualquer outro caso", () => {
    expect(pedidoDaVista({ agenteId: "a1", visivel: true, vista: vista(), retangulo: ret, coberta: false })).toEqual({ agenteId: "a1", retangulo: ret, controle: false, destaque: null });
    for (const e of [{ visivel: false }, { coberta: true }, { retangulo: null }, { vista: vista({ lugar: { tipo: "nod" } }) }]) {
      expect(pedidoDaVista({ agenteId: "a1", visivel: true, vista: vista({ controle: "pessoa" }), retangulo: ret, coberta: false, ...e })).toEqual({ agenteId: "a1", retangulo: null, controle: false, destaque: null });
    }
  });

  it("o controle da pessoa e o destaque acompanham a vista", () => {
    expect(pedidoDaVista({ agenteId: "a1", visivel: true, vista: vista({ controle: "pessoa" }), retangulo: ret, coberta: false }).controle).toBe(true);
    expect(pedidoDaVista({ agenteId: "a1", visivel: true, vista: vista({ controle: "precisa_de_voce" }), retangulo: ret, coberta: false }).controle).toBe(false);
    const caixa = { x: 5, y: 6, w: 70, h: 30 };
    expect(destaqueDaVista(vista({ passo: { tipo: "clicar", frase: "", caixa, em: 1 } }))).toEqual({ tipo: "passo", caixa });
    expect(destaqueDaVista(vista({ passo: { tipo: "ler", frase: "", caixa, em: 1 } }))).toBeNull();
    expect(destaqueDaVista(vista({ controle: "pessoa", passo: { tipo: "clicar", frase: "", caixa, em: 1 } }))).toBeNull();
    const aprovacao = { tipo: "aprovacao" as const, decisaoId: "d1", pergunta: "Pagar?", botao: "pagar", classe: "pagar" as const, touchId: true, avisoTouchId: null, caixa, lembrar: null };
    expect(destaqueDaVista(vista({ pedido: aprovacao, passo: { tipo: "clicar", frase: "", caixa: { x: 0, y: 0, w: 1, h: 1 }, em: 1 } }))).toEqual({ tipo: "aprovacao", caixa });
  });
});

describe("os avisos da view", () => {
  it("uma ponte, várias vistas: cada uma recebe só o do seu bot, e o desfazer para de entregar", () => {
    let entregar: (e: EventoVistaNativa) => void = () => undefined;
    let registros = 0;
    const ponte: PonteNavegadorNativo = { aoNavegadorNativo: (fn) => { registros++; entregar = fn; } };
    const a: string[] = [];
    const b: string[] = [];
    const soltarA = assinarNavegadorNativo(ponte, "a1", (e) => a.push(e.tipo));
    assinarNavegadorNativo(ponte, "a1", (e) => a.push(`2:${e.tipo}`));
    assinarNavegadorNativo(ponte, "b1", (e) => b.push(e.tipo));
    expect(registros).toBe(1);
    entregar({ agenteId: "a1", tipo: "devolver" });
    entregar({ agenteId: "b1", tipo: "mudou" });
    soltarA();
    entregar({ agenteId: "a1", tipo: "toque", x: 1, y: 2 });
    expect(a).toEqual(["devolver", "2:devolver", "2:toque"]);
    expect(b).toEqual(["mudou"]);
    expect(assinarNavegadorNativo({}, "a1", () => undefined)()).toBeUndefined();
  });
});
