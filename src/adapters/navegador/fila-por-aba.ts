/**
 * Fila serial por chave (XUM-54): cada operação da mesma sessão/aba espera a anterior terminar, com sucesso ou falha.
 * A falha de uma não contamina a próxima, e a chave sai do mapa quando a fila esvazia (sem vazar memória por bot).
 *
 * Não é reentrante: chamar a fila de dentro de uma operação da mesma chave espera a si mesma para sempre. Quem usa
 * serializa só a borda (a operação pública) e chama o resto por dentro, sem passar pela fila de novo.
 */
export type FilaPorAba = (<T>(chave: string, fn: () => Promise<T>, rotulo?: string) => Promise<T>) & {
  /** Quantas chaves têm operação em curso ou esperando (o teste confere que a fila vazia não guarda nada). */
  tamanho(): number;
};

/**
 * XUM-70: quem observa a fila recebe, quando a operação começa, o rótulo dela (o id do bot), quanto ela esperou e quantas
 * estavam na frente quando entrou. Só a operação com rótulo é observada (revisão do XUM-70: sem rótulo a chave ia como
 * se fosse o id do bot, e o `cmd:` de dentro de cada operação virava um bot a mais na telemetria); a sem rótulo ainda
 * conta na frente das outras. Erro do observador nunca atrasa nem derruba a operação.
 */
export type ObservadorFila = (rotulo: string, esperaMs: number, aFrente: number) => void;

export function criarFilaPorAba(o: { observar?: ObservadorFila; agora?: () => number } = {}): FilaPorAba {
  const filas = new Map<string, Promise<void>>();
  const agora = o.agora ?? Date.now;
  /** Quantas operações de cada chave entraram e ainda não começaram ou não terminaram (só para o observador). */
  const pendentes = new Map<string, number>();
  const naFila = <T>(chave: string, fn: () => Promise<T>, rotulo?: string): Promise<T> => {
    const anterior = filas.get(chave) ?? Promise.resolve();
    const observar = o.observar;
    let comecou: () => Promise<T> = fn;
    if (observar) {
      const aFrente = pendentes.get(chave) ?? 0;
      pendentes.set(chave, aFrente + 1);
      const entrou = agora();
      if (rotulo !== undefined) {
        comecou = () => {
          try { observar(rotulo, Math.max(0, agora() - entrou), aFrente); } catch { /* a telemetria nunca segura a fila */ }
          return fn();
        };
      }
    }
    const atual = anterior.then(comecou);
    if (observar) {
      const sair = () => { const n = (pendentes.get(chave) ?? 1) - 1; if (n > 0) pendentes.set(chave, n); else pendentes.delete(chave); };
      void atual.then(sair, sair);
    }
    const marco = atual.then(() => undefined, () => undefined);
    filas.set(chave, marco);
    void marco.finally(() => { if (filas.get(chave) === marco) filas.delete(chave); });
    return atual;
  };
  return Object.assign(naFila, { tamanho: () => filas.size });
}
