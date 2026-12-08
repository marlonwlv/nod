import {
  NAVEGADOR_STREAM_CABECALHO,
  NAVEGADOR_STREAM_LADO_MAX,
  NAVEGADOR_STREAM_MAGIA,
  NAVEGADOR_STREAM_TIPO_QUADRO,
  NAVEGADOR_STREAM_VERSAO,
  type QuadroBinarioNavegador,
} from "../../contracts/navegador-stream.ts";

/** XUM-62: escreve o quadro binário v1 da vista ao vivo (o formato está em src/contracts/navegador-stream.ts). */
const HEX = /^[0-9a-f]{32}$/;

/** O uuid do stream em 16 bytes; null fora de uuid. */
export function streamIdEmBytes(id: string): Uint8Array | null {
  const limpo = id.replaceAll("-", "").toLowerCase();
  if (!HEX.test(limpo)) return null;
  const r = new Uint8Array(16);
  for (let i = 0; i < r.length; i++) r[i] = Number.parseInt(limpo.slice(i * 2, i * 2 + 2), 16);
  return r;
}

/** Cabeçalho de 32 bytes + JPEG; null para id fora de uuid, seq fora de 32 bits ou tamanho fora de 1..8192. */
export function serializarQuadroBinario(p: Omit<QuadroBinarioNavegador, "versao">): Uint8Array | null {
  const id = streamIdEmBytes(p.streamId);
  const lado = (n: number) => Number.isInteger(n) && n >= 1 && n <= NAVEGADOR_STREAM_LADO_MAX;
  if (!id || !Number.isInteger(p.seq) || p.seq < 0 || p.seq > 0xffff_ffff || !lado(p.w) || !lado(p.h)) return null;
  const r = new Uint8Array(NAVEGADOR_STREAM_CABECALHO + p.jpeg.byteLength);
  r.set(NAVEGADOR_STREAM_MAGIA, 0);
  r[4] = NAVEGADOR_STREAM_VERSAO;
  r[5] = NAVEGADOR_STREAM_TIPO_QUADRO;
  r[6] = 0;
  r[7] = NAVEGADOR_STREAM_CABECALHO;
  const v = new DataView(r.buffer);
  v.setUint32(8, p.seq);
  v.setUint16(12, p.w);
  v.setUint16(14, p.h);
  r.set(id, 16);
  r.set(p.jpeg, NAVEGADOR_STREAM_CABECALHO);
  return r;
}
