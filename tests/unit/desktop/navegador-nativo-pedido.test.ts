import { describe, expect, it } from "vitest";
import { lerPedidoVistaNativa } from "../../../desktop/navegador-nativo-relay.ts";

/** ADR-209: o pedido da página ao processo principal é conferido campo a campo (a página é remota; o app não confia). */
const ID = "3f0c2a52-6f0e-4d53-9d0e-0f1d2c3b4a59";
const ret = { x: 10, y: 20, w: 640, h: 400 };

describe("lerPedidoVistaNativa", () => {
  it("aceita o pedido inteiro e o de guardar", () => {
    expect(lerPedidoVistaNativa({ agenteId: ID, retangulo: ret, controle: true })).toEqual({ agenteId: ID, retangulo: ret, controle: true, destaque: null });
    expect(lerPedidoVistaNativa({ agenteId: ID, retangulo: null, controle: false })).toEqual({ agenteId: ID, retangulo: null, controle: false, destaque: null });
    expect(lerPedidoVistaNativa({ agenteId: ID, retangulo: ret, controle: false, destaque: { tipo: "aprovacao", caixa: { x: 1, y: 2, w: 30, h: 10 } } })?.destaque).toEqual({ tipo: "aprovacao", caixa: { x: 1, y: 2, w: 30, h: 10 } });
  });

  it("recusa id que não é UUID, número torto, lado pequeno ou enorme e destaque estranho", () => {
    const ruins: unknown[] = [
      null, "x", { agenteId: "../x", retangulo: ret, controle: true }, { agenteId: ID, retangulo: ret },
      { agenteId: ID, retangulo: { ...ret, w: 79 }, controle: true }, { agenteId: ID, retangulo: { ...ret, h: Number.NaN }, controle: true },
      { agenteId: ID, retangulo: { ...ret, x: 1e9 }, controle: true }, { agenteId: ID, retangulo: { ...ret, w: "640" }, controle: true },
      { agenteId: ID, retangulo: "tudo", controle: true }, { agenteId: ID, retangulo: ret, controle: true, destaque: { tipo: "outro", caixa: ret } },
      { agenteId: ID, retangulo: ret, controle: true, destaque: { tipo: "passo", caixa: { x: 0, y: 0, w: 0, h: 10 } } },
    ];
    for (const r of ruins) expect(lerPedidoVistaNativa(r), JSON.stringify(r)).toBeNull();
  });

  it("não carrega campo a mais para o processo principal", () => {
    const lido = lerPedidoVistaNativa({ agenteId: ID, retangulo: { ...ret, extra: 1 }, controle: false, url: "file:///x" });
    expect(lido).toEqual({ agenteId: ID, retangulo: ret, controle: false, destaque: null });
  });
});
