/**
 * Telemetria da sessão do navegador do bot (XUM-70): o que aconteceu com a geração, a aba, o target, a fila, os prazos,
 * as reconexões e as recuperações, para diagnosticar uma inconsistência ("leu outra aba", "voltou a about:blank", "o
 * clique sumiu") sem expor o que a pessoa faz no site.
 *
 * Todo campo é de um conjunto FECHADO, número, booleano ou id opaco conferido (aba `t1`, oito hex do target, uuid do
 * turno). Nunca entram URL, host, título, texto da página, seletor, nome de botão, valor digitado nem a frase do erro: o
 * que a ferramenta disse fica no resultado dela, não aqui. Quem garante é `normalizarEventoNavegador` (domínio), que
 * remonta cada evento só com os campos daqui; o log ainda redige as strings por cima (src/obs/log.ts).
 *
 * Contrato só de tipos e constantes: quem escreve é src/adapters/navegador/telemetria.ts; quem lê é a rota
 * GET /agentes/:id/navegador/diagnostico e o log (`navegador_telemetria`).
 */

/** Onde o navegador rodou: o servidor do nod, o Mac da pessoa ou uma máquina dela. */
export const LUGARES_TELEMETRIA = ["nod", "mac", "maquina", "chrome"] as const;
export type LugarTelemetria = (typeof LUGARES_TELEMETRIA)[number];

/** Como terminou uma chamada de ferramenta do bot. */
export const DESFECHOS_OPERACAO = ["ok", "erro", "espera", "aguardando_aprovacao", "negada"] as const;
export type DesfechoOperacao = (typeof DESFECHOS_OPERACAO)[number];

/**
 * O código do desfecho que não foi `ok`. Os seis primeiros são os motivos da falha do motor (`MOTIVOS_FALHA_NAVEGADOR`);
 * os demais, as recusas e esperas do portão. O que o portão ainda não conhece vira `outro`.
 */
export const CODIGOS_OPERACAO = [
  "alvo_invalido", "tempo_esgotado", "efeito_desconhecido", "acao_falhou", "indisponivel", "recusado",
  "espera", "na_fila", "pessoa_no_controle", "aguardando_pessoa", "sessao_de_outro_contexto", "segredo_na_pagina",
  "a_pessoa_faz", "recusada", "expressao_recusada", "aba_mudou", "carregando", "pessoa_em_outra_aba", "outro",
] as const;
export type CodigoOperacao = (typeof CODIGOS_OPERACAO)[number];

/** Por que a sessão trocou de geração (as refs da leitura anterior deixaram de valer). */
export const CAUSAS_GERACAO = ["observada", "confirmada", "navegou", "invalidada", "tamanho", "desligada", "assumida"] as const;
export type CausaGeracao = (typeof CAUSAS_GERACAO)[number];

/**
 * O que a reconciliação da aba (XUM-52) encontrou antes de ler ou agir: `nenhuma` = gate, daemon e target concordavam.
 * `target_desconhecido`: a sessão ainda não tinha target confirmado (Chrome novo, depois de ligar ou de mudar a aba pela
 * vista). `aba_diferente`: o daemon anunciava outra aba ativa. `target_trocado`: a mesma aba, mas outro target do Chrome
 * (o Chrome reabriu por baixo, ou a aba foi trocada por outra com o mesmo id). `url_diferente`: a mesma aba, mas o target
 * respondia outra página. `target_sem_url`: o target não respondeu a URL. `ativa_em_branco`: a ativa era about:blank e
 * havia uma página de verdade. `sem_aba`: nenhuma aba aberta.
 */
export const DIVERGENCIAS_ABA = ["nenhuma", "target_desconhecido", "aba_diferente", "target_trocado", "url_diferente", "target_sem_url", "ativa_em_branco", "sem_aba"] as const;
export type DivergenciaAba = (typeof DIVERGENCIAS_ABA)[number];

/**
 * As recuperações que o nod faz sozinho. `religou`: o Chrome abriu de novo (com as abas guardadas, se havia).
 * `nao_religou`: tentou e falhou. `pausou_ocioso`, `cedeu_vaga` e `pausou_recursos` (o watchdog da XUM-67): fechou o
 * Chrome (os logins ficam no perfil).
 * `reabriu_login`: a aba do login tinha se perdido e voltou. `chrome_caiu`: o motor respondeu indisponível no meio de uma
 * ação. `manter_vivo_falhou`: a cutucada no Chrome de quem espera a pessoa falhou.
 */
