/**
 * Autonomia do quadro (definido em 2026-12-10, ADR-205): quanto do processo sai sem a pessoa. Só tipos (EMENDA 26): o
 * domínio puro mora em src/domain/autonomia/, o banco na 0204.
 *
 * Fase 1 (medir e mostrar): um CASO é uma tarefa que terminou depois de ter andado (entrou em Feito ou em Fechado vinda
 * de uma coluna em andamento). O resultado diz se a pessoa precisou entrar. Nada aqui muda o que o bot pode fazer.
 */

/**
 * Como o caso terminou, do ponto de vista de quem acompanha:
 * - `sozinha`: chegou a Feito sem a pessoa tirar a tarefa de uma etapa, responder pergunta ou decidir um pedido;
 * - `conferida`: chegou a Feito com a pessoa no caminho, sem devolver;
 * - `corrigida`: a pessoa devolveu a tarefa a uma etapa anterior, cancelou ou reabriu depois de pronta;
 * - `falhou`: foi fechada (cancelada) sem a pessoa: um freio, um laço ou o próprio bot.
 */
export const RESULTADOS_DO_CASO = ["sozinha", "conferida", "corrigida", "falhou"] as const;
export type ResultadoDoCaso = (typeof RESULTADOS_DO_CASO)[number];

/**
 * De quanto em quanto tempo o balanço fecha. O período é uma conta pura sobre o relógio e o fuso (sem agendamento por
 * quadro): `minutos` e `hora` alinham no relógio; `dia` fecha na `hora` local; `semana` fecha no fim do `dia` da semana
 * (0 = domingo); `mes` fecha no fim do último dia. `casos` é a única que não olha o relógio: o balanço fecha a cada `n`
 * tarefas terminadas (blocos contados desde a primeira do quadro), leve o tempo que levar.
 */
export type Cadencia =
  | { tipo: "minutos"; n: number }
  | { tipo: "hora" }
  | { tipo: "dia"; hora: number }
  | { tipo: "semana"; dia: number }
  | { tipo: "mes" }
  | { tipo: "casos"; n: number };
export const TIPOS_DE_CADENCIA = ["minutos", "hora", "dia", "semana", "mes", "casos"] as const;

/** O padrão enquanto a pessoa não escolhe: toda semana, na sexta. */
export const CADENCIA_PADRAO: Cadencia = { tipo: "semana", dia: 5 };

/** As contagens de um período; `total` é a soma das quatro. */
export type TotaisDeAutonomia = Record<ResultadoDoCaso, number>;

export type PeriodoDeAutonomiaDto = { inicio: number; fim: number; totais: TotaisDeAutonomia };

/** Um período na lista "Ver o balanço de": os limites, quantos casos terminaram nele e quantos saíram sem a pessoa. */
export type PeriodoNaListaDto = { inicio: number; fim: number; total: number; sozinhas: number };

/** Quantos períodos a lista mostra: o em curso e os anteriores, pela cadência que vale agora. */
export const PERIODOS_NA_LISTA = 6;

/** O que a faixa e o painel de Autonomia leem. `ligada: false` = a flag `quadro.autonomia` está desligada para quem lê. */
export type AutonomiaDoQuadroDto =
  | { ligada: false }
  | {
      ligada: true;
      cadencia: Cadencia;
      /** O período mostrado: o em curso, ou o que a leitura pediu (zerado enquanto nenhum caso terminou nele). */
      atual: PeriodoDeAutonomiaDto;
      /** True = `atual` é um período que já fechou (a leitura pediu um instante passado). Ausente = o em curso. */
      passado?: boolean;
      /** O período anterior ao mostrado, para a frase de comparação; null = não houve caso nele. */
      anterior: PeriodoDeAutonomiaDto | null;
      /** Os últimos casos do período mostrado, do mais novo ao mais antigo (no máximo 50). */
      casos: CasoDeAutonomiaDto[];
      /** O período em curso e os anteriores (PERIODOS_NA_LISTA), do mais novo ao mais antigo; só quando a leitura pede. */
      periodos?: PeriodoNaListaDto[];
      /** A cadência que o volume dos últimos 30 dias sugere, quando difere da atual; null/ausente = sem sugestão. */
      sugestao?: { cadencia: Cadencia; casosEm30Dias: number } | null;
    };

/**
 * O cartão "o balanço fechou" em Sua vez: o período anterior de um quadro, quando teve caso e a pessoa ainda não o
 * tirou da tela. `id` é o da linha do período (o que o dispensar recebe). `anterior` = o período antes dele, se contou.
 */
export type BalancoDeAutonomiaDto = {
  id: string; quadroId: string; quadro: string; agenteId: string; cadencia: Cadencia;
  inicio: number; fim: number; totais: TotaisDeAutonomia; anterior: TotaisDeAutonomia | null;
};

export type CasoDeAutonomiaDto = { id: string; tarefaId: string; codigo: string | null; titulo: string | null; resultado: ResultadoDoCaso; terminadoEm: number };
