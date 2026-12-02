import type { EventoStream } from "../contracts/turno.ts";
import type { FalaDoMeio } from "./mensagem-no-meio.ts";

/**
 * Definido em 2026-12-02: comunicação fechada é publicada imediatamente, inclusive curta e antes de ferramenta.
 * `texto_bloco` vem apenas do texto público do executor; pensamento, deltas e resultados de ferramentas não entram.
 * O conjunto compartilhado com a resposta do meio impede repetição na entrega e nas rodadas da sessão viva.
 */
export type FalaPorBloco = {
  avaliar(ev: EventoStream): string | null;
};

export function criarFalaPorBloco(meio: Pick<FalaDoMeio, "falados" | "marcarFalado">): FalaPorBloco {
  return {
    avaliar(ev) {
      if (ev.tipo !== "texto_bloco" || ev.texto.trim() === "" || meio.falados.has(ev)) return null;
      meio.marcarFalado(ev);
      return ev.texto;
    },
  };
}
