/**
 * Protocolo binário da imagem ao vivo do navegador. O controle continua em JSON: assim a imagem não paga o custo de
 * base64 e clientes antigos continuam entendendo `vista`/`fim` durante a transição.
 *
 * Cabeçalho v1 (32 bytes, big endian): `NDBR`, versão, tipo, flags, tamanho do cabeçalho, seq, largura, altura e o id
 * de 16 bytes do stream. O restante é o JPEG. Versão e tamanho explícitos permitem acrescentar campos sem adivinhar o
 * formato pelo conteúdo.
 *
 * Contrato só de tipos e constantes (EMENDA 26): quem escreve é src/adapters/navegador/quadro-binario.ts e quem lê é
 * web/lib/navegador-stream.ts (a web só faz `import type` de src/), com as constantes repetidas sob o TIPO destas.
 */
import type { QuadroAoVivoNavegador } from "./navegador-do-bot.ts";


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

/** O que vai do servidor à web no canal ao vivo, em JSON: o de sempre mais o controle do v1. */
export type MensagemVivoNavegador =
  | QuadroAoVivoNavegador
  | { t: "stream"; v: 1; streamId: string; seq: number; resumed: boolean }
  | { t: "heartbeat"; v: 1; em: number };

/** Controle do protocolo v1, web → servidor. ACK também prova vida; `resume` pede só o quadro mais novo que falta. */
export type ControleStreamNavegador =
  | { t: "resume"; v: 1; streamId: string | null; seq: number }
  | { t: "ack"; v: 1; streamId: string; seq: number }
  | { t: "heartbeat"; v: 1; em: number };