export const RECUPERACOES = ["religou", "nao_religou", "pausou_ocioso", "cedeu_vaga", "pausou_recursos", "reabriu_login", "chrome_caiu", "manter_vivo_falhou"] as const;
export type Recuperacao = (typeof RECUPERACOES)[number];

/** O canal ao vivo (XUM-62): a web retomou o mesmo stream, recomeçou num novo, caiu por falta de heartbeat ou a fonte falhou. */
export const EVENTOS_STREAM = ["retomou", "recomecou", "caiu_sem_heartbeat", "fonte_falhou"] as const;
export type EventoStream = (typeof EVENTOS_STREAM)[number];

/** Um evento, já normalizado. `geracao`/`aba` são as da sessão no fim do evento. */
export type EventoTelemetriaNavegador = { em: number } & (
  | {
    tipo: "operacao";
    /** O nome da ferramenta do contrato (navegador_*); fora dele, `outra`. */
    ferramenta: string;
    lugar: LugarTelemetria;
    desfecho: DesfechoOperacao;
    codigo: CodigoOperacao | null;
    duracao_ms: number;
    geracao_antes: number;
    geracao: number;
    aba_antes: string | null;
    aba: string | null;
    /** Oito hex do target do Chrome em que a sessão confirmou estar; null = sem target confirmado. */
    target: string | null;
    turno_id: string | null;
  }
  | { tipo: "geracao"; causa: CausaGeracao; geracao: number; aba: string | null }
  | { tipo: "reconciliacao"; divergencia: DivergenciaAba; religou: boolean; abas: number; duracao_ms: number; geracao: number; aba: string | null; target: string | null }
  | { tipo: "fila"; lugar: LugarTelemetria; espera_ms: number; a_frente: number }
  | { tipo: "reconexao"; voltou: boolean; espera_ms: number }
  | { tipo: "recuperacao"; acao: Recuperacao; abas: number | null }
  | { tipo: "stream"; evento: EventoStream }
);

export type TipoEventoTelemetria = EventoTelemetriaNavegador["tipo"];

/** Estatística de duração de um grupo de eventos (ms, pelos eventos ainda guardados). */
export type DuracaoTelemetria = { n: number; p50_ms: number; p95_ms: number; max_ms: number };

/** O resumo dos eventos guardados de um bot: o que mais ajuda a achar a inconsistência sem ler evento por evento. */
export type ResumoTelemetriaNavegador = {
  eventos: number;
  desde: number | null;
  operacoes: { total: number; por_desfecho: Partial<Record<DesfechoOperacao, number>>; por_codigo: Partial<Record<CodigoOperacao, number>>; duracao: DuracaoTelemetria };
  /** As ferramentas mais chamadas, com as próprias durações e falhas (até 12). */
  por_ferramenta: { ferramenta: string; n: number; erros: number; duracao: DuracaoTelemetria }[];
  /** Prazos estourados: `tempo_esgotado` (nada aconteceu) separado de `efeito_desconhecido` (a ação pode ter acontecido). */
  prazos: { tempo_esgotado: number; efeito_desconhecido: number };
  /** `inconsistentes`: aba, URL ou target divergiam de verdade (fora o target ainda não confirmado de um Chrome novo). */
  reconciliacoes: { total: number; religou: number; inconsistentes: number; por_divergencia: Partial<Record<DivergenciaAba, number>> };
  geracoes: { total: number; por_causa: Partial<Record<CausaGeracao, number>> };
  fila: { esperas: number; espera: DuracaoTelemetria; a_frente_max: number };
  reconexoes: { total: number; voltou: number };
  recuperacoes: Partial<Record<Recuperacao, number>>;
  stream: Partial<Record<EventoStream, number>>;
};

/** O estado de agora da sessão, como o portão o conhece. */
export type SessaoTelemetriaNavegador = {
  estado: string;
  controle: string;
  lugar: LugarTelemetria;
  vivo: boolean;
  geracao: number;
  aba: string | null;
  target: string | null;
  abas: number;
  refs: boolean;
};

/** A resposta de GET /agentes/:id/navegador/diagnostico. `sessao` null = o bot não usou o navegador desde que o servidor subiu. */
export type DiagnosticoNavegador = {
  sessao: SessaoTelemetriaNavegador | null;
  resumo: ResumoTelemetriaNavegador;
  /** Os eventos guardados, do mais novo ao mais velho (até TELEMETRIA_EVENTOS_MAX). */
  eventos: EventoTelemetriaNavegador[];
};

/** definido em 2026-12-09 (XUM-70): 200 eventos por bot cobrem uns 10 min de trabalho intenso e cabem em ~40 KiB. */
export const TELEMETRIA_EVENTOS_MAX = 200;
