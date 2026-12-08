import type {
  NAVEGADOR_STREAM_CABECALHO as Cabecalho,
  NAVEGADOR_STREAM_LADO_MAX as LadoMax,
  NAVEGADOR_STREAM_MAGIA as Magia,
  NAVEGADOR_STREAM_TIPO_QUADRO as TipoQuadro,
  NAVEGADOR_STREAM_VERSAO as Versao,
  QuadroBinarioNavegador,
} from "../../src/contracts/navegador-stream.ts";

/**
 * XUM-62: o quadro binário v1 da vista ao vivo, do lado da web (quem lê). As constantes repetem as de
 * src/contracts/navegador-stream.ts com o TIPO de lá (a web só faz `import type` de src/, ADR-018): qualquer mudança
 * lá deixa de compilar aqui em vez de divergir em silêncio.
 */
const VERSAO: typeof Versao = 1;
const CABECALHO: typeof Cabecalho = 32;
const TIPO_QUADRO: typeof TipoQuadro = 1;
const MAGIA: typeof Magia = [0x4e, 0x44, 0x42, 0x52];
const LADO_MAX: typeof LadoMax = 8192;

function idDosBytes(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** O quadro, ou null para o que não é v1 (magia, versão, tipo, cabeçalho, tamanho fora de 1..8192 ou sem JPEG). */
export function lerQuadroBinario(dados: ArrayBuffer | Uint8Array): QuadroBinarioNavegador | null {
  const r = dados instanceof Uint8Array ? dados : new Uint8Array(dados);
  if (r.byteLength <= CABECALHO || MAGIA.some((b, i) => r[i] !== b) || r[4] !== VERSAO || r[5] !== TIPO_QUADRO || r[7] !== CABECALHO) return null;
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const w = v.getUint16(12);
  const h = v.getUint16(14);
  if (w < 1 || w > LADO_MAX || h < 1 || h > LADO_MAX) return null;
  return { versao: VERSAO, seq: v.getUint32(8), w, h, streamId: idDosBytes(r.subarray(16, 32)), jpeg: r.subarray(CABECALHO) };
}
