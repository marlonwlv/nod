import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * XUM-9 (follow-up): o noVNC que não baixou (o deploy apagou o pedaço com o nome antigo) avisa quem registrou a recarga
 * por versão nova, em vez de só devolver null e a tela cheia tentar para sempre contra o mesmo 404.
 */
vi.mock("@novnc/novnc", () => {
  throw new TypeError("Failed to fetch dynamically imported module: https://nod.exemplo/assets/rfb-velho.js");
});

const { abrirVivoNoVnc, aoFalharImportDoVivo } = await import("../../../web/lib/tela-vivo.ts");

const pedido = () => ({ alvo: {} as HTMLElement, url: "wss://x/vivo", soVer: true, aoLigar: () => {}, aoCair: () => {} });

describe("tela ao vivo que não baixou (XUM-9)", () => {
  afterEach(() => aoFalharImportDoVivo(null));

  it("a falha do import chega a quem registrou a recarga, e a tela cheia recebe null como antes", async () => {
    const recarga = vi.fn();
    aoFalharImportDoVivo(recarga);
    await expect(abrirVivoNoVnc(pedido())).resolves.toBeNull();
    expect(recarga).toHaveBeenCalledTimes(1);
  });

  it("sem registro, segue como antes: null, sem lançar", async () => {
    await expect(abrirVivoNoVnc(pedido())).resolves.toBeNull();
  });
});
