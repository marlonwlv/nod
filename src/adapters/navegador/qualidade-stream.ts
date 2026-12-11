import { dimensoesDoJpeg, QUADRO_ALTURA_MAX, QUADRO_LARGURA_MAX, type PerfilDaFonte } from "../../domain/navegador-qualidade.ts";

/**
 * XUM-71: trocar o perfil da imagem ao vivo no daemon do agent-browser, do jeito que o servidor (lugar "nod") e a máquina
 * da pessoa usam. Sem nada do servidor: a máquina importa daqui também.
 *
 * medido em 2026-12-09 (agent-browser 0.43.0):
 * - O `maxFps` é por cliente e muda na hora (`{"type":"config","maxFps":N}` no WebSocket do stream).
 * - JPEG e tamanho são do daemon (AGENT_BROWSER_STREAM_*). Com o stream já conectado, `screencast_start` responde
 *   "Screencast is already active" e `screencast_stop` responde "No screencast active": o screencast é do stream.
 * - Um `screencast_start` explícito ANTES de o stream conectar muda isso: o stream conecta com o perfil do ambiente, mas
 *   `screencast_stop` + `screencast_start {quality, maxWidth, maxHeight}` passam a trocar o perfil no meio (o JPEG muda
 *   no quadro seguinte; o tamanho CSS do `metadata` continua o do viewport).
 * - `set viewport` reinicia o screencast no perfil do ambiente (o perfil escolhido se perde: reaplicar).
 * - Fechado o WebSocket, o screencast explícito segue ligado (`screencasting: true`) e o Chrome segue capturando: quem
 *   preparou manda `screencast_stop` ao fechar.
 */

/** O relay do daemon (`POST /api/command`), como cada lado o tem: true = `success`. */
export type RelayDoDaemon = (comando: Readonly<Record<string, unknown>>) => Promise<boolean>;

/** O perfil do ambiente do motor (`AGENT_BROWSER_STREAM_*`), que o stream usa ao conectar. */
export const PERFIL_DO_AMBIENTE: PerfilDaFonte = { jpeg: 95, maxWidth: QUADRO_LARGURA_MAX, maxHeight: QUADRO_ALTURA_MAX, fps: 10 };

const comecar = (p: PerfilDaFonte) => ({ action: "screencast_start", format: "jpeg", quality: p.jpeg, maxWidth: p.maxWidth, maxHeight: p.maxHeight });

/** Antes de o stream conectar: o screencast explícito que deixa trocar o perfil depois. false = não deu (fica no fixo). */
export async function prepararDaemon(relay: RelayDoDaemon): Promise<boolean> {
  return relay(comecar(PERFIL_DO_AMBIENTE)).catch(() => false);
}

/** Ao fechar a vista que preparou: o screencast explícito não fica capturando para ninguém. */
export async function pararDaemon(relay: RelayDoDaemon): Promise<void> {
  await relay({ action: "screencast_stop" }).catch(() => false);
}

/**
 * Passa a fonte de `anterior` para `novo`. Só o fps mudou: só o `config` (sem stop/start, sem perder quadro). false = o
 * daemon não trocou JPEG e tamanho (não foi preparado, ou o stop/start falhou; nesse caso ele volta ao do ambiente para
 * a vista não apagar).
 */
export async function aplicarNoDaemon(relay: RelayDoDaemon, stream: { enviar(m: Readonly<Record<string, unknown>>): void }, anterior: PerfilDaFonte, novo: PerfilDaFonte): Promise<boolean> {
  if (anterior.fps !== novo.fps) stream.enviar({ type: "config", maxFps: novo.fps });
  if (anterior.jpeg === novo.jpeg && anterior.maxWidth === novo.maxWidth && anterior.maxHeight === novo.maxHeight) return true;
  if (!(await relay({ action: "screencast_stop" }).catch(() => false))) return false;
  if (await relay(comecar(novo)).catch(() => false)) return true;
  await relay(comecar(PERFIL_DO_AMBIENTE)).catch(() => false);
  return false;
}

const inteiro = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** O perfil que o servidor manda à máquina (`{t:"qualidade", perfil}`), conferido: a web e o servidor nunca escolhem comando. */
export function lerPerfilDaFonte(v: unknown): PerfilDaFonte | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  if (!inteiro(p.jpeg, 30, 100) || !inteiro(p.maxWidth, 64, 8192) || !inteiro(p.maxHeight, 64, 8192) || !inteiro(p.fps, 1, 30)) return null;
  return { jpeg: p.jpeg, maxWidth: p.maxWidth, maxHeight: p.maxHeight, fps: p.fps };
}

/** Largura e altura do JPEG de um quadro em base64, lendo só o começo (o SOF vem logo depois das tabelas). */
export function dimensoesDoQuadro(base64: string): { w: number; h: number } | null {
  return dimensoesDoJpeg(new Uint8Array(Buffer.from(base64.slice(0, 4096), "base64")));
}
