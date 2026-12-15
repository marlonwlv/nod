import { FERRAMENTAS_NAVEGADOR_DIRETAS, FERRAMENTAS_NAVEGADOR_CATALOGO } from "../contracts/ferramentas-navegador.ts";
import {
  CAUSAS_GERACAO, CODIGOS_OPERACAO, DESFECHOS_OPERACAO, DIVERGENCIAS_ABA, EVENTOS_STREAM, LUGARES_TELEMETRIA, RECUPERACOES,
  type CausaGeracao, type CodigoOperacao, type DesfechoOperacao, type DivergenciaAba, type DuracaoTelemetria, type EventoStream,
  type EventoTelemetriaNavegador, type LugarTelemetria, type Recuperacao, type ResumoTelemetriaNavegador,
} from "../contracts/navegador-telemetria.ts";

/**
 * Telemetria do navegador (XUM-70), a parte pura: remontar cada evento só com campos de conjunto fechado (nada do site
 * passa), classificar o resultado de uma ferramenta e resumir os eventos guardados. Quem guarda e loga é o adaptador
 * src/adapters/navegador/telemetria.ts.
 */

const TAB_ID = /^t[1-9]\d{0,8}$/u;
const HEX = /^[0-9a-f]{8,64}$/iu;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** definido em 2026-12-09 (XUM-70): nenhuma espera do navegador passa de 10 min (o prazo mais longo é 60 s); acima é lixo. */
const MS_MAX = 600_000;
const CONTAGEM_MAX = 1_000_000;

const de = <T extends string>(lista: readonly T[], v: unknown): T | null => (typeof v === "string" && (lista as readonly string[]).includes(v) ? v as T : null);

/** O id da aba do agent-browser (`t1`); qualquer outra coisa vira null (nunca uma URL ou um título no lugar do id). */
export function abaSegura(v: unknown): string | null {
  return typeof v === "string" && TAB_ID.test(v) ? v : null;
}

/**
 * O target confirmado: oito hex do id do CDP (o bastante para correlacionar eventos), o id da aba quando o motor usa a aba
 * como target, `opaco` quando há target num formato que não reconhecemos (não some: "sem target" é outra coisa).
 */
export function targetCurto(v: unknown): string | null {
  if (typeof v !== "string" || v === "") return null;
  if (HEX.test(v)) return v.slice(0, 8).toLowerCase();
  return TAB_ID.test(v) ? v : "opaco";
}

const turnoSeguro = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null);

export function ferramentaSegura(v: unknown): string {
  return typeof v === "string" && (Object.hasOwn(FERRAMENTAS_NAVEGADOR_DIRETAS, v) || Object.hasOwn(FERRAMENTAS_NAVEGADOR_CATALOGO, v) || v === "navegador_rodar_script") ? v : "outra";
}

const ms = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(MS_MAX, Math.max(0, Math.round(v))) : 0);
const contagem = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(CONTAGEM_MAX, Math.max(0, Math.trunc(v))) : 0);
const lugar = (v: unknown): LugarTelemetria => de(LUGARES_TELEMETRIA, v) ?? "nod";

/**
 * Remonta o evento com os campos do contrato e nada mais: chave desconhecida some, string fora do conjunto vira o valor
 * neutro (`outro`, `outra`, null), número sai inteiro e limitado. Tipo desconhecido devolve null (o evento não é guardado).
 */
