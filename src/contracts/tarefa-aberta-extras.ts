/**
 * A tarefa aberta a partir do REA da issue do Multica (definido em 2026-12-04, Paper "nod · Quadro e tarefas" › "Tarefa
 * aberta · a partir do Multica", T1). Só tipos: o que a lateral e o meio da tarefa mostram quando o servidor manda. Cada
 * regra (etapas, despertadores, ações rápidas, seguir, conversa resolvida) ganha a ADR dela antes do domínio; até lá a
 * rota não manda o campo e a seção não aparece.
 */

/** 0196 (regras 2 e 3): a mãe, a etapa e os bloqueios marcados à mão, na tarefa. Ausentes na foto de antes = mantém. */
export type CamposDeEtapa = { maeId?: string | null; etapa?: number | null; bloqueadaPor?: string[]; /** 0202 (P2b): as opções da pergunta à pessoa. */ perguntaOpcoes?: OpcoesDaPergunta | null };
/** O que criar_tarefa e mudar_tarefa aceitam: a mãe (código, id ou título; null solta), a etapa e os bloqueios; com a
 * pergunta, as opções (P2b, 04/12) e qual o bot recomenda (o índice em `opcoes`). */
export type OpDeEtapa = { mae?: string | null; etapa?: number | null; bloquear?: string[]; desbloquear?: string[]; opcoes?: string[]; recomendada?: number };
/**
 * 0202 (P2b do Paper, 04/12): as respostas prontas da pergunta do bot na tarefa, como as do pedir_a_pessoa no chat. A
 * recomendada vem em primeiro (`recomendada: true` diz que a primeira é a do bot). Vale só enquanto a pergunta é a mesma.
 */
export type OpcoesDaPergunta = { opcoes: string[]; recomendada: boolean };

/** Onde uma subtarefa está, do jeito que o ícone da linha mostra. */
export type EstadoDaSubtarefa = "feita" | "andamento" | "esperando" | "cancelada";

export type SubtarefaDto = {
  id: string;
  codigo: string;
  titulo: string;
  estado: EstadoDaSubtarefa;
  agenteId: string | null;
  agenteNome: string | null;
};

/**
 * Regra 2: as subtarefas em etapas. A etapa N só começa quando as de número menor terminam; quando uma etapa fecha, o
 * responsável da tarefa-mãe é acordado.
 */
export type EtapaDto = { n: number; estado: "concluida" | "andamento" | "esperando"; subtarefas: SubtarefaDto[] };

/**
 * Regra 1: um despertador da tarefa. `titulo` é a frase do quando ("Quando o PR passar nos testes", "A cada 1 h, até
 * 18:00"); `pedido` é o que o bot faz ao acordar ("pede o merge"). `disparos`/`teto`: quantas vezes já tocou e o máximo
 * (null = sem teto). `pausado`: o porquê da pausa automática (o teto, o laço), null = ativo.
 */
export type DespertadorDto = {
  id: string;
  tipo: "condicao" | "repeticao" | "horario";
  /** 0200: no despertador por condição, se o prazo vencer, acorda (ou encerra em silêncio). */
  aoVencer?: "acorda" | "encerra";
  titulo: string;
  pedido: string;
  agenteId: string;
  agenteNome: string;
  vale: "uma_vez" | "sempre";
  criadoPeloBot: boolean;
  disparos: number;
  teto: number | null;
  proximoEm: number | null;
  pausado: string | null;
  /** A hora em que a repetição para ("A cada 1 h, até 18:00"); a tela a mostra no fuso de quem lê. */
  ateEm?: number | null;
  /** O turno que dorme até ele (a volta marcada do trabalho): "Acordar agora" dispara já. Ausente = não dá para acordar. */
  turnoId?: string;
  podeAcordar?: boolean;
};

/** Regra 5: uma ação rápida do catálogo do workspace. O clique manda `pedido` como comentário a quem a tarefa aciona. */
export type AcaoRapidaDto = { id: string; rotulo: string; pedido: string };

/** Regra 10: seguir em dois níveis (tudo ou só o importante); null = não segue. `outros` = quantas pessoas a mais seguem. */
export type SeguirDto = { nivel: "tudo" | "importante" | null; outros: number };
/** O nível gravado (0197): "nao" = deixou de seguir (só a pergunta chega). Sem escolha, vale "importante". */
export const NIVEIS_DE_SEGUIR = ["tudo", "importante", "nao"] as const;
export type NivelDeSeguir = (typeof NIVEIS_DE_SEGUIR)[number];
/** A op do gerir_quadro e da tela (sozinha, sem Desfazer; é da pessoa). */
export type OpSeguirTarefa = { tipo: "seguir_tarefa"; tarefa: string; nivel: NivelDeSeguir }
  /** ADR-203 (regra 1, fase 2): criar um despertador. `em` (ISO) = a primeira vez (padrão: agora + a_cada_min); `a_cada_min`
   * repete; `ate` (ISO) encerra; `teto` limita as vezes; `agente` = quem acorda (padrão: o responsável). */
  | { tipo: "despertar"; tarefa: string; pedido: string; em?: string; a_cada_min?: number; ate?: string; teto?: number; agente?: string;
      /** 0200: a condição (pr_ci_ok, pr_mergeado, pr_conflito, status:<coluna>), o vale e o que o prazo (ate) faz ao vencer. */ quando?: string; vale?: "uma_vez" | "sempre"; ao_vencer?: "acorda" | "encerra" }
  /** Parar (apaga) e retomar (tira a pausa) um despertador da tarefa. */
  | { tipo: "parar_despertador" | "retomar_despertador"; tarefa: string; despertador: string };

/**
 * Regra 3: o que a tarefa espera para começar. `origem`: "etapa" (vem da ordem das etapas; só sai mudando a etapa) ou
 * "manual" (marcado por alguém; sai pelo ×). Quando todos terminam, o responsável é acordado; o status não muda sozinho.
 */
export type BloqueioDto = SubtarefaDto & { origem: "etapa" | "manual"; etapa: number | null; marcadoPor: string | null };

/** A tarefa-mãe da subtarefa e a etapa dela ("3 de 3"). */
export type TarefaMaeDto = { id: string; codigo: string; titulo: string; etapa: number; etapas: number };

/** Regra 8: a original desta duplicada (a tarefa fica Cancelada; sair de Cancelada tira a marca). */
export type DuplicadaDeDto = { id: string; codigo: string; titulo: string; statusNome: string; detalhe: string | null; agenteId: string | null };
/** As tarefas marcadas como duplicadas desta. */
export type DuplicadaDto = { id: string; codigo: string; titulo: string; agenteId: string | null; agenteNome: string | null };

/** O que a leitura da tarefa aberta traz além dos comentários (todos opcionais: sem o campo, a seção não aparece). */
export type ExtrasDaTarefaAberta = {
  etapas?: EtapaDto[];
  despertadores?: DespertadorDto[];
  acoesRapidas?: AcaoRapidaDto[];
  seguir?: SeguirDto;
  bloqueios?: BloqueioDto[];
  mae?: TarefaMaeDto;
  duplicadaDe?: DuplicadaDeDto;
  duplicadas?: DuplicadaDto[];
};
