import { log } from "../../obs/log.ts";
import type { ServicoWorkspaces } from "../../use-cases/workspaces-time.ts";

/** definido em 2026-12-01 (ADA-252): o lembrete de 3 dias não precisa de precisão de minuto; uma volta a cada 10 min. */
export const INTERVALO_CONVITES_MS = 10 * 60_000;

/**
 * Laço de fundo do workspace do time (ADA-252, ADR-200 §5): o lembrete do convite pendente sai uma vez, 3 dias depois
 * do envio (ou do reenvio). Liga em `aoAtivar` (só a cor ativa) e para na drenagem, como os outros laços.
 */
export function iniciarLacoConvites(p: { servico: Pick<ServicoWorkspaces, "lembrarPendentes">; intervaloMs?: number }): { parar(): Promise<void> } {
  let emVoo: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    if (emVoo) return;
    emVoo = p.servico
      .lembrarPendentes()
      .then((n) => { if (n > 0) log("info", "convites_lembrados", { quantidade: n }); })
      .catch((e: unknown) => log("erro", "laco_convites_falhou", { erro: e instanceof Error ? e.name : "desconhecido" }))
      .finally(() => { emVoo = null; });
  }, p.intervaloMs ?? INTERVALO_CONVITES_MS);
  timer.unref();
  return {
    async parar() {
      clearInterval(timer);
      if (emVoo) await emVoo;
    },
  };
}
