import { log } from "../../obs/log.ts";
import type { Db, Escopo } from "../../shared/types.ts";
import { paraCadaPessoa, type OpcoesLaco } from "./escopos-de-fundo.ts";

/** ADR-203 (regra 1, fase 2): uma volta por minuto — o despertador dispara em até ~1 min da hora marcada. */
export const INTERVALO_DESPERTADORES_MS = 60_000;

/** O laço dos despertadores da tarefa: cada pessoa dispara os seus (uma que falha não impede as outras). */
export function iniciarLacoDespertadores(p: { db: Db; disparar: (escopo: Escopo) => Promise<unknown>; intervaloMs?: number; opcoes?: OpcoesLaco }): { parar(): Promise<void> } {
  let rodando = false;
  let emVoo: Promise<unknown> | null = null;
  const tick = async () => {
    if (rodando) return;
    rodando = true;
    try {
      await paraCadaPessoa(p.db, async (escopo) => { await p.disparar(escopo); }, p.opcoes);
    } catch (e) {
      log("erro", "laco_despertadores_falhou", { erro: e instanceof Error ? e.name : "desconhecido" });
    } finally {
      rodando = false;
    }
  };
  const timer = setInterval(() => {
    if (rodando) return;
    emVoo = tick().finally(() => { emVoo = null; });
  }, p.intervaloMs ?? INTERVALO_DESPERTADORES_MS);
  return {
    async parar() {
      clearInterval(timer);
      if (emVoo) await emVoo;
    },
  };
}
