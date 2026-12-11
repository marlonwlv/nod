/**
 * XUM-71: a qualidade adaptativa da imagem ao vivo do navegador do bot (benchmark XUM-51, épico P2). Puro.
 *
 * Problema medido em 2026-12-09 (agent-browser 0.43.0, página de texto 1280×800): o quadro a JPEG 95 tem ~371 KB; a 10
 * quadros por segundo são ~30 Mbps. Num link de celular a imagem atrasava segundos e a pessoa clicava no passado.
 *
 * A escada abaixo troca fps, JPEG e DPR (pixels do quadro por pixel CSS) conforme o RTT e a vazão de cada espectador,
 * medidos no próprio protocolo v1 (XUM-62): o RTT pelo eco de uma sonda (`heartbeat` mandado logo depois de um ACK,
 * sem quadro no caminho), o menor dos últimos RTT_JANELA_MS, e a vazão pelo atraso do ACK de cada quadro menos esse RTT.
 * O mínimo e não a média: a demora da web para responder (aparelho ocupado) só infla o eco, e um RTT inflado faria a
 * vazão parecer maior do que é (prova no app real, 2026-12-09: eco de 300 ms num link de 40 ms subiu o perfil ao nítido). Cai rápido (um segundo depois da
 * última troca) e sobe devagar (um degrau, depois de SUBIR_MS com folga), para não ficar trocando.
 *
 * Legibilidade: o quadro nunca fica mais estreito que min(viewport, LARGURA_LEGIVEL) nem abaixo de JPEG 45; com a pessoa
 * no controle o fps não cai abaixo de FPS_COM_CONTROLE (a mão sente o atraso antes do olho). Página parada por QUIETO_MS
 * volta a um quadro nítido, se ele couber no link (STILL_TT_MAX_MS).
 *
 * DPR acima de 1 fica fora: o Chrome do bot renderiza a 1×, e emular escala dobraria os prints que vão ao modelo.
 */

/** Um degrau da escada. */
export type PerfilStream = { readonly nivel: number; readonly nome: string; readonly fps: number; readonly jpeg: number; readonly dpr: number };

/** definido em 2026-12-09 (XUM-71): do mais nítido (o padrão do daemon) ao mais leve que ainda se lê. */
export const PERFIS_STREAM: readonly PerfilStream[] = [
  { nivel: 0, nome: "nitido", fps: 10, jpeg: 95, dpr: 1 },
  { nivel: 1, nome: "alto", fps: 10, jpeg: 80, dpr: 1 },
  { nivel: 2, nome: "medio", fps: 8, jpeg: 65, dpr: 1 },
  { nivel: 3, nome: "leve", fps: 5, jpeg: 55, dpr: 0.75 },
  { nivel: 4, nome: "minimo", fps: 3, jpeg: 45, dpr: 0.6 },
];
export const NIVEL_MAX = PERFIS_STREAM.length - 1;

/** medido em 2026-12-09 (agent-browser 0.43.0, página de texto 1280×800): bytes do quadro de cada nível sobre o nível 0. */
export const PESO_DO_NIVEL: readonly number[] = [1, 0.66, 0.53, 0.28, 0.16];

/** O teto do quadro que o motor já pede ao daemon (AGENT_BROWSER_STREAM_MAX_*): o nível 0 é exatamente o padrão. */
export const QUADRO_LARGURA_MAX = 1440;
export const QUADRO_ALTURA_MAX = 2400;
/** definido em 2026-12-09: abaixo disto um texto de 14 px fica ilegível; telas mais estreitas ficam a 1×. */
export const LARGURA_LEGIVEL = 768;
/** definido em 2026-12-09: com a pessoa no controle, fps mínimo (o cursor e o eco da digitação precisam andar). */
export const FPS_COM_CONTROLE = 6;
/** definido em 2026-12-09: um quadro não pode levar mais que isto para atravessar o link (fora o RTT). */
export const TT_MAX_MS = 250;
/** definido em 2026-12-09: a fração do tempo que o link pode passar levando quadros (sobra para o resto do app; com ACK um quadro por vez, o RTT já deixa folga). */
export const USO_MAX = 0.85;
/** definido em 2026-12-09: piorar espera isto desde a última troca (os quadros já a caminho ainda são do nível velho). */
export const DESCER_MS = 1_000;
/** definido em 2026-12-09: melhorar um degrau exige isto tudo com folga (60% dos limites). */
export const SUBIR_MS = 4_000;
const FOLGA_SUBIR = 0.6;
/** ACKs medidos no nível atual antes de decidir (o primeiro pode ser de um quadro de antes da troca). */
export const AMOSTRAS_MIN = 2;
/** definido em 2026-12-09: a página parou (nenhum quadro novo) por isto e a fonte volta a um quadro nítido. */
export const QUIETO_MS = 1_500;
/** definido em 2026-12-09: o quadro nítido só vale se atravessar o link em até isto. */
export const STILL_TT_MAX_MS = 1_500;
/** Uma sonda de RTT a cada isto, no máximo. */
export const SONDA_A_CADA_MS = 3_000;
const RTT_MAX_MS = 30_000;
/**
 * definido em 2026-12-09: o RTT é o menor eco dentro desta janela (a rota pode mudar; o mínimo velho sai). Com 10 s, a
 * web ocupada por um trecho inteiro (eco de 300 ms num link de 40 ms) apagava o mínimo bom e o perfil subia sem caber.
 * Errar aqui só deixa a imagem mais leve do que precisava.
 */
