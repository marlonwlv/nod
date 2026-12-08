import { describe, expect, it } from "vitest";
import { serializarQuadroBinario, streamIdEmBytes } from "../../../src/adapters/navegador/quadro-binario.ts";
import { NAVEGADOR_STREAM_CABECALHO } from "../../../src/contracts/navegador-stream.ts";
import { lerQuadroBinario } from "../../../web/lib/navegador-stream.ts";

/** XUM-62: o quadro binário v1 da vista ao vivo (cabeçalho de 32 bytes + JPEG): o servidor escreve, a web lê; os dois lados batem. */
const ID = "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

describe("XUM-62: quadro binário v1 do navegador ao vivo", () => {
  it("ida e volta: seq, tamanho, id do stream e o JPEG intactos, sem base64", () => {
    const bytes = serializarQuadroBinario({ streamId: ID, seq: 4_000_000_000, w: 1280, h: 720, jpeg: JPEG })!;
    expect(bytes.byteLength).toBe(NAVEGADOR_STREAM_CABECALHO + JPEG.byteLength);
    expect([...bytes.subarray(0, 8)]).toEqual([0x4e, 0x44, 0x42, 0x52, 1, 1, 0, 32]);
    const q = lerQuadroBinario(bytes.buffer as ArrayBuffer)!;
    expect(q).toMatchObject({ versao: 1, streamId: ID, seq: 4_000_000_000, w: 1280, h: 720 });
    expect([...q.jpeg]).toEqual([...JPEG]);
  });

  it("lê de um Uint8Array com deslocamento (o Buffer do `ws` é uma fatia de um buffer maior)", () => {
    const bytes = serializarQuadroBinario({ streamId: ID, seq: 7, w: 10, h: 20, jpeg: JPEG })!;
    const maior = new Uint8Array(bytes.byteLength + 5);
    maior.set(bytes, 5);
    expect(lerQuadroBinario(maior.subarray(5))).toMatchObject({ seq: 7, w: 10, h: 20, streamId: ID });
  });

  it("recusa o que não é v1: magia, versão, tipo, cabeçalho, tamanho fora da faixa ou sem JPEG", () => {
    const bom = serializarQuadroBinario({ streamId: ID, seq: 1, w: 10, h: 10, jpeg: JPEG })!;
    const com = (i: number, v: number) => { const c = bom.slice(); c[i] = v; return c; };
    expect(lerQuadroBinario(com(0, 0x58))).toBeNull();
    expect(lerQuadroBinario(com(4, 2))).toBeNull();
    expect(lerQuadroBinario(com(5, 9))).toBeNull();
    expect(lerQuadroBinario(com(7, 40))).toBeNull();
    expect(lerQuadroBinario(com(12, 0x30))).toBeNull(); // largura 12298 > 8192
    expect(lerQuadroBinario(bom.subarray(0, NAVEGADOR_STREAM_CABECALHO))).toBeNull();
    expect(lerQuadroBinario(new Uint8Array(3))).toBeNull();
  });

  it("não serializa id fora de uuid, seq fora de 32 bits nem tamanho fora de 1..8192", () => {
    expect(serializarQuadroBinario({ streamId: "abc", seq: 1, w: 1, h: 1, jpeg: JPEG })).toBeNull();
    expect(serializarQuadroBinario({ streamId: ID, seq: 2 ** 32, w: 1, h: 1, jpeg: JPEG })).toBeNull();
    expect(serializarQuadroBinario({ streamId: ID, seq: -1, w: 1, h: 1, jpeg: JPEG })).toBeNull();
    expect(serializarQuadroBinario({ streamId: ID, seq: 1, w: 0, h: 1, jpeg: JPEG })).toBeNull();
    expect(serializarQuadroBinario({ streamId: ID, seq: 1, w: 1, h: 8193, jpeg: JPEG })).toBeNull();
  });

  it("o id vira 16 bytes; fora de uuid, null", () => {
    expect(streamIdEmBytes(ID)).toHaveLength(16);
    expect(streamIdEmBytes("zz")).toBeNull();
  });
});
