/**
 * XUM-67: congelamento e descarte de abas por LRU e watchdog de CPU e memória do Chrome do bot (emenda XUM-67 da
 * ADR-190). Puro: o zelador (adapters/navegador/zelador-recursos.ts) mede, decide aqui e aplica pelo motor.
 *
 * - Congelar (Page.setWebLifecycleState frozen) para a página sem perder nada: timers, rede e áudio param e a aba volta
 *   igual. Medido em 2026-12-09 (agent-browser 0.43.0, Chromium 1255): uma aba de fundo com timer gastava ~28% de um
 *   núcleo; congelada, zero.
 * - Descarregar troca a página por about:blank e guarda a URL e o título: a memória do renderer sai, e a aba volta à URL
 *   quando alguém a traz para frente. Perde o estado da página, por isso nunca descarrega aba com texto digitado e não
 *   enviado, aba que abriu um popup ou é um popup, e página que não é http(s).
 */

/** definido em 2026-12-09 (benchmark XUM-51, OpenBot): aba de fundo parada há 2 min congela. */
export const CONGELAR_APOS_MS = 2 * 60_000;
/** definido em 2026-12-09 (OpenBot): aba de fundo parada há 15 min descarrega; sob pressão de memória, 5 min. */
export const DESCARREGAR_APOS_MS = 15 * 60_000;
export const DESCARREGAR_SOB_PRESSAO_MS = 5 * 60_000;
/** definido em 2026-12-09 (OpenBot): além da ativa, no máximo 3 abas de fundo ficam carregadas; a mais antiga sai. */
export const ABAS_DE_FUNDO_CARREGADAS_MAX = 3;
/** definido em 2026-12-09: o teto de memória (PSS) de um Chrome de bot; acima disto ele está degradado. */
export const MEMORIA_MAX_PADRAO_BYTES = 1536 * 1024 * 1024;
/** Acima desta fração do teto o Chrome está sob pressão (descarrega mais cedo). */
export const FRACAO_PRESSAO = 0.75;
/** definido em 2026-12-09 (T3 #18165, busy-spin do SwiftShader): 0,9 núcleo em média por 3 amostras seguidas (3 min). */
export const CPU_MAX_NUCLEOS = 0.9;
export const CPU_AMOSTRAS_SEGUIDAS = 3;
/** Guardamos só as amostras que a regra da CPU lê. */
export const AMOSTRAS_GUARDADAS = CPU_AMOSTRAS_SEGUIDAS + 1;

export type CicloAba = "viva" | "congelada" | "descarregada";

export type AbaZelada = {
  id: string;
  ativa: boolean;
  url: string;
  ciclo: CicloAba;
  /** A última vez que a aba esteve na frente (ou foi vista pela primeira vez). */
  usoEm: number;
  /** Abriu um popup que ainda está aberto, ou é um popup com a janela de origem viva: não congela nem descarrega. */
  ligadaAPopup: boolean;
  /** Recebeu texto ou arquivo do bot desde que carregou: congela (não perde nada), mas não descarrega. */
  comTextoNaoEnviado: boolean;
};

export type PlanoDasAbas = { acordar: string[]; congelar: string[]; descarregar: string[] };

const http = (url: string): boolean => /^https?:\/\//iu.test(url);

/**
 * O que fazer com cada aba agora. A ativa (e a ligada a popup) que dorme acorda; a de fundo descarrega quando passa do
 * prazo ou do teto de abas carregadas (LRU: a usada há mais tempo sai primeiro); senão congela depois de 2 min parada.
 */
export function planoDasAbas(abas: readonly AbaZelada[], agora: number, o: { pressao: boolean; aliviar?: boolean }): PlanoDasAbas {
  const plano: PlanoDasAbas = { acordar: [], congelar: [], descarregar: [] };
  const prazoDescarte = o.aliviar ? 0 : o.pressao ? DESCARREGAR_SOB_PRESSAO_MS : DESCARREGAR_APOS_MS;
  const prazoCongelar = o.aliviar ? 0 : CONGELAR_APOS_MS;
  const fundo: AbaZelada[] = [];
  for (const a of abas) {
    if (a.ativa || a.ligadaAPopup) { if (a.ciclo !== "viva") plano.acordar.push(a.id); continue; }
    fundo.push(a);
  }
  const podeDescarregar = (a: AbaZelada) => !a.comTextoNaoEnviado && http(a.url);
  const descartar = new Set<string>();
  for (const a of fundo) if (a.ciclo !== "descarregada" && podeDescarregar(a) && agora - a.usoEm >= prazoDescarte) descartar.add(a.id);
  const carregadas = fundo.filter((a) => a.ciclo !== "descarregada" && !descartar.has(a.id)).sort((x, y) => x.usoEm - y.usoEm || x.id.localeCompare(y.id));
  let sobra = carregadas.length - ABAS_DE_FUNDO_CARREGADAS_MAX;
  for (const a of carregadas) {
    if (sobra <= 0) break;
    if (!podeDescarregar(a)) continue;
    descartar.add(a.id);
    sobra--;
  }
  for (const a of fundo) {
    if (descartar.has(a.id)) plano.descarregar.push(a.id);
    else if (a.ciclo === "viva" && agora - a.usoEm >= prazoCongelar) plano.congelar.push(a.id);
  }
  return plano;
}

