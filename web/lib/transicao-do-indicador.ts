/** XUM-35: entrega síncrona; só a posição do indicador acompanha o balão novo. */
export function prepararTransicaoDoIndicador(timeline: HTMLElement | null): () => void {
  if (!timeline || timeline.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const regiao = timeline.querySelector<HTMLElement>("#timeline-ao-vivo");
  if (!regiao) return () => {};
  const topo = () => timeline.getBoundingClientRect().top - timeline.scrollTop;
  const anteriores = [...regiao.querySelectorAll<HTMLElement>(".indicador")].map((el) => ({ el, y: el.getBoundingClientRect().top - topo() }));
  const altura = regiao.getBoundingClientRect().height;
  return () => {
    if (!regiao.isConnected) return;
    for (const { el, y } of anteriores) {
      if (!el.isConnected) continue;
      // Uma rajada retoma da posição visível, sem acumular animações nem reiniciar o mascote.
      for (const a of el.getAnimations()) if (a.id === "passagem-indicador") a.cancel();
      const delta = y - (el.getBoundingClientRect().top - topo());
      if (Math.abs(delta) < 1) continue;
      const a = el.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration: 180, easing: "ease-out" });
      a.id = "passagem-indicador";
    }
    if (anteriores.length && !regiao.children.length && altura > 0) {
      // O estado encerrado sai já do DOM/acessibilidade. Só o espaço vazio recolhe.
      regiao.animate([{ height: `${altura}px` }, { height: "0px" }], { duration: 180, easing: "ease-out" });
    }
  };
}