export const RTT_JANELA_MS = 60_000;
const ALFA = 0.3;

/** O que o daemon do agent-browser recebe (`screencast_start` + `config maxFps`). */
export type PerfilDaFonte = { readonly jpeg: number; readonly maxWidth: number; readonly maxHeight: number; readonly fps: number };

export const fpsDoNivel = (nivel: number, controle: boolean): number => {
  const fps = PERFIS_STREAM[limitarNivel(nivel)]!.fps;
  return controle ? Math.max(fps, FPS_COM_CONTROLE) : fps;
};

export const limitarNivel = (n: number): number => (Number.isInteger(n) ? Math.min(NIVEL_MAX, Math.max(0, n)) : 0);

/**
 * O perfil do daemon para um nível e o viewport CSS de agora. O nível 0 é o padrão do motor (95, 1440×2400): voltar a ele
 * é o mesmo que o daemon faz sozinho quando o viewport muda. O piso de legibilidade só deixa encolher até
 * min(viewport, LARGURA_LEGIVEL).
 */
export function perfilDaFonte(nivel: number, viewport: { w: number; h: number }, fps: number): PerfilDaFonte {
  const p = PERFIS_STREAM[limitarNivel(nivel)]!;
  if (p.nivel === 0) return { jpeg: p.jpeg, maxWidth: QUADRO_LARGURA_MAX, maxHeight: QUADRO_ALTURA_MAX, fps };
  const vw = Math.max(1, viewport.w);
  const vh = Math.max(1, viewport.h);
  const dpr = Math.max(p.dpr, Math.min(1, LARGURA_LEGIVEL / vw));
  return { jpeg: p.jpeg, maxWidth: Math.min(QUADRO_LARGURA_MAX, Math.round(vw * dpr)), maxHeight: Math.min(QUADRO_ALTURA_MAX, Math.round(vh * dpr)), fps };
}

/** O que se sabe do link de um espectador. Mutável (um por espectador, no adaptador). */
export type MedidorLink = {
  /** O menor RTT dos últimos RTT_JANELA_MS (as amostras em `rtts`). */
  rttMs: number | null;
  rtts: { em: number; ms: number }[];
  msPorKB: number | null;
  /** O tamanho do quadro trazido ao nível 0 (o peso do nível em que ele foi feito), em KB. */
  kbNivel0: number | null;
  /** ACKs medidos desde a última troca de nível. */
  amostras: number;
  emVoo: { seq: number; em: number; kb: number; nivel: number } | null;
  sonda: { em: number } | null;
  sondaEm: number;
};

export const novoMedidor = (): MedidorLink => ({ rttMs: null, rtts: [], msPorKB: null, kbNivel0: null, amostras: 0, emVoo: null, sonda: null, sondaEm: Number.NEGATIVE_INFINITY });

const media = (velha: number | null, nova: number): number => (velha === null ? nova : velha + ALFA * (nova - velha));

function amostraRtt(m: MedidorLink, ms: number, agora: number): void {
  m.rtts = m.rtts.filter((r) => agora - r.em <= RTT_JANELA_MS);
  m.rtts.push({ em: agora, ms });
  m.rttMs = Math.min(...m.rtts.map((r) => r.ms));
}

/** Um quadro saiu para o espectador (com o nível em que a fonte o fez). */
export function registrarEnvio(m: MedidorLink, q: { seq: number; bytes: number; nivel: number }, agora: number): void {
  if (!(q.bytes > 0)) return;
  m.emVoo = { seq: q.seq, em: agora, kb: q.bytes / 1024, nivel: limitarNivel(q.nivel) };
}

/** O ACK do espectador (cumulativo): vira uma amostra de vazão se o RTT já é conhecido. */
export function registrarAck(m: MedidorLink, seq: number, agora: number): void {
  const v = m.emVoo;
  if (!v || seq < v.seq) return;
  m.emVoo = null;
  const atraso = agora - v.em;
  if (!(atraso >= 0)) return;
  m.kbNivel0 = media(m.kbNivel0, v.kb / PESO_DO_NIVEL[v.nivel]!);
  // Sem RTT ainda (a sonda não voltou): o atraso inteiro é o teto do RTT, e a amostra de vazão espera.
  if (m.rttMs === null) return;
  // O ACK chegou antes do RTT que se tinha: o RTT é no máximo isto.
  if (atraso < m.rttMs) amostraRtt(m, atraso, agora);
  const transferencia = Math.max(1, atraso - m.rttMs);
  m.msPorKB = media(m.msPorKB, transferencia / Math.max(v.kb, 0.001));
  m.amostras++;
}

