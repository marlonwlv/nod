import type { Cadencia, ResultadoDoCaso, TotaisDeAutonomia } from "../../contracts/autonomia.ts";
import { CADENCIA_PADRAO, TIPOS_DE_CADENCIA } from "../../contracts/autonomia.ts";

/**
 * O período do balanço de Autonomia (definido em 2026-12-10, ADR-205). Puro: o relógio e o fuso vêm de fora. O período
 * é [inicio, fim) e sai só da cadência e do instante: não há agendamento nem varredor por quadro, e dois servidores
 * chegam ao mesmo período para o mesmo caso.
 */
export type Periodo = { inicio: number; fim: number };

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
/** Os limites de `minutos`: de 5 minutos a 7 dias (abaixo disso a faixa pisca; acima, use semana ou mês). */
export const MINUTOS_DA_CADENCIA = { min: 5, max: 7 * 24 * 60 } as const;

/** Os limites de `casos`: um bloco precisa de casos bastantes para a conta dizer algo, e a leitura dele é limitada. */
export const CASOS_DA_CADENCIA = { min: 5, max: 1000 } as const;
/** As cadências que saem do relógio (todas menos `casos`). */
export type CadenciaDeRelogio = Exclude<Cadencia, { tipo: "casos" }>;

/** Lê uma cadência de fora (JSON do banco ou do pedido); null = inválida. */
export function lerCadencia(v: unknown): Cadencia | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.tipo !== "string" || !(TIPOS_DE_CADENCIA as readonly string[]).includes(o.tipo)) return null;
  const inteiro = (x: unknown, de: number, ate: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= de && x <= ate;
  if (o.tipo === "minutos") return inteiro(o.n, MINUTOS_DA_CADENCIA.min, MINUTOS_DA_CADENCIA.max) ? { tipo: "minutos", n: o.n } : null;
  if (o.tipo === "casos") return inteiro(o.n, CASOS_DA_CADENCIA.min, CASOS_DA_CADENCIA.max) ? { tipo: "casos", n: o.n } : null;
  if (o.tipo === "hora") return { tipo: "hora" };
  if (o.tipo === "dia") return inteiro(o.hora, 0, 23) ? { tipo: "dia", hora: o.hora } : null;
  if (o.tipo === "semana") return inteiro(o.dia, 0, 6) ? { tipo: "semana", dia: o.dia } : null;
  return { tipo: "mes" };
}

/** A recusa de uma cadência fora do contrato (a mesma no parse do lote e na tela). */
export const ERRO_DA_CADENCIA = "cadencia inválida: use {tipo:'hora'}, {tipo:'dia',hora:0-23}, {tipo:'semana',dia:0-6}, {tipo:'mes'}, {tipo:'minutos',n:5-10080} ou {tipo:'casos',n:5-1000}";

/** Os campos que cada tipo aceita: o que vier a mais seria descartado calado (QA-490). */
const CAMPOS_DO_TIPO: Record<string, readonly string[]> = { minutos: ["n"], hora: [], dia: ["hora"], semana: ["dia"], mes: [] };

/**
 * QA-490: o pedido traz um campo que o tipo não usa ("a cada 2 horas" como {tipo:'hora',n:2}, "todo dia 5" como
 * {tipo:'mes',dia:5}, "sexta às 18h" como {tipo:'semana',dia:5,hora:18})? Devolve a recusa, ou null. Só no pedido: o
 * que está no banco já foi gravado canônico.
 */
export function campoForaDaCadencia(v: unknown): string | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const aceitos = typeof o.tipo === "string" ? CAMPOS_DO_TIPO[o.tipo] : undefined;
  if (!aceitos) return null;
  const sobra = Object.keys(o).filter((k) => k !== "tipo" && o[k] !== undefined && !aceitos.includes(k));
  if (!sobra.length) return null;
  return `cadencia: ${sobra.map((k) => `'${k}'`).join(" e ")} não vale em {tipo:'${o.tipo}'} e seria ignorado. A cada N horas = {tipo:'minutos',n:N*60}; a hora só vale em {tipo:'dia'}; o dia da semana só em {tipo:'semana'} (fecha à meia-noite); o mês fecha sempre no último dia`;
}

/** Duas cadências dizem o mesmo período? */
export const mesmaCadencia = (a: Cadencia, b: Cadencia): boolean => JSON.stringify(lerCadencia(a)) === JSON.stringify(lerCadencia(b));

/**
 * A cadência que o volume sugere: um período precisa de casos bastantes para a conta dizer algo (umas dezenas), e não
 * tantos que a pessoa só veja o balanço muito depois. Com menos de 5 casos em 30 dias não há base: null.
 */
export function sugerirCadencia(casosEm30Dias: number): Cadencia | null {
  if (casosEm30Dias < 5) return null;
  if (casosEm30Dias < 120) return { tipo: "mes" };
  if (casosEm30Dias < 600) return { tipo: "semana", dia: 5 };
  if (casosEm30Dias < 4800) return { tipo: "dia", hora: 18 };
  return { tipo: "hora" };
}

/** A cadência guardada, ou o padrão quando não há (ou quando o que está guardado não vale mais). */
export const cadenciaOuPadrao = (v: unknown): Cadencia => lerCadencia(v) ?? CADENCIA_PADRAO;

