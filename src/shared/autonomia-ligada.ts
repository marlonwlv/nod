/**
 * ADR-205 (definido em 2026-12-10): quem tem a Autonomia do quadro ligada. A resposta vem da flag remota
 * `quadro.autonomia` (ADR-170), configurada uma vez em compor.ts, como `configurarTarefaCasa`. Sem configurar (testes,
 * scripts), está desligada para todo mundo: nada é medido nem mostrado.
 *
 * Serve também de freio: desligar a flag para de registrar casos no próximo pedido, sem deploy.
 */
type Quem = { tenantId: string; pessoaId: string };

let ligadaPara: (quem: Quem) => boolean = () => false;

export function configurarAutonomia(fn: (quem: Quem) => boolean): void {
  ligadaPara = fn;
}

export function autonomiaLigada(quem: Quem): boolean {
  return ligadaPara(quem);
}
