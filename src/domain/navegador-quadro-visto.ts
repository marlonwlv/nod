/**
 * XUM-63: a entrada da pessoa vale para o quadro que ela viu. A web manda, junto de cada clique, rolagem e tecla, o
 * `{streamId, seq}` do quadro que estava na tela (o `<img>` que carregou, não o que chegou); o servidor confere aqui,
 * na hora de executar, se aquela tela ainda é a de agora. Puro.
 *
 * Velha é a tela de outro stream (o servidor reiniciou), a que nunca foi mandada a este espectador, a de outra vista
 * (lugar, Chrome ou aba ativa: a chave do quadro guardado do XUM-62) ou a que um quadro mais novo substituiu há mais de
 * TOLERANCIA_QUADRO_VISTO_MS. A tolerância existe porque página animada (cursor piscando, vídeo, spinner) troca de
 * quadro o tempo todo e o quadro na tela está sempre uma ida da rede atrás: sem ela, nada se clica numa página que mexe.
 */
import type { MotivoEntradaRecusada, QuadroVisto } from "../contracts/navegador-stream.ts";

/**
 * definido em 2026-12-08 (XUM-63): 1,5 s. O benchmark XUM-51 (T3, PreviewFrameWindow) dá o quadro por velho em 2 s;
 * aqui um pouco menos, porque o quadro em voo é um só (o ACK do XUM-62) e a defasagem normal é a ida da rede mais 100 ms.
 */
export const TOLERANCIA_QUADRO_VISTO_MS = 1_500;
/** definido em 2026-12-08 (XUM-63): quadros lembrados por bot; a 10 por segundo, 6 s, bem além da tolerância. */
export const QUADROS_LEMBRADOS = 64;

/** Um quadro que chegou da fonte: o seq, a chave da vista de então e quando chegou. */
export type QuadroRegistrado = { seq: number; chave: string; em: number };

export const MOTIVOS_TELA_VELHA = ["sem_quadro", "outro_stream", "nao_exibido", "outra_tela", "tela_mudou"] as const satisfies readonly MotivoEntradaRecusada[];
export type MotivoTelaVelha = (typeof MOTIVOS_TELA_VELHA)[number];
// O contrato não tem motivo que falte aqui (e o `satisfies` acima, nenhum a mais).
const _todos: readonly MotivoTelaVelha[] = [] as MotivoEntradaRecusada[];
void _todos;

const inteiro = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** O `quadro` que veio na entrada; null fora do formato (conta como sem quadro). */
export function lerQuadroVisto(cru: unknown): QuadroVisto | null {
  if (typeof cru !== "object" || cru === null || Array.isArray(cru)) return null;
  const q = cru as Record<string, unknown>;
  if (typeof q.streamId !== "string" || q.streamId.length > 64 || !inteiro(q.seq, 1, 0xffff_ffff)) return null;
  return { streamId: q.streamId, seq: q.seq };
}

/** Guarda o quadro que chegou, mantendo só os QUADROS_LEMBRADOS mais novos (muda a lista). */
export function lembrarQuadro(quadros: QuadroRegistrado[], q: QuadroRegistrado): void {
  quadros.push(q);
  if (quadros.length > QUADROS_LEMBRADOS) quadros.splice(0, quadros.length - QUADROS_LEMBRADOS);
}

export type ConferenciaQuadroVisto = {
  visto: QuadroVisto | null;
  /** O stream de agora e o último seq mandado a este espectador. */
  streamId: string;
  enviadoSeq: number;
  /** Os quadros lembrados, na ordem em que chegaram. */
  quadros: readonly QuadroRegistrado[];
  /** A chave da vista de agora (a mesma `chaveDaVista` do quadro guardado). */
  chaveAgora: string;
  agora: number;
  /**
   * Quando a entrada chegou ao servidor (r414/QA-347). A tolerância conta daqui, não da vez na fila: o que mudou a tela
   * enquanto a entrada esperava foram as entradas da própria pessoa à frente dela (Backspace segurado, digitação rápida).
   * A troca de lugar, Chrome ou aba continua conferida na hora de executar (`chaveAgora`).
   */
  chegouEm?: number;
  toleranciaMs?: number;
};

/** null = a tela que a pessoa viu ainda vale; senão, por que não. */
export function conferirQuadroVisto(c: ConferenciaQuadroVisto): MotivoTelaVelha | null {
  const v = c.visto;
  if (!v) return "sem_quadro";
  if (v.streamId !== c.streamId) return "outro_stream";
  if (v.seq > c.enviadoSeq) return "nao_exibido";
  const i = c.quadros.findIndex((q) => q.seq === v.seq);
  // Fora da lista: mais de QUADROS_LEMBRADOS quadros chegaram depois dele.
  if (i < 0) return "tela_mudou";
  if (c.quadros[i]!.chave !== c.chaveAgora) return "outra_tela";
  const seguinte = c.quadros[i + 1];
  if (seguinte && (c.chegouEm ?? c.agora) - seguinte.em > (c.toleranciaMs ?? TOLERANCIA_QUADRO_VISTO_MS)) return "tela_mudou";
  return null;
}
