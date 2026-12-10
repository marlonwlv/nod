import { TELEMETRIA_EVENTOS_MAX, type DiagnosticoNavegador, type EventoTelemetriaNavegador } from "../../contracts/navegador-telemetria.ts";
import { DIVERGENCIAS_INCONSISTENTES, normalizarEventoNavegador, resumirTelemetria } from "../../domain/navegador-telemetria.ts";
import { log, type Nivel } from "../../obs/log.ts";

/**
 * A telemetria da sessão do navegador de cada bot (XUM-70): guarda os últimos eventos em memória, por bot, para a rota de
 * diagnóstico, e loga os que importam numa linha `navegador_telemetria`. Todo evento passa por
 * `normalizarEventoNavegador` antes de ser guardado ou logado: o que não é do contrato não sai daqui.
 *
 * Em memória, como o resto do estado do portão: um reinício recomeça vazio (a sessão também recomeça "desligada"). O log
 * fica no Cloud Logging pelo prazo dele.
 *
 * O que vira linha de log (o resto só fica guardado): toda operação; a reconciliação que religou ou achou divergência de
 * verdade; a espera na fila de 1 s ou mais; reconexão, recuperação e evento do stream. A geração nova não vira linha
 * (são várias por minuto): aparece no `geracao` da operação e nos eventos guardados.
 */

/** O evento antes de normalizar: o tipo e os campos dele, sem o instante (quem registra põe o relógio). */
export type EventoCru = { tipo: EventoTelemetriaNavegador["tipo"] } & Record<string, unknown>;

export type Logar = (nivel: Nivel, evento: string, campos: Record<string, unknown>) => void;

export type TelemetriaNavegador = {
  /** Registra um evento do bot. Nunca lança: telemetria quebrada não pode quebrar o navegador. */
  registrar(agenteId: string, evento: EventoCru): void;
  /** Os eventos guardados do bot, do mais novo ao mais velho, e o resumo deles. */
  diagnostico(agenteId: string): Omit<DiagnosticoNavegador, "sessao">;
  /** Quantos bots têm eventos guardados (o teste confere o teto). */
  bots(): number;
};

/** definido em 2026-12-09 (XUM-70): até 256 bots com eventos guardados (~60 KiB cada); o que ficou mais tempo parado sai. */
export const TELEMETRIA_BOTS_MAX = 256;
/**
 * definido em 2026-12-09 (XUM-70): a fila só guarda a espera de 50 ms ou mais, ou com alguém na frente. Cada ferramenta
 * passa várias vezes pela fila sem esperar nada; guardar essas tiraria do anel os eventos que explicam o problema.
 */
export const FILA_GUARDA_MS = 50;
/** definido em 2026-12-09 (XUM-70): a espera na fila que vira linha de log (abaixo disso, só fica guardada). */
export const FILA_LOGA_MS = 1_000;

const AVISO: ReadonlySet<string> = new Set(["tempo_esgotado", "efeito_desconhecido", "indisponivel", "acao_falhou"]);

function linhaDoLog(e: EventoTelemetriaNavegador): Nivel | null {
  switch (e.tipo) {
    case "operacao": return e.codigo && AVISO.has(e.codigo) ? "aviso" : "info";
    case "geracao": return null;
    case "reconciliacao": return DIVERGENCIAS_INCONSISTENTES.has(e.divergencia) ? "aviso" : e.religou ? "info" : null;
    case "fila": return e.espera_ms >= FILA_LOGA_MS ? "aviso" : null;
    case "reconexao": return e.voltou ? "info" : "aviso";
    case "recuperacao": return e.acao === "nao_religou" || e.acao === "chrome_caiu" || e.acao === "manter_vivo_falhou" ? "aviso" : "info";
    case "stream": return e.evento === "retomou" || e.evento === "recomecou" ? "info" : "aviso";
  }
}

export function criarTelemetriaNavegador(o: { agora?: () => number; logar?: Logar; eventosMax?: number; botsMax?: number } = {}): TelemetriaNavegador {
  const agora = o.agora ?? Date.now;
  const logar = o.logar ?? log;
  const eventosMax = Math.max(1, o.eventosMax ?? TELEMETRIA_EVENTOS_MAX);
  const botsMax = Math.max(1, o.botsMax ?? TELEMETRIA_BOTS_MAX);
  /** Por bot, do mais velho ao mais novo. A ordem do Map é a do uso: o primeiro é o que ficou mais tempo sem evento. */
  const porBot = new Map<string, EventoTelemetriaNavegador[]>();

  return {
    registrar(agenteId, cru) {
      try {
        const e = normalizarEventoNavegador(cru, agora());
        if (!e || (e.tipo === "fila" && e.a_frente === 0 && e.espera_ms < FILA_GUARDA_MS)) return;
        const lista = porBot.get(agenteId) ?? [];
        porBot.delete(agenteId);
        lista.push(e);
        if (lista.length > eventosMax) lista.splice(0, lista.length - eventosMax);
        porBot.set(agenteId, lista);
        while (porBot.size > botsMax) porBot.delete(porBot.keys().next().value!);
        const nivel = linhaDoLog(e);
        if (nivel) {
          // Revisão do XUM-70: o `evento` do stream iria por cima do nome da linha (o `log` espalha os campos depois de
          // `evento`), e a linha sairia como "retomou" em vez de navegador_telemetria. No log ele vira `evento_stream`.
          const { em: _em, ...campos } = e;
          const semColisao = campos.tipo === "stream" ? { tipo: campos.tipo, evento_stream: campos.evento } : campos;
          logar(nivel, "navegador_telemetria", { agente_id: agenteId, ...semColisao });
        }
      } catch {
        // Nunca derruba o navegador; também não loga (o log é o que pode ter falhado).
      }
    },
    diagnostico(agenteId) {
      const eventos = [...(porBot.get(agenteId) ?? [])].reverse();
      return { resumo: resumirTelemetria(eventos), eventos };
    },
    bots: () => porBot.size,
  };
}
