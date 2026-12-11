/**
 * XUM-64: quando a página assentou depois de uma ação do bot. Em vez de dormir um tempo fixo, o motor olha duas coisas e
 * só diz "estável" quando as duas param ao mesmo tempo, duas leituras seguidas:
 * - o DOM: nenhuma mutação de estrutura, texto ou atributo (fora `style`, que animação mexe sem parar) há QUIETUDE_MS;
 * - a rede: nenhuma requisição de documento, fetch ou XHR que a AÇÃO começou segue aberta. As que já estavam no ar antes
 *   dela, as de imagem, fonte, CSS e beacon, e as de polling (o mesmo caminho repetido antes da ação) não seguram.
 * A rede vem do CDP (`network requests` do agent-browser): ele vê a requisição começar, mas uma que falhou ou foi abortada
 * fica para sempre sem status. Quem diz que ela terminou é a página: o PerformanceObserver de recursos registra também
 * as abortadas e as recusadas (medido em 2026-12-08, Chrome 159, agent-browser 0.43.0).
 * Teto: a espera nunca vira erro. Passado o teto, a ação volta com `estavel: false` e o motivo; o bot espera de novo
 * (`navegador_esperar` sem argumentos) ou lê assim mesmo.
 */

/** medido em 2026-12-08 (openbot `settle`, 150 ms; t3 200 ms): janela sem mutação que conta como DOM parado. */
export const QUIETUDE_MS = 150;
/** definido em 2026-12-08: o que uma ação espera, no máximo, a página assentar (o prazo do comando é 30 s). */
export const TETO_ACAO_MS = 5_000;
/** definido em 2026-12-08: o `navegador_esperar` sem argumentos, no contrato de até 10 s da ferramenta. */
export const TETO_ESPERA_MS = 10_000;
/** definido em 2026-12-08: entre uma leitura e outra; cada leitura são dois comandos locais de poucos ms. */
export const INTERVALO_MS = 60;
/** definido em 2026-12-08: requisição sem status mais velha que isto, vista só pelo `esperar`, é long-poll ou já morreu. */
export const IDADE_MAX_PENDENTE_MS = 30_000;
/** definido em 2026-12-08: acima disto o histórico do CDP é limpo antes da ação (cada leitura lista tudo). */
export const HISTORICO_MAX = 300;

/** O JS da página corta a URL do recurso aqui; a do CDP é cortada igual antes de comparar. */
export const URL_MAX = 2048;
/** Os tipos do CDP que contam (documento e frame chegam como Document; o resto é recurso de página). */
const TIPOS_QUE_SEGURAM: ReadonlySet<string> = new Set(["Document", "Fetch", "XHR"]);

export type MotivoNaoAssentou = "rede" | "dom" | "carregando" | "dialogo" | "sem_sinal";
export type Assentamento = { estavel: boolean; ms: number; motivo?: MotivoNaoAssentou; pendentes?: number };

export type RequisicaoVista = { id: string; url: string; tipo: string; status: number | null; inicio: number };
/** O que a página diz de si: documento (muda na navegação), readyState, ms sem mutação e os recursos que terminaram. */
export type EstadoPagina = { documento: string; pronto: string; quietoMs: number; terminados: readonly { url: string; inicio: number }[]; agora: number };

/** A linha de base tirada antes da ação: o que já estava no ar e o que é polling. */
export type BaseQuietude = { documento: string; marco: number; antes: ReadonlySet<string>; polling: ReadonlySet<string>; daAcao: boolean };

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** As requisições do `network requests --json`, na forma medida (requestId, url, resourceType, status só com resposta). */
export function lerRequisicoes(v: unknown): RequisicaoVista[] {
  const lista = obj(v).requests;
  if (!Array.isArray(lista)) return [];
  const saida: RequisicaoVista[] = [];
  for (const x of lista) {
    const r = obj(x);
    if (typeof r.requestId !== "string" || typeof r.url !== "string") continue;
    saida.push({ id: r.requestId, url: r.url, tipo: typeof r.resourceType === "string" ? r.resourceType : "", status: num(r.status), inicio: num(r.timestamp) ?? 0 });
  }
  return saida;
}