type Partes = { ano: number; mes: number; dia: number; hora: number; minuto: number; segundo: number };

function partesNoFuso(ms: number, fuso: string): Partes {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: fuso, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const n = (t: string): number => Number(p.find((x) => x.type === t)?.value ?? 0);
  return { ano: n("year"), mes: n("month"), dia: n("day"), hora: n("hour"), minuto: n("minute"), segundo: n("second") };
}

/** O instante em que o relógio do fuso marca aquela data e hora (o dia pode passar do fim do mês: o Date.UTC normaliza). */
function instanteNoFuso(ano: number, mes: number, dia: number, hora: number, fuso: string): number {
  const alvo = Date.UTC(ano, mes - 1, dia, hora);
  const desvio = (ms: number): number => {
    const p = partesNoFuso(ms, fuso);
    return Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo) - ms;
  };
  // Duas passadas: a segunda acerta quando a primeira cai do outro lado de uma mudança de horário.
  const t = alvo - desvio(alvo);
  return alvo - desvio(t);
}

function fusoValido(fuso: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: fuso }).format(new Date(0));
    return fuso;
  } catch {
    return "UTC";
  }
}

/** O período em que `agora` cai. */
export function periodoDe(cadencia: CadenciaDeRelogio, agora: number, fuso: string): Periodo {
  const tz = fusoValido(fuso);
  if (cadencia.tipo === "minutos" || cadencia.tipo === "hora") {
    const passo = (cadencia.tipo === "hora" ? 60 : cadencia.n) * MIN;
    const inicio = Math.floor(agora / passo) * passo;
    return { inicio, fim: inicio + passo };
  }
  const p = partesNoFuso(agora, tz);
  if (cadencia.tipo === "dia") {
    const hoje = instanteNoFuso(p.ano, p.mes, p.dia, cadencia.hora, tz);
    return agora >= hoje
      ? { inicio: hoje, fim: instanteNoFuso(p.ano, p.mes, p.dia + 1, cadencia.hora, tz) }
      : { inicio: instanteNoFuso(p.ano, p.mes, p.dia - 1, cadencia.hora, tz), fim: hoje };
  }
  if (cadencia.tipo === "semana") {
    // A semana começa no dia seguinte ao do fechamento (fecha na sexta: vai de sábado 00:00 a sábado 00:00).
    const diaDaSemana = new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay();
    const primeiro = (cadencia.dia + 1) % 7;
    const desde = (diaDaSemana - primeiro + 7) % 7;
    return { inicio: instanteNoFuso(p.ano, p.mes, p.dia - desde, 0, tz), fim: instanteNoFuso(p.ano, p.mes, p.dia - desde + 7, 0, tz) };
  }
  return { inicio: instanteNoFuso(p.ano, p.mes, 1, 0, tz), fim: instanteNoFuso(p.ano, p.mes + 1, 1, 0, tz) };
}

/** O período imediatamente anterior a `atual` (o instante logo antes do início cai nele). */
export function periodoAnterior(cadencia: CadenciaDeRelogio, atual: Periodo, fuso: string): Periodo {
  return periodoDe(cadencia, atual.inicio - 1, fuso);
}

/** Para testes e para a tela: quantos dias inteiros tem o período (arredondado). */
export const diasDoPeriodo = (p: Periodo): number => Math.round((p.fim - p.inicio) / DIA);

/** Um bloco de casos da cadência por contagem: do primeiro ao último caso dele, com as contagens. */
export type BlocoDeCasos = Periodo & { totais: TotaisDeAutonomia };

/**
 * Os blocos da cadência `casos` (ADR-205, emenda 4). Os blocos são contados desde o primeiro caso do quadro: com `total`
 * casos, o bloco em curso tem `total % n` (pode estar vazio) e cada bloco antes dele tem `n`. `ultimos` são os casos
 * mais recentes, do mais novo ao mais antigo; o que não fecha um bloco inteiro no fim da lista fica de fora.
 * Bloco vazio em curso: começa onde o anterior acabou (ou agora) e não contém nenhum instante passado.
 */
export function blocosDeCasos(ultimos: readonly { resultado: ResultadoDoCaso; terminadoEm: number }[], total: number, n: number, agora: number): { atual: BlocoDeCasos; passados: BlocoDeCasos[] } {
  const bloco = (cs: readonly { resultado: ResultadoDoCaso; terminadoEm: number }[]): BlocoDeCasos => {
    const totais: TotaisDeAutonomia = { sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 };
    for (const c of cs) totais[c.resultado]++;
    return { inicio: (cs[cs.length - 1] as { terminadoEm: number }).terminadoEm, fim: (cs[0] as { terminadoEm: number }).terminadoEm + 1, totais };
  };
  const resto = total % n;
  const passados: BlocoDeCasos[] = [];
  for (let i = resto; i + n <= ultimos.length; i += n) passados.push(bloco(ultimos.slice(i, i + n)));
  if (resto > 0 && ultimos.length >= resto) return { atual: bloco(ultimos.slice(0, resto)), passados };
  const inicio = Math.max(passados[0]?.fim ?? agora, agora);
  return { atual: { inicio, fim: inicio + 1, totais: { sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 } }, passados };
}
