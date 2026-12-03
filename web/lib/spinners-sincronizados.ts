/** Definido em 2026-12-02 (XUM-37): os giros equivalentes compartilham a origem da DocumentTimeline.
 * O CSS continua dono da duração, desenho e prefers-reduced-motion; espera tracejada não ganha animação.
 * Só o giro que acabou de nascer é alinhado, sem timer por item nem reinício dos que já estão na tela.
 */
const GIROS = new Set([
  "pf-anel-gira", "qd-giro", "ta-gira", "ds-gira", "giro", "giro-conversa", "nv-gira",
  "cp-gira", "lote-gira", "atz-gira", "rx-mk-giro", "p50-gira", "ob-gira", "pensar-gira",
  "dft-gira", "ouvir-gira",
]);

export function ligarSpinnersSincronizados(): () => void {
  const alinhar = (animacao: Animation): void => {
    if (!(animacao instanceof CSSAnimation) || !GIROS.has(animacao.animationName)) return;
    // O corte global de movimento reduzido pode trocar infinite por uma única iteração.
    if (animacao.effect?.getTiming().iterations !== Infinity) return;
    if (animacao.timeline === document.timeline && animacao.startTime !== 0) animacao.startTime = 0;
  };
  const aoComecar = (evento: AnimationEvent): void => {
    if (!GIROS.has(evento.animationName) || !(evento.target instanceof Element)) return;
    // subtree inclui ::before/::after: os anéis dos avatares do quadro e da tarefa.
    for (const animacao of evento.target.getAnimations({ subtree: true })) alinhar(animacao);
  };
  document.addEventListener("animationstart", aoComecar, true);
  for (const animacao of document.getAnimations()) alinhar(animacao);
  return () => document.removeEventListener("animationstart", aoComecar, true);
}