export function normalizarEventoNavegador(cru: unknown, em: number): EventoTelemetriaNavegador | null {
  if (typeof cru !== "object" || cru === null) return null;
  const e = cru as Record<string, unknown>;
  const quando = Number.isFinite(em) ? Math.max(0, Math.trunc(em)) : 0;
  switch (e.tipo) {
    case "operacao": {
      const desfecho: DesfechoOperacao = de(DESFECHOS_OPERACAO, e.desfecho) ?? "erro";
      return {
        em: quando, tipo: "operacao", ferramenta: ferramentaSegura(e.ferramenta), lugar: lugar(e.lugar), desfecho,
        // Sem código (aprovação pendente, negação) fica null; código que não é do conjunto vira `outro`, nunca o texto.
        codigo: desfecho === "ok" || e.codigo === null || e.codigo === undefined ? null : de(CODIGOS_OPERACAO, e.codigo) ?? "outro",
        duracao_ms: ms(e.duracao_ms), geracao_antes: contagem(e.geracao_antes), geracao: contagem(e.geracao),
        aba_antes: abaSegura(e.aba_antes), aba: abaSegura(e.aba), target: targetCurto(e.target), turno_id: turnoSeguro(e.turno_id),
      };
    }
    case "geracao": {
      const causa = de(CAUSAS_GERACAO, e.causa);
      return causa ? { em: quando, tipo: "geracao", causa, geracao: contagem(e.geracao), aba: abaSegura(e.aba) } : null;
    }
    case "reconciliacao": {
      const divergencia = de(DIVERGENCIAS_ABA, e.divergencia);
      if (!divergencia) return null;
      return { em: quando, tipo: "reconciliacao", divergencia, religou: e.religou === true, abas: contagem(e.abas), duracao_ms: ms(e.duracao_ms), geracao: contagem(e.geracao), aba: abaSegura(e.aba), target: targetCurto(e.target) };
    }
    case "fila":
      return { em: quando, tipo: "fila", lugar: lugar(e.lugar), espera_ms: ms(e.espera_ms), a_frente: contagem(e.a_frente) };
    case "reconexao":
      return { em: quando, tipo: "reconexao", voltou: e.voltou === true, espera_ms: ms(e.espera_ms) };
    case "recuperacao": {
      const acao = de(RECUPERACOES, e.acao);
      return acao ? { em: quando, tipo: "recuperacao", acao, abas: typeof e.abas === "number" ? contagem(e.abas) : null } : null;
    }
    case "stream": {
      const evento = de(EVENTOS_STREAM, e.evento);
      return evento ? { em: quando, tipo: "stream", evento } : null;
    }
    default:
      return null;
  }
}

/** O resultado de uma ferramenta do navegador, na forma em que o portão o devolve ao executor (`ResultadoChamada`). */
export type ResultadoParaTelemetria = Readonly<Record<string, unknown>>;

const CODIGO_DO_ESTADO: Readonly<Record<string, CodigoOperacao>> = { na_fila: "na_fila", pessoa_no_controle: "pessoa_no_controle", aguardando_pessoa: "aguardando_pessoa", pessoa_em_outra_aba: "pessoa_em_outra_aba" };

function chaveDoConteudo(conteudo: string, chave: "erro" | "estado"): string | null {
  try {
    const v = (JSON.parse(conteudo) as Record<string, unknown> | null)?.[chave];
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Desfecho e código de uma chamada, sem ler o conteúdo da página: o JSON só é lido quando a chamada é erro (curto, frase
 * fixa do portão) ou quando começa pelo `estado` de espera do portão. Uma leitura bem-sucedida (até 200 mil caracteres)
 * nunca é analisada.
 */
export function desfechoDoResultado(r: ResultadoParaTelemetria): { desfecho: DesfechoOperacao; codigo: CodigoOperacao | null } {
  if (typeof r.aguardar === "string") return { desfecho: "aguardando_aprovacao", codigo: null };
  if (r.ok === false) return { desfecho: "negada", codigo: null };
  const conteudo = typeof r.conteudo === "string" ? r.conteudo : "";
  if (r.isError === true) {
    const erro = chaveDoConteudo(conteudo, "erro");
    return { desfecho: erro === "espera" ? "espera" : "erro", codigo: de(CODIGOS_OPERACAO, erro) ?? "outro" };
  }
  if (conteudo.startsWith("{\"estado\":")) {
    const estado = chaveDoConteudo(conteudo, "estado");
    const codigo = estado ? CODIGO_DO_ESTADO[estado] : undefined;
    if (codigo) return { desfecho: "espera", codigo };
  }
  return { desfecho: "ok", codigo: null };
}

/**
 * O que a reconciliação da aba encontrou (a mesma ordem de decisão de `reconciliarAbaAtiva`): a sessão de antes (aba e
 * target confirmados), a ativa que o daemon anunciou, a escolhida (uma página de verdade no lugar de about:blank) e a URL
 * que o target respondeu.
 */
export function divergenciaDaAba(p: {
  sessao: { abaId: string | null; targetId: string | null };
  anunciada: { id: string; url: string } | null;
  escolhida: { id: string; url: string; targetId?: string } | null;
  urlDoTarget: string;
}): DivergenciaAba {
  if (!p.escolhida) return "sem_aba";
  if (p.anunciada?.id !== p.escolhida.id && (!p.anunciada || p.anunciada.url === "about:blank")) return "ativa_em_branco";
  if (p.sessao.targetId === null) return "target_desconhecido";
  if (p.sessao.abaId !== p.escolhida.id) return "aba_diferente";
  if (p.escolhida.targetId !== undefined && p.escolhida.targetId !== p.sessao.targetId) return "target_trocado";
  if (p.urlDoTarget === "") return "target_sem_url";
  return p.urlDoTarget === p.escolhida.url ? "nenhuma" : "url_diferente";
}

/** As divergências que mostram estado inconsistente de verdade (a sessão sem target ainda não é inconsistência). */
export const DIVERGENCIAS_INCONSISTENTES: ReadonlySet<DivergenciaAba> = new Set(["aba_diferente", "target_trocado", "url_diferente", "target_sem_url", "ativa_em_branco"]);

/** p50/p95/máximo pelo posto mais próximo (sem interpolar: o número é sempre uma duração que aconteceu). */
export function duracaoDe(valores: readonly number[]): DuracaoTelemetria {
  if (!valores.length) return { n: 0, p50_ms: 0, p95_ms: 0, max_ms: 0 };
  const v = [...valores].sort((a, b) => a - b);
  const posto = (p: number) => v[Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1))]!;
  return { n: v.length, p50_ms: posto(0.5), p95_ms: posto(0.95), max_ms: v[v.length - 1]! };
}

