import type { CausaGeracao } from "../../contracts/navegador-telemetria.ts";
import type { AbaMotor, RefLida } from "./motor-agent-browser.ts";

/**
 * Identidade estável de quem usa o navegador. No Nod, workspace é o tenant (ADR-201); dentro dele, uma tarefa tem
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

/** A chave de um contexto (workspace, tarefa ou conversa e o navegador do bot): o que a posse de cada aba guarda. */
export function chaveDoDono(d: DonoBrowserSession): string {
  return [d.workspaceId, d.recurso, d.recursoId, d.browserSessionId].join("\u0000");
}

function mesmoDono(a: DonoBrowserSession, b: DonoBrowserSession): boolean {
  return chaveDoDono(a) === chaveDoDono(b);
}

/**
 * XUM-89: quantos contextos do mesmo bot ficam guardados. Passando disto, o que foi usado há mais tempo sai e as abas dele
 * vão para `abasOrfas` (o portão as fecha): nenhuma outra conversa herda a página de quem saiu.
 */
export const CONTEXTOS_MAX = 8;

/** O que cada contexto guarda quando não está na frente: a aba dele, o target, a URL, as refs e a geração delas. */
type Retrato = {
  dono: DonoBrowserSession;
  renovadoEm: number;
  turnoId: string | null;
  abaId: string | null;
  targetId: string | null;
  url: string;
  refs: Readonly<Record<string, RefLida>> | null;
  refsPorTamanho: boolean;
  geracao: number;
  /** O estado do portão que é do contexto (a leitura, o seletor de arquivo…), opaco aqui. */
  extras: unknown;
};

/** O portão guarda e devolve o estado dele que é de cada contexto, junto com a troca. */
export type ExtrasDoContexto = { guardar(): unknown; restaurar(extras: unknown): void };

/**
 * A fonte autoritativa da página que o navegador do bot está usando (ADR-202). A aba anunciada, o target em que o daemon
 * opera e as referências da última leitura pertencem à mesma geração; trocar qualquer um invalida as referências antigas.
 *
 * XUM-89: o mesmo Chrome (mesmo perfil, mesmos logins) atende várias conversas e tarefas do bot. Cada contexto tem a sua
 * aba (ou grupo de abas: as janelas que ela abre); só um está "na frente" por vez (os campos de cima são dele) e os
 * outros ficam guardados num retrato, com as refs. Quem troca o contexto é o portão, sob a trava do bot: guarda o da
 * frente, restaura o que chegou e seleciona a aba dele no motor. Nada aqui recusa um contexto: a única exclusividade é a
 * da operação em curso (a trava) e a da pessoa no controle (o portão decide).
 */
export class BrowserSession {
  dono: DonoBrowserSession | null = null;
  /** Último uso do contexto da frente; metadado de tempo, nunca parte da identidade. */
  donoRenovadoEm = 0;
  /**
   * O turno que usou o contexto da frente por último. Só metadado: reconhece a conversa cujo turno foi promovido a tarefa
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
  /** XUM-89: as gerações saem de um contador só, para a de um contexto nunca coincidir com a de outro. */
  private contador = 0;
  /** XUM-89: os contextos que não estão na frente, pela chave. */
  private guardados = new Map<string, Retrato>();
  /** XUM-89: de quem é cada aba (id da aba no motor → chave do contexto). */
  private donosDasAbas = new Map<string, string>();
  /** XUM-89: as abas de contextos que saíram (o teto de contextos): o portão as fecha na próxima ida ao motor. */
  abasOrfas: string[] = [];
  /** QA do PR #569: a última URL vista de cada aba com dono (para reconhecer a aba reaberta depois da pausa). */
  private urlsDasAbas = new Map<string, string>();
  /**
   * QA do PR #569: as páginas de cada contexto quando o Chrome fechou (pausa, troca de lugar). O religado reabre as abas
   * guardadas, e cada uma volta ao contexto que estava nela; antes, o primeiro que chegava adotava todas e lia (ou
   * clicava) na página da outra conversa, que caía numa aba em branco.
   */
  private paginasAoDesligar: { chave: string; url: string }[] = [];