/** A sonda a mandar agora (o `em` do heartbeat), ou null. Só sem quadro no caminho: senão o eco mede a fila. */
export function pedirSonda(m: MedidorLink, agora: number): number | null {
  if (m.emVoo || (m.sonda && agora - m.sonda.em < RTT_MAX_MS) || agora - m.sondaEm < SONDA_A_CADA_MS) return null;
  m.sonda = { em: agora };
  m.sondaEm = agora;
  return agora;
}

/** O eco de um heartbeat: só o da sonda vira RTT (o heartbeat periódico pode ter esperado atrás de um quadro). */
export function registrarEco(m: MedidorLink, em: number, agora: number): void {
  if (!m.sonda || m.sonda.em !== em) return;
  m.sonda = null;
  const rtt = agora - em;
  if (rtt >= 0 && rtt <= RTT_MAX_MS) amostraRtt(m, rtt, agora);
}

/** O estado da decisão de um espectador. */
export type EstadoNivel = { readonly nivel: number; readonly desde: number; readonly bomDesde: number | null };

export const estadoInicial = (agora: number): EstadoNivel => ({ nivel: 0, desde: agora, bomDesde: null });

type Custo = { tt: number; uso: number };

function custo(m: { rttMs: number; msPorKB: number; kbNivel0: number }, nivel: number, controle: boolean): Custo {
  const tt = m.kbNivel0 * PESO_DO_NIVEL[nivel]! * m.msPorKB;
  const ciclo = m.rttMs + tt;
  // Com ACK, um quadro por vez: o fps de verdade é o menor entre o do nível e um por ciclo.
  const fps = Math.min(fpsDoNivel(nivel, controle), 1000 / Math.max(ciclo, 1));
  return { tt, uso: (fps * tt) / 1000 };
}

const cabe = (c: Custo, folga: number): boolean => c.tt <= TT_MAX_MS * folga && c.uso <= USO_MAX * folga;

/**
 * O nível de um espectador agora. Sem medida suficiente, fica onde está. O quadro em voo há muito tempo (a web não
 * confirmou) conta como uma amostra: a idade dele é um piso do tempo de transferência.
 */
export function decidirNivel(m: MedidorLink, e: EstadoNivel, agora: number, o: { controle: boolean }): EstadoNivel {
  if (m.rttMs === null || m.kbNivel0 === null) return e;
  let msPorKB = m.msPorKB;
  if (m.emVoo) {
    const idade = agora - m.emVoo.em - m.rttMs;
    const previsto = msPorKB === null ? 0 : m.emVoo.kb * msPorKB;
    if (idade > Math.max(2 * previsto, 2 * TT_MAX_MS)) msPorKB = Math.max(msPorKB ?? 0, idade / Math.max(m.emVoo.kb, 0.001));
  }
  if (msPorKB === null) return e;
  const atrasado = msPorKB !== m.msPorKB;
  if (m.amostras < AMOSTRAS_MIN && !atrasado) return e;
  const base = { rttMs: m.rttMs, msPorKB, kbNivel0: m.kbNivel0 };
  let alvo = NIVEL_MAX;
  for (let k = 0; k <= NIVEL_MAX; k++) if (cabe(custo(base, k, o.controle), 1)) { alvo = k; break; }
  if (alvo > e.nivel) return agora - e.desde >= DESCER_MS ? { nivel: alvo, desde: agora, bomDesde: null } : e;
  if (e.nivel > 0 && cabe(custo(base, e.nivel - 1, o.controle), FOLGA_SUBIR)) {
    const bomDesde = e.bomDesde ?? agora;
    if (agora - bomDesde >= SUBIR_MS) return { nivel: e.nivel - 1, desde: agora, bomDesde: null };
    return bomDesde === e.bomDesde ? e : { ...e, bomDesde };
  }
  return e.bomDesde === null ? e : { ...e, bomDesde: null };
}

/** O quadro nítido (nível 0) atravessa este link a tempo? Sem medida, não arrisca. */
export function stillCabe(m: MedidorLink): boolean {
  if (m.msPorKB === null || m.kbNivel0 === null) return false;
  return m.kbNivel0 * m.msPorKB <= STILL_TT_MAX_MS;
}

/**
 * Largura e altura de um JPEG pelo marcador SOF (os primeiros bytes bastam). null = não achou. Serve para ver se o
 * daemon voltou sozinho ao padrão (o `set viewport` reinicia o screencast com o perfil do ambiente).
 */
export function dimensoesDoJpeg(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marca = b[i + 1]!;
    if (marca === 0xff) { i++; continue; }
    if (marca === 0xd8 || marca === 0x01 || (marca >= 0xd0 && marca <= 0xd7)) { i += 2; continue; }
    const tamanho = (b[i + 2]! << 8) | b[i + 3]!;
    if (tamanho < 2) return null;
    if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
      const h = (b[i + 5]! << 8) | b[i + 6]!;
      const w = (b[i + 7]! << 8) | b[i + 8]!;
      return w > 0 && h > 0 ? { w, h } : null;
    }
    if (marca === 0xda || marca === 0xd9) return null;
    i += 2 + tamanho;
  }
  return null;
}