const somar = <K extends string>(r: Partial<Record<K, number>>, k: K): void => { r[k] = (r[k] ?? 0) + 1; };

/** definido em 2026-12-09 (XUM-70): o resumo lista as 12 ferramentas mais chamadas; o resto fica nos eventos. */
const FERRAMENTAS_NO_RESUMO = 12;

export function resumirTelemetria(eventos: readonly EventoTelemetriaNavegador[]): ResumoTelemetriaNavegador {
  const r: ResumoTelemetriaNavegador = {
    eventos: eventos.length,
    desde: eventos.length ? Math.min(...eventos.map((e) => e.em)) : null,
    operacoes: { total: 0, por_desfecho: {}, por_codigo: {}, duracao: duracaoDe([]) },
    por_ferramenta: [],
    prazos: { tempo_esgotado: 0, efeito_desconhecido: 0 },
    reconciliacoes: { total: 0, religou: 0, inconsistentes: 0, por_divergencia: {} },
    geracoes: { total: 0, por_causa: {} },
    fila: { esperas: 0, espera: duracaoDe([]), a_frente_max: 0 },
    reconexoes: { total: 0, voltou: 0 },
    recuperacoes: {},
    stream: {},
  };
  const duracoes: number[] = [];
  const esperas: number[] = [];
  const porFerramenta = new Map<string, { n: number; erros: number; d: number[] }>();
  for (const e of eventos) {
    switch (e.tipo) {
      case "operacao": {
        r.operacoes.total++;
        somar<DesfechoOperacao>(r.operacoes.por_desfecho, e.desfecho);
        if (e.codigo) somar<CodigoOperacao>(r.operacoes.por_codigo, e.codigo);
        if (e.codigo === "tempo_esgotado") r.prazos.tempo_esgotado++;
        if (e.codigo === "efeito_desconhecido") r.prazos.efeito_desconhecido++;
        duracoes.push(e.duracao_ms);
        const f = porFerramenta.get(e.ferramenta) ?? { n: 0, erros: 0, d: [] };
        f.n++;
        if (e.desfecho === "erro") f.erros++;
        f.d.push(e.duracao_ms);
        porFerramenta.set(e.ferramenta, f);
        break;
      }
      case "geracao":
        r.geracoes.total++;
        somar<CausaGeracao>(r.geracoes.por_causa, e.causa);
        break;
      case "reconciliacao":
        r.reconciliacoes.total++;
        if (e.religou) r.reconciliacoes.religou++;
        if (DIVERGENCIAS_INCONSISTENTES.has(e.divergencia)) r.reconciliacoes.inconsistentes++;
        somar<DivergenciaAba>(r.reconciliacoes.por_divergencia, e.divergencia);
        break;
      case "fila":
        r.fila.esperas++;
        esperas.push(e.espera_ms);
        r.fila.a_frente_max = Math.max(r.fila.a_frente_max, e.a_frente);
        break;
      case "reconexao":
        r.reconexoes.total++;
        if (e.voltou) r.reconexoes.voltou++;
        break;
      case "recuperacao":
        somar<Recuperacao>(r.recuperacoes, e.acao);
        break;
      case "stream":
        somar<EventoStream>(r.stream, e.evento);
        break;
    }
  }
  r.operacoes.duracao = duracaoDe(duracoes);
  r.fila.espera = duracaoDe(esperas);
  r.por_ferramenta = [...porFerramenta.entries()]
    .map(([ferramenta, f]) => ({ ferramenta, n: f.n, erros: f.erros, duracao: duracaoDe(f.d) }))
    .sort((a, b) => b.n - a.n || (a.ferramenta < b.ferramenta ? -1 : 1))
    .slice(0, FERRAMENTAS_NO_RESUMO);
  return r;
}
