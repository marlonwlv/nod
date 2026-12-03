import type { PayloadPropostaColunasQuadro } from "./quadro.ts";
import type { PayloadPropostaImportacaoLinear } from "./quadro-importacao.ts";
import type { PayloadPropostaAssumirQuadro } from "./quadro-assumir.ts";
import type { PelaFala } from "./quadro-bot.ts";

/**
 * NOD-430 (definido em 2026-11-02): excluir o quadro de um bot pela conversa. O bot (o anfitrião ou qualquer outro, a
 * pedido da pessoa) não apaga na hora: vira o card 'quadro_exclusao' (proposta + decisão, mesmo id), o mesmo fluxo do
 * excluir_rotina — no automático/total o modo confirma sozinho (`confirmacaoPeloModo` com `arriscada: true`).
 */
export type PayloadPropostaQuadroExclusao = {
  kind: "quadro_exclusao";
  quadroId: string;
  anfitriaoId: string;
  anfitriaoNome: string;
  /** ADA-14: o nome do quadro (null = o sem nome, "Tarefas"): com N quadros no bot, o card diz qual sai. */
  quadroNome?: string | null;
  /** O que sai com o quadro, como o card mostra ("Sai: 12 tarefas, 5 colunas e a meta"). */
  tarefas: number;
  colunas: number;
  temMeta: boolean;
  /** A impressão do quadro quando o card nasceu (tarefas e último lote): mudou depois, o card não vale mais. */
  revisao: string;
  turnoId?: string;
  /** Quem pediu na conversa (a pessoa do escopo). */
  pedidoPor?: string | null;
};

/**
 * NOD-516 (definido em 2026-12-02): excluir tarefas pela conversa. Excluir não tem Desfazer: o bot não apaga na hora, vira
 * o card 'tarefas_exclusao' com a lista das tarefas (um clique: Excluir / Agora não), o mesmo fluxo do quadro_exclusao —
 * no automático/total o modo confirma sozinho (`arriscada: true`, só porque a pessoa pediu agora, na conversa).
 */
export type PayloadPropostaTarefasExclusao = {
  kind: "tarefas_exclusao";
  quadroId: string;
  anfitriaoId: string;
  anfitriaoNome: string;
  /** As tarefas que saem, como o card lista (o código que a pessoa vê e o título). */
  tarefas: { id: string; codigo: string; titulo: string }[];
  /** A impressão das tarefas quando o card nasceu (id e mudado_em de cada uma): mudou depois, o card não vale mais. */
  revisao: string;
  turnoId?: string;
  pedidoPor?: string | null;
};

/** As propostas do quadro num tipo só (colunas, NOD-448; importação e assumir, NOD-422; exclusão, NOD-430): o teto de linhas do conversa.ts. */
export type PayloadPropostaDoQuadro = PayloadPropostaColunasQuadro | PayloadPropostaImportacaoLinear | PayloadPropostaQuadroExclusao | PayloadPropostaAssumirQuadro | PayloadPropostaTarefasExclusao;

/** NOD-516: junta as tarefas de `juntar` na `tarefa` (título, descrição e comentários entram na descrição dela) e cancela as outras com o motivo "juntada em X". Um lote, com Desfazer. Mora aqui pelo teto de linhas de quadro.ts. */
export type OpJuntarTarefas = { tipo: "juntar_tarefas"; tarefa: string; juntar: string[] } & PelaFala;
