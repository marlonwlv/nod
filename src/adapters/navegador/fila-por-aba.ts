/**
 * Fila serial por chave (XUM-54): cada operação da mesma sessão/aba espera a anterior terminar, com sucesso ou falha.
 * A falha de uma não contamina a próxima, e a chave sai do mapa quando a fila esvazia (sem vazar memória por bot).
 *
 * Não é reentrante: chamar a fila de dentro de uma operação da mesma chave espera a si mesma para sempre. Quem usa
 * serializa só a borda (a operação pública) e chama o resto por dentro, sem passar pela fila de novo.
 */
export type FilaPorAba = (<T>(chave: string, fn: () => Promise<T>) => Promise<T>) & {
  /** Quantas chaves têm operação em curso ou esperando (o teste confere que a fila vazia não guarda nada). */
  tamanho(): number;
};

export function criarFilaPorAba(): FilaPorAba {
  const filas = new Map<string, Promise<void>>();
  const naFila = <T>(chave: string, fn: () => Promise<T>): Promise<T> => {
    const anterior = filas.get(chave) ?? Promise.resolve();
    const atual = anterior.then(fn);
    const marco = atual.then(() => undefined, () => undefined);
    filas.set(chave, marco);
    void marco.finally(() => { if (filas.get(chave) === marco) filas.delete(chave); });
    return atual;
  };
  return Object.assign(naFila, { tamanho: () => filas.size });
}
