import {
  type Assentamento, avaliarLeitura, baseDaQuietude, type BaseQuietude, HISTORICO_MAX, INTERVALO_MS, lerEstadoPagina, lerRequisicoes,
  type MotivoNaoAssentou, pendentes, type RequisicaoVista,
} from "../../domain/navegador-quietude.ts";

/**
 * XUM-64: o laço que espera a página assentar (regras em `src/domain/navegador-quietude.ts`). Fica fora do motor para o
 * teste correr com relógio e comandos falsos; o motor dá o `eval` de leitura e o `network requests` do agent-browser.
 */

/**
 * O JS fixo da página. Um só observador por documento, guardado num Symbol (não aparece em `Object.keys(window)`), que o
 * `desligar` desfaz. A navegação leva tudo junto com o documento velho; a primeira leitura no novo instala de novo.
 * O `style` fica de fora: animação por JS mexe nele a cada quadro e nunca deixaria a página "parada".
 */
export function jsQuietude(modo: "iniciar" | "ler" | "desligar"): string {
  return `(() => { const k = Symbol.for('nod.quietude'); const w = window; let q = w[k];
  if (${modo === "desligar"}) { if (q) { try { q.mo.disconnect(); } catch (e) {} try { if (q.po) q.po.disconnect(); } catch (e) {} delete w[k]; } return true; }
  if (!q) { q = { ultima: performance.now(), fim: [] };
    q.mo = new MutationObserver((rs) => { for (const r of rs) if (r.type !== 'attributes' || r.attributeName !== 'style') { q.ultima = performance.now(); return; } });
    q.mo.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    try { q.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest') { q.fim.push({ url: String(e.name).slice(0, 2048), inicio: e.startTime }); if (q.fim.length > 500) q.fim.shift(); } }); q.po.observe({ type: 'resource', buffered: true }); } catch (e) {}
    Object.defineProperty(w, k, { value: q, configurable: true }); }
  if (${modo === "iniciar"}) q.ultima = performance.now();
  return { documento: String(performance.timeOrigin), pronto: document.readyState, quietoMs: performance.now() - q.ultima, agora: performance.now(), terminados: q.fim.slice() }; })()`;
}

/**
 * Cada leitura recebe o prazo que sobra do teto (`prazoMs`, nunca maior que o próprio da porta): a página com o JS
 * ocupado prende o `eval`, e uma leitura que começa no fim do teto não pode passar dele em segundos (revisão do XUM-64).
 */
export type PortaQuietude = {
  /** O `eval` de leitura (prazo curto: a página ocupada prende o eval e não pode prender a ação). */
  avaliar: (js: string, prazoMs?: number) => Promise<unknown>;
  /** `network requests` (o histórico do CDP desde a última limpeza). */
  requisicoes: (prazoMs?: number) => Promise<unknown>;
  /** `network requests --clear`. */
  limpar: (prazoMs?: number) => Promise<unknown>;
  /** `dialog status`: com um diálogo aberto, a página espera a resposta, não a rede. */
  dialogoAberto: (prazoMs?: number) => Promise<boolean>;
  agora: () => number;
  dormir: (ms: number) => Promise<void>;
};

/** A linha de base, antes da ação; null quando não deu para medir (a ação roda igual, sem assentamento). */
export async function baseDaPagina(p: PortaQuietude, daAcao: boolean): Promise<BaseQuietude | null> {
  try {
    const pagina = lerEstadoPagina(await p.avaliar(jsQuietude("iniciar")));
    if (!pagina) return null;
    let reqs: RequisicaoVista[] = lerRequisicoes(await p.requisicoes());
    // Cada leitura lista o histórico inteiro; grande demais, começa do zero (perde só a pista de polling antiga).
    if (daAcao && reqs.length > HISTORICO_MAX) { await p.limpar(); reqs = []; }
    return baseDaQuietude({ documento: pagina.documento, marco: pagina.agora, requisicoes: reqs, daAcao });
  } catch {
    return null;
  }
}

/** definido em 2026-12-08 (revisão do XUM-64): o menor prazo de uma leitura no fim do teto e o do `desligar`, depois dele. */
export const LEITURA_MIN_MS = 250;
export const DESLIGAR_MS = 500;

/** Espera até a página assentar (duas leituras quietas seguidas) ou o teto passar. Nunca lança. */
export async function aguardarQuietude(p: PortaQuietude, base: BaseQuietude, tetoMs: number): Promise<Assentamento> {
  const inicio = p.agora();
  const fim = inicio + Math.max(0, tetoMs);
  const resta = () => Math.max(LEITURA_MIN_MS, fim - p.agora());
  let seguidas = 0;
  let motivo: MotivoNaoAssentou = "sem_sinal";
  let abertas = 0;
  try {
    if (await p.dialogoAberto(resta()).catch(() => false)) return { estavel: false, ms: p.agora() - inicio, motivo: "dialogo" };
    for (;;) {
      const leitura = await Promise.all([p.avaliar(jsQuietude("ler"), resta()), p.requisicoes(resta())]).catch(() => null);
      const pagina = leitura ? lerEstadoPagina(leitura[0]) : null;
      if (leitura && pagina) {
        abertas = pendentes(base, lerRequisicoes(leitura[1]), pagina, p.agora());
        const a = avaliarLeitura(abertas, pagina);
        if (a.estavel) {
          if (++seguidas >= 2) {
            const ms = p.agora() - inicio;
            // Assentou: nada relevante segue aberto. Limpar mantém cada leitura da próxima ação só com o que veio depois;
            // o polling volta a se repetir antes dela e segue reconhecido.
            await p.limpar(DESLIGAR_MS).catch(() => undefined);
            return { estavel: true, ms };
          }
        }
        else { seguidas = 0; motivo = a.motivo; }
      } else {
        // O eval falha na hora com um alert/confirm/prompt aberto (medido em 2026-12-08, Chrome 159, agent-browser
        // 0.43.0): o diálogo que a ação abriu no meio da espera volta como diálogo, não como "sem medida" no teto.
        if (await p.dialogoAberto(resta()).catch(() => false)) return { estavel: false, ms: p.agora() - inicio, motivo: "dialogo" };
        // Navegação no meio (o contexto do eval morreu) ou o CDP não respondeu: ainda não dá para dizer que parou.
        seguidas = 0;
        motivo = "sem_sinal";
      }
      if (p.agora() + INTERVALO_MS > fim) break;
      await p.dormir(INTERVALO_MS);
    }
    return { estavel: false, ms: p.agora() - inicio, motivo, ...(motivo === "rede" && abertas > 0 ? { pendentes: abertas } : {}) };
  } finally {
    await p.avaliar(jsQuietude("desligar"), DESLIGAR_MS).catch(() => undefined);
  }
}