/** Uma medida do Chrome inteiro: a CPU acumulada de todos os processos (s) e a memória (PSS, bytes; null = não mediu). */
export type AmostraRecursos = { em: number; cpuSeg: number; memoriaBytes: number | null };

export type LimitesRecursos = { memoriaMaxBytes: number; cpuMaxNucleos: number };
export const LIMITES_PADRAO: LimitesRecursos = { memoriaMaxBytes: MEMORIA_MAX_PADRAO_BYTES, cpuMaxNucleos: CPU_MAX_NUCLEOS };

export type SaudeChrome =
  | { estado: "ok"; pressao: boolean }
  | { estado: "memoria"; pressao: true; memoriaBytes: number }
  | { estado: "cpu"; pressao: boolean; nucleos: number };

/** Os núcleos usados entre duas amostras (o Chrome que reiniciou zera a CPU: o intervalo não conta). */
function nucleos(a: AmostraRecursos, b: AmostraRecursos): number | null {
  const dt = (b.em - a.em) / 1000;
  const dc = b.cpuSeg - a.cpuSeg;
  if (dt <= 0 || dc < 0) return null;
  return dc / dt;
}

/**
 * A saúde pelas últimas amostras (da mais antiga para a mais nova). Memória acima do teto já é degradado; CPU, só se as
 * últimas CPU_AMOSTRAS_SEGUIDAS medidas passaram do limite (um pico ao carregar uma página não conta).
 */
export function avaliarSaude(amostras: readonly AmostraRecursos[], limites: LimitesRecursos = LIMITES_PADRAO): SaudeChrome {
  const ultima = amostras.at(-1);
  const mem = ultima?.memoriaBytes ?? null;
  const pressao = mem !== null && mem >= limites.memoriaMaxBytes * FRACAO_PRESSAO;
  if (mem !== null && mem >= limites.memoriaMaxBytes) return { estado: "memoria", pressao: true, memoriaBytes: mem };
  if (amostras.length > CPU_AMOSTRAS_SEGUIDAS) {
    const recentes = amostras.slice(-(CPU_AMOSTRAS_SEGUIDAS + 1));
    const usos: number[] = [];
    for (let i = 1; i < recentes.length; i++) {
      const n = nucleos(recentes[i - 1]!, recentes[i]!);
      if (n === null) break;
      usos.push(n);
    }
    if (usos.length === CPU_AMOSTRAS_SEGUIDAS && usos.every((n) => n >= limites.cpuMaxNucleos)) {
      return { estado: "cpu", pressao, nucleos: usos.reduce((s, n) => s + n, 0) / usos.length };
    }
  }
  return { estado: "ok", pressao };
}

/** Quem usa o Chrome agora: com turno do bot em curso, ou com a pessoa (controle, pedido, gravação, login). */
export type SituacaoChrome = { trabalhando: boolean; comPessoa: boolean };

export type AcaoWatchdog = "nada" | "aliviar" | "reciclar";

/**
 * O que o watchdog faz com a saúde de agora. Degradado: primeiro alivia (congela e descarrega todo o fundo que pode).
 * Se continua degradado na volta seguinte e ninguém usa o Chrome, recicla (pausa: as abas ficam guardadas e o perfil
 * guarda os logins). Com o bot trabalhando ou a pessoa nele, só alivia: o Chrome não fecha debaixo de ninguém.
 */
export function acaoDoWatchdog(saude: SaudeChrome, situacao: SituacaoChrome, jaAliviado: boolean): AcaoWatchdog {
  if (saude.estado === "ok") return "nada";
  if (situacao.trabalhando || situacao.comPessoa) return "aliviar";
  return jaAliviado ? "reciclar" : "aliviar";
}

/** A frase do aviso na vista quando o watchdog pausou o Chrome. */
export function motivoDaReciclagem(saude: SaudeChrome): string {
  if (saude.estado === "memoria") return `O Chrome passou de ${formatarMemoria(saude.memoriaBytes)} de memória com o bot parado. Pausei e guardei as abas.`;
  return "O Chrome ficou com a CPU no máximo por minutos com o bot parado. Pausei e guardei as abas.";
}

export function formatarMemoria(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} GB`;
  return `${Math.round(mb)} MB`;
}