  /**
   * O contexto que chega vai para a frente. O mesmo só renova; outro guarda o da frente (com os extras do portão) e
   * restaura o retrato dele, ou começa sem aba (o portão abre uma aba nova para ele). Nunca recusa.
   */
  vincular(dono: DonoBrowserSession, agora: number, o: { turnoId?: string; extras?: ExtrasDoContexto } = {}): "vinculada" | "mesma" | "trocou" {
    if (this.dono && mesmoDono(this.dono, dono)) {
      this.renovar(agora, o.turnoId);
      return "mesma";
    }
    if (!this.dono) {
      this.dono = { ...dono };
      this.renovar(agora, o.turnoId);
      // As abas sem dono (o Chrome que já estava aberto, o religado depois da pausa) são do primeiro contexto.
      return "vinculada";
    }
    this.guardar(o.extras);
    const chave = chaveDoDono(dono);
    const r = this.guardados.get(chave);
    this.guardados.delete(chave);
    this.dono = { ...dono };
    this.donoTurnoId = r?.turnoId ?? null;
    this.abaId = r?.abaId ?? null;
    this.targetId = r?.targetId ?? null;
    this.url = r?.url ?? "";
    this.refs = r?.refs ?? null;
    this.refsPorTamanho = r?.refsPorTamanho ?? false;
    if (r) this.geracao = r.geracao;
    else this.novaGeracao(false, "assumida");
    this.renovar(agora, o.turnoId);
    o.extras?.restaurar(r?.extras ?? null);
    this.limitar();
    return "trocou";
  }

  private guardar(extras: ExtrasDoContexto | undefined): void {
    if (!this.dono) return;
    this.guardados.set(chaveDoDono(this.dono), {
      dono: this.dono, renovadoEm: this.donoRenovadoEm, turnoId: this.donoTurnoId, abaId: this.abaId, targetId: this.targetId, url: this.url,
      refs: this.refs, refsPorTamanho: this.refsPorTamanho, geracao: this.geracao, extras: extras?.guardar() ?? null,
    });
  }

  /** O teto de contextos: o usado há mais tempo sai, e as abas dele ficam para o portão fechar. */
  private limitar(): void {
    while (this.guardados.size + 1 > CONTEXTOS_MAX) {
      const velho = [...this.guardados.entries()].sort((a, b) => a[1].renovadoEm - b[1].renovadoEm)[0];
      if (!velho) return;
      this.guardados.delete(velho[0]);
      for (const [aba, chave] of this.donosDasAbas) if (chave === velho[0]) { this.donosDasAbas.delete(aba); this.abasOrfas.push(aba); }
    }
  }

  /** Quantos contextos o navegador atende agora (o da frente e os guardados). */
  contextos(): number {
    return this.guardados.size + (this.dono ? 1 : 0);
  }

  /** Os donos guardados (sem o da frente), para o portão reconhecer a conversa promovida a tarefa. */
  donosGuardados(): { dono: DonoBrowserSession; turnoId: string | null }[] {
    return [...this.guardados.values()].map((r) => ({ dono: r.dono, turnoId: r.turnoId }));
  }

  /**
   * A conversa cujo turno virou tarefa (promoção na rede, ADR-187) passa a aba à tarefa sem geração nova: é o mesmo
   * trabalho na mesma aba. Vale para o contexto da frente ou um guardado, se a tarefa ainda não tem contexto.
   */
  transferir(de: DonoBrowserSession, para: DonoBrowserSession, agora: number, turnoId?: string): boolean {
    const chaveDe = chaveDoDono(de);
    const chavePara = chaveDoDono(para);
    if (this.guardados.has(chavePara) || (this.dono && mesmoDono(this.dono, para))) return false;
    if (this.dono && mesmoDono(this.dono, de)) {
      this.dono = { ...para };
      this.renovar(agora, turnoId);
    } else {
      const r = this.guardados.get(chaveDe);
      if (!r) return false;
      this.guardados.delete(chaveDe);
      this.guardados.set(chavePara, { ...r, dono: { ...para }, renovadoEm: agora, turnoId: turnoId ?? r.turnoId });
    }
    for (const [aba, chave] of this.donosDasAbas) if (chave === chaveDe) this.donosDasAbas.set(aba, chavePara);
    return true;
  }

  /** Encerrar (ou apagar o perfil) esquece todos os contextos e a posse das abas. */
  liberarDono(): void {
    this.dono = null;
    this.donoRenovadoEm = 0;
    this.donoTurnoId = null;
    this.guardados.clear();
    this.donosDasAbas.clear();
    this.abasOrfas = [];
    this.urlsDasAbas.clear();
    this.paginasAoDesligar = [];
  }

  private renovar(agora: number, turnoId: string | undefined): void {
    this.donoRenovadoEm = agora;
    if (turnoId) this.donoTurnoId = turnoId;
  }

  // ---- XUM-89: a posse das abas -------------------------------------------------------------------------------------

  /** De quem é a aba (a chave do contexto); null = de ninguém ainda. */
  donoDaAba(abaId: string): string | null {
    return this.donosDasAbas.get(abaId) ?? null;
  }

  /** O contexto da frente é o dono desta aba (ou ela ainda é de ninguém e ele vai adotá-la). */
  ehDaFrente(abaId: string): boolean {
    const d = this.donosDasAbas.get(abaId);
    return d === undefined || (this.dono !== null && d === chaveDoDono(this.dono));
  }