/** Origem + caminho, sem a query: o polling costuma variar só um carimbo de tempo na query. */
export function chaveDaUrl(url: string): string {
  return url.split(/[?#]/u)[0] ?? url;
}

/** A base: ids que já existiam (não são da ação) e caminhos repetidos (polling). */
export function baseDaQuietude(o: { documento: string; marco: number; requisicoes: readonly RequisicaoVista[]; daAcao: boolean }): BaseQuietude {
  const vezes = new Map<string, number>();
  for (const r of o.requisicoes) if (TIPOS_QUE_SEGURAM.has(r.tipo)) vezes.set(chaveDaUrl(r.url), (vezes.get(chaveDaUrl(r.url)) ?? 0) + 1);
  return {
    documento: o.documento, marco: o.marco, daAcao: o.daAcao,
    antes: new Set(o.requisicoes.map((r) => r.id)),
    polling: new Set([...vezes].filter(([, n]) => n >= 2).map(([k]) => k)),
  };
}

/**
 * Quantas requisições ainda seguram a página. Na ação, só as que nasceram depois da base; no `esperar`, também as que
 * já estavam no ar, menos as velhas demais. Uma sem status terminou se a página registrou o recurso (falha e abortada
 * entram) ou, sendo o documento, se o documento já é outro.
 */
export function pendentes(base: BaseQuietude, reqs: readonly RequisicaoVista[], pagina: EstadoPagina, agoraMs: number): number {
  const terminados = new Map<string, number>();
  for (const t of pagina.terminados) {
    // O relógio da página recomeça no documento novo: o marco só separa antes/depois no mesmo documento.
    if (base.daAcao && pagina.documento === base.documento && t.inicio < base.marco) continue;
    const k = t.url.slice(0, URL_MAX);
    terminados.set(k, (terminados.get(k) ?? 0) + 1);
  }
  let n = 0;
  for (const r of reqs) {
    if (!TIPOS_QUE_SEGURAM.has(r.tipo) || r.status !== null) continue;
    if (base.polling.has(chaveDaUrl(r.url))) continue;
    if (base.daAcao ? base.antes.has(r.id) : r.inicio > 0 && agoraMs - r.inicio > IDADE_MAX_PENDENTE_MS) continue;
    if (r.tipo === "Document") { if (pagina.documento === base.documento) n++; continue; }
    const k = r.url.slice(0, URL_MAX);
    const vistos = terminados.get(k) ?? 0;
    if (vistos > 0) { terminados.set(k, vistos - 1); continue; }
    n++;
  }
  return n;
}

/** Uma leitura: estável, ou o motivo de ainda não estar. */
export function avaliarLeitura(n: number, pagina: EstadoPagina): { estavel: true } | { estavel: false; motivo: MotivoNaoAssentou } {
  if (n > 0) return { estavel: false, motivo: "rede" };
  if (pagina.pronto === "loading") return { estavel: false, motivo: "carregando" };
  if (pagina.quietoMs < QUIETUDE_MS) return { estavel: false, motivo: "dom" };
  return { estavel: true };
}

/** O que a página devolve no `eval` de leitura (JS_QUIETUDE_LER); fora da forma, null. */
export function lerEstadoPagina(v: unknown): EstadoPagina | null {
  const p = obj(v);
  if (typeof p.documento !== "string" || typeof p.pronto !== "string" || num(p.quietoMs) === null || num(p.agora) === null || !Array.isArray(p.terminados)) return null;
  const terminados = p.terminados.map(obj).filter((t) => typeof t.url === "string" && num(t.inicio) !== null).map((t) => ({ url: t.url as string, inicio: t.inicio as number }));
  return { documento: p.documento, pronto: p.pronto, quietoMs: p.quietoMs as number, terminados, agora: p.agora as number };
}

const MOTIVOS: readonly MotivoNaoAssentou[] = ["rede", "dom", "carregando", "dialogo", "sem_sinal"];
/** O assentamento que volta da máquina (ou undefined, do app de antes do XUM-64): a forma conferida, sem confiar nela. */
export function lerAssentamento(v: unknown): Assentamento | undefined {
  const a = obj(v);
  if (typeof a.estavel !== "boolean" || num(a.ms) === null) return undefined;
  const ms = Math.max(0, Math.min(600_000, Math.round(a.ms as number)));
  const motivo = MOTIVOS.find((m) => m === a.motivo);
  const p = num(a.pendentes);
  return { estavel: a.estavel, ms, ...(!a.estavel && motivo ? { motivo } : {}), ...(!a.estavel && p !== null && p > 0 ? { pendentes: Math.min(10_000, Math.round(p)) } : {}) };
}

/** A frase para o modelo quando a página não assentou no teto. */
export function instrucaoNaoAssentou(a: Assentamento): string {
  if (a.motivo === "dialogo") return "Um diálogo do site (alert, confirm ou prompt) abriu e a página espera a resposta: responda com navegador_dialogo antes de ler.";
  const porque = a.motivo === "rede" ? `${a.pendentes ?? 1} requisição(ões) que a ação abriu ainda não voltaram`
    : a.motivo === "carregando" ? "a página nova ainda está carregando"
      : a.motivo === "dom" ? "a página segue mudando (animação ou conteúdo chegando)"
        : "não deu para medir a página";
  return `A página não assentou em ${Math.round(a.ms / 100) / 10} s: ${porque}. Chame navegador_esperar sem argumentos antes de ler, ou espere o alvo/texto que você precisa.`;
}
