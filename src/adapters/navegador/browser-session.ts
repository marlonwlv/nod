import type { CausaGeracao } from "../../contracts/navegador-telemetria.ts";
import type { AbaMotor, RefLida } from "./motor-agent-browser.ts";

/**
 * Identidade estável de quem possui o navegador. No Nod, workspace é o tenant (ADR-201); dentro dele, uma tarefa tem
 * precedência sobre a conversa que a hospeda. O id do turno e a sessão do provedor não entram nesta identidade.
 */
export type DonoBrowserSession = {
  workspaceId: string;
  recurso: "tarefa" | "conversa";
  recursoId: string;
  browserSessionId: string;
};

export function donoDaBrowserSession(p: { tenantId: string; agenteId: string; conversaId: string; trabalhoId?: string | null }): DonoBrowserSession {
  return {
    workspaceId: p.tenantId,
    recurso: p.trabalhoId ? "tarefa" : "conversa",
    recursoId: p.trabalhoId ?? p.conversaId,
    browserSessionId: p.agenteId,
  };
}

/** Quanto tempo sem uso o dono segura o navegador contra outro contexto (XUM-59). */
export const LEASE_DONO_MS = 15 * 60_000;

function mesmoDono(a: DonoBrowserSession, b: DonoBrowserSession): boolean {
  return a.workspaceId === b.workspaceId && a.recurso === b.recurso && a.recursoId === b.recursoId && a.browserSessionId === b.browserSessionId;
}

/**
 * A fonte autoritativa da página que o navegador do bot está usando. A aba anunciada, o target em que o daemon opera e
 * as referências da última leitura pertencem à mesma geração; trocar qualquer um invalida as referências antigas.
 */
export class BrowserSession {
  dono: DonoBrowserSession | null = null;
  /** Último uso do dono atual (heartbeat do lease); metadado de tempo, nunca parte da identidade. */
  donoRenovadoEm = 0;
  /** A última devolução da pessoa que já renovou o lease (o id do pedido ou o instante da devolução). */
  private ultimaRetomada: string | null = null;
  /**
   * O turno que renovou o lease por último. Só metadado: reconhece a conversa cujo turno foi promovido a tarefa
   * (`transferir`); nunca entra em `mesmoDono`.
   */
  donoTurnoId: string | null = null;
  geracao = 0;
  abaId: string | null = null;
  targetId: string | null = null;
  url = "";
  refs: Readonly<Record<string, RefLida>> | null = null;
  refsPorTamanho = false;
  /** XUM-70: avisado a cada geração nova, com a causa (a telemetria do portão). Falhar aqui nunca impede a troca. */
  aoNovaGeracao: ((causa: CausaGeracao) => void) | null = null;

  /**
   * O primeiro contexto prende a sessão; turnos seguintes do mesmo contexto só renovam o lease. Outro contexto é recusado
   * enquanto o lease vive; vencido, ele assume explicitamente: nova geração, refs antigas invalidadas. `ocupada` (a sessão
   * espera a pessoa: pedido aberto, ela no controle ou gravando) segura o dono mesmo com o lease vencido, porque quem está
   * mexendo é a pessoa, não o bot, e nenhum turno renova o lease nesse meio tempo.
   */
  vincular(dono: DonoBrowserSession, agora: number, o: { leaseMs?: number; ocupada?: boolean; turnoId?: string } = {}): "vinculada" | "mesma" | "assumida" | "outro_dono" {
    if (this.dono && mesmoDono(this.dono, dono)) {
      this.renovar(agora, o.turnoId);
      return "mesma";
    }
    if (this.dono && (o.ocupada === true || agora - this.donoRenovadoEm < (o.leaseMs ?? LEASE_DONO_MS))) return "outro_dono";
    const assumiu = this.dono !== null;
    this.dono = { ...dono };
    this.renovar(agora, o.turnoId);
    if (assumiu) this.novaGeracao(false, "assumida");
    return assumiu ? "assumida" : "vinculada";
  }

  /**
   * A conversa cujo turno virou tarefa (promoção na rede, ADR-187) passa o navegador à tarefa sem geração nova: é o mesmo
   * trabalho na mesma aba. Só vale se o dono ainda for `de` (quem confere a promoção espera o banco no meio).
   */
  transferir(de: DonoBrowserSession, para: DonoBrowserSession, agora: number, turnoId?: string): boolean {
    if (!this.dono || !mesmoDono(this.dono, de)) return false;
    this.dono = { ...para };
    this.renovar(agora, turnoId);
    return true;
  }

  /** Só o encerramento explícito (ou o lease vencido) libera o navegador para outro contexto; pausa e fim de turno não. */
  liberarDono(): void {
    this.dono = null;
    this.donoRenovadoEm = 0;
    this.donoTurnoId = null;
  }

  /**
   * A pessoa devolveu a sessão ao bot (respondeu o pedido ou devolveu o controle): o dono ganha um lease inteiro para a
   * retomada, em vez de herdar o relógio de antes da espera. Uma vez por chave, para que tentativas de outro contexto não
   * prendam a sessão para sempre.
   */
  renovarParaRetomar(agora: number, chave: string): void {
    if (!this.dono || this.ultimaRetomada === chave) return;
    this.ultimaRetomada = chave;
    this.donoRenovadoEm = agora;
  }

  private renovar(agora: number, turnoId: string | undefined): void {
    this.donoRenovadoEm = agora;
    if (turnoId) this.donoTurnoId = turnoId;
  }

  /** Observação da UI/stream: escolhe a aba, mas não presume que o daemon já está preso no target dela. */
  observar(aba: Pick<AbaMotor, "id" | "url"> | null): boolean {
    const abaId = aba?.id ?? null;
    const url = aba?.url ?? "";
    if (abaId === this.abaId && url === this.url) return false;
    this.abaId = abaId;
    this.targetId = null;
    this.url = url;
    this.novaGeracao(false, "observada");
    return true;
  }

  /** Registra a aba/target que o motor confirmou. Devolve true quando nasceu uma geração nova. */
  confirmar(aba: Pick<AbaMotor, "id" | "url" | "targetId"> | null, urlDoTarget: string): boolean {
    const abaId = aba?.id ?? null;
    const targetId = aba?.targetId ?? abaId;
    const url = urlDoTarget || aba?.url || "";
    if (abaId === this.abaId && targetId === this.targetId && url === this.url) return false;
    this.abaId = abaId;
    this.targetId = targetId;
    this.url = url;
    this.novaGeracao(false, "confirmada");
    return true;
  }

  /** Atualiza somente a URL do target já confirmado; navegação na mesma aba também cria uma geração. */
  confirmarUrl(url: string): boolean {
    if (!url || url === this.url) return false;
    this.url = url;
    this.novaGeracao(false, "navegou");
    return true;
  }

  registrarLeitura(url: string, refs: Readonly<Record<string, RefLida>>): void {
    this.confirmarUrl(url);
    this.refs = refs;
    this.refsPorTamanho = false;
  }

  /** Invalida tudo que foi produzido na geração anterior, sem inventar outra aba ou target. */
  invalidar(porTamanho = false): void {
    this.novaGeracao(porTamanho, porTamanho ? "tamanho" : "invalidada");
  }

  desligar(): void {
    this.abaId = null;
    this.targetId = null;
    this.url = "";
    this.novaGeracao(false, "desligada");
  }

  private novaGeracao(porTamanho: boolean, causa: CausaGeracao): void {
    this.geracao += 1;
    this.refs = null;
    this.refsPorTamanho = porTamanho;
    try { this.aoNovaGeracao?.(causa); } catch { /* a telemetria nunca segura a sessão */ }
  }
}