  /**
   * As abas de agora: as que sumiram saem da posse; as novas ficam com quem as abriu (`abertaPor`, a janela do site) ou,
   * sem isso, com o contexto da frente (a aba que o nod abriu para ele, o Chrome que religou).
   */
  adotarAbas(abas: readonly { id: string; url?: string }[], abertaPor: (id: string) => string | null = () => null): void {
    const vivas = new Set(abas.map((a) => a.id));
    for (const id of [...this.donosDasAbas.keys()]) if (!vivas.has(id)) this.donosDasAbas.delete(id);
    for (const id of [...this.urlsDasAbas.keys()]) if (!vivas.has(id)) this.urlsDasAbas.delete(id);
    this.abasOrfas = this.abasOrfas.filter((id) => vivas.has(id));
    const frente = this.dono ? chaveDoDono(this.dono) : null;
    // A página de antes do fechamento vale até a primeira adoção depois que o contexto ganhou aba (ou saiu do teto).
    const comAba = new Set(this.donosDasAbas.values());
    this.paginasAoDesligar = this.paginasAoDesligar.filter((p) => !comAba.has(p.chave) && (p.chave === frente || this.guardados.has(p.chave)));
    // A aba reaberta vai ao contexto que estava naquela página (com duas na mesma página, uma para cada).
    const reaberta = (url: string | undefined): string | undefined => {
      const iguais = url ? this.paginasAoDesligar.filter((p) => p.url === url) : [];
      const p = iguais.find((x) => !comAba.has(x.chave)) ?? iguais[0];
      if (p) comAba.add(p.chave);
      return p?.chave;
    };
    for (const a of abas) {
      if (a.url) this.urlsDasAbas.set(a.id, a.url);
      if (this.donosDasAbas.has(a.id) || this.abasOrfas.includes(a.id)) continue;
      const origem = abertaPor(a.id);
      const dono = (origem !== null ? this.donosDasAbas.get(origem) : undefined) ?? reaberta(a.url) ?? frente;
      if (dono !== null) this.donosDasAbas.set(a.id, dono);
    }
  }

  /** Só as abas do contexto da frente (as de ninguém também, até alguém adotá-las). */
  abasDaFrente<A extends { id: string }>(abas: readonly A[]): A[] {
    return abas.filter((a) => this.ehDaFrente(a.id) && !this.abasOrfas.includes(a.id));
  }

  /** As abas que são de outro contexto (o portão sabe se o contexto novo precisa de uma aba só dele). */
  temAbaDeOutro(abas: readonly { id: string }[]): boolean {
    return abas.some((a) => !this.ehDaFrente(a.id));
  }

  /** A chave do dono guardado desta aba, para a pessoa que troca de aba no controle trazer o contexto dela à frente. */
  donoGuardadoDaAba(abaId: string): DonoBrowserSession | null {
    const chave = this.donosDasAbas.get(abaId);
    return chave === undefined ? null : this.guardados.get(chave)?.dono ?? null;
  }

  // ---- a aba e o target do contexto da frente (ADR-202) ---------------------------------------------------------------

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
    // O tamanho é do Chrome inteiro: as refs dos contextos guardados também deixam de valer.
    if (porTamanho) for (const r of this.guardados.values()) if (r.refs) { r.refs = null; r.refsPorTamanho = true; }
  }

  /** O Chrome fechou: nenhuma aba de contexto nenhum sobrevive, e o religado é adotado de novo. */
  desligar(): void {
    // Com um contexto só, o religado é todo dele, como antes. As abas que o religado já adotou (o portão desliga de novo
    // depois de reabrir as guardadas) entram de novo na lista.
    if (this.contextos() > 1) {
      for (const [aba, chave] of this.donosDasAbas) {
        const url = this.urlsDasAbas.get(aba);
        if (url && /^https?:/iu.test(url)) this.paginasAoDesligar.push({ chave, url });
      }
    } else this.paginasAoDesligar = [];
    this.urlsDasAbas.clear();
    this.abaId = null;
    this.targetId = null;
    this.url = "";
    for (const r of this.guardados.values()) { r.abaId = null; r.targetId = null; r.url = ""; r.refs = null; }
    this.donosDasAbas.clear();
    this.abasOrfas = [];
    this.novaGeracao(false, "desligada");
  }

  private novaGeracao(porTamanho: boolean, causa: CausaGeracao): void {
    this.contador = Math.max(this.contador, this.geracao) + 1;
    this.geracao = this.contador;
    this.refs = null;
    this.refsPorTamanho = porTamanho;
    try { this.aoNovaGeracao?.(causa); } catch { /* a telemetria nunca segura a sessão */ }
  }
}
