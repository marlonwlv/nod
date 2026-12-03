import type { EventoStream } from "../contracts/turno.ts";
import type { FalaDoMeio } from "./mensagem-no-meio.ts";

/**
 * Definido em 2026-12-02 (XUM-35): uma fala completa destinada à pessoa sai assim que o executor a fecha,
 * inclusive antes de ferramenta e qualquer que seja seu tamanho. Não espera outro bloco nem o fim do turno.
 * Deltas e raciocínio nunca entram aqui. Sala e bastidores continuam decididos pelo driver.
 * O mesmo evento fica em `falados` para a entrega não repetir o que já foi enviado.
 */
export type FalaPorBloco = {
  avaliar(ev: EventoStream): string | null;
};

export function criarFalaPorBloco(meio: Pick<FalaDoMeio, "falados" | "marcarFalado">): FalaPorBloco {
  return {
    avaliar(ev) {
      if (ev.tipo !== "texto_bloco" || meio.falados.has(ev) || ev.texto.trim() === "") return null;
      meio.marcarFalado(ev);
      return ev.texto;
    },
  };
}
