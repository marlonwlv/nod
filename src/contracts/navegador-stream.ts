/**
 * Protocolo binário da imagem ao vivo do navegador. O controle continua em JSON: assim a imagem não paga o custo de
 * base64 e clientes antigos continuam entendendo `vista`/`fim` durante a transição.
 *
 * Cabeçalho v1 (32 bytes, big endian): `NDBR`, versão, tipo, flags, tamanho do cabeçalho, seq, largura, altura e o id
 * de 16 bytes do stream. O restante é o JPEG. Versão e tamanho explícitos permitem acrescentar campos sem adivinhar o
 * formato pelo conteúdo.
 *
 * Aqui mora o lado do servidor (quem escreve). A web só faz `import type` de src/: quem lê é web/lib/navegador-stream.ts,
 * com as constantes repetidas sob o TIPO destas (mudou aqui, deixa de compilar lá).
 */

export const NAVEGADOR_STREAM_VERSAO = 1 as const;
export const NAVEGADOR_STREAM_CABECALHO = 32 as const;
export const NAVEGADOR_STREAM_TIPO_QUADRO = 1 as const;
/** `NDBR`: os 4 primeiros bytes de todo quadro. */
export const NAVEGADOR_STREAM_MAGIA = [0x4e, 0x44, 0x42, 0x52] as const;
/** Largura e altura aceitas (as mesmas do viewport). */
export const NAVEGADOR_STREAM_LADO_MAX = 8192 as const;

export type QuadroBinarioNavegador = {
  versao: typeof NAVEGADOR_STREAM_VERSAO;
  streamId: string;
  seq: number;
  w: number;
  h: number;
  jpeg: Uint8Array;
};

const HEX = /^[0-9a-f]{32}$/;

export function streamIdEmBytes(id: string): Uint8Array | null {
  const limpo = id.replaceAll("-", "").toLowerCase();
  if (!HEX.test(limpo)) return null;
  const r = new Uint8Array(16);
  for (let i = 0; i < r.length; i++) r[i] = Number.parseInt(limpo.slice(i * 2, i * 2 + 2), 16);
  return r;
}

export function serializarQuadroBinario(p: Omit<QuadroBinarioNavegador, "versao">): Uint8Array | null {
  const id = streamIdEmBytes(p.streamId);
  if (!id || !Number.isInteger(p.seq) || p.seq < 0 || p.seq > 0xffff_ffff || !Number.isInteger(p.w) || p.w < 1 || p.w > NAVEGADOR_STREAM_LADO_MAX || !Number.isInteger(p.h) || p.h < 1 || p.h > NAVEGADOR_STREAM_LADO_MAX) return null;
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
