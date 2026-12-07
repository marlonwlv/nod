import type { AbaMotor, RefLida } from "./motor-agent-browser.ts";

/**
 * A fonte autoritativa da página que o navegador do bot está usando. A aba anunciada, o target em que o daemon opera e
 * as referências da última leitura pertencem à mesma geração; trocar qualquer um invalida as referências antigas.
 */
export class BrowserSession {
  geracao = 0;
  abaId: string | null = null;
  targetId: string | null = null;
  url = "";
  refs: Readonly<Record<string, RefLida>> | null = null;
  refsPorTamanho = false;

  /** Observação da UI/stream: escolhe a aba, mas não presume que o daemon já está preso no target dela. */
  observar(aba: Pick<AbaMotor, "id" | "url"> | null): boolean {
    const abaId = aba?.id ?? null;
    const url = aba?.url ?? "";
    if (abaId === this.abaId && url === this.url) return false;
    this.abaId = abaId;
    this.targetId = null;
    this.url = url;
    this.novaGeracao(false);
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
    this.novaGeracao(false);
    return true;
  }

  /** Atualiza somente a URL do target já confirmado; navegação na mesma aba também cria uma geração. */
  confirmarUrl(url: string): boolean {
    if (!url || url === this.url) return false;
    this.url = url;
    this.novaGeracao(false);
    return true;
  }

  registrarLeitura(url: string, refs: Readonly<Record<string, RefLida>>): void {
    this.confirmarUrl(url);
    this.refs = refs;
    this.refsPorTamanho = false;
  }

  /** Invalida tudo que foi produzido na geração anterior, sem inventar outra aba ou target. */
  invalidar(porTamanho = false): void {
    this.novaGeracao(porTamanho);
  }

  desligar(): void {
    this.abaId = null;
    this.targetId = null;
    this.url = "";
    this.novaGeracao(false);
  }

  private novaGeracao(porTamanho: boolean): void {
    this.geracao += 1;
    this.refs = null;
    this.refsPorTamanho = porTamanho;
  }
}
