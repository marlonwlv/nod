/**
 * Fila serial por chave (XUM-54): cada operação da mesma sessão/aba espera a anterior terminar, com sucesso ou falha.
 * A falha de uma não contamina a próxima, e a chave sai do mapa quando a fila esvazia (sem vazar memória por bot).
 */
export function criarFilaPorAba(): <T>(chave: string, fn: () => Promise<T>) => Promise<T> {
  const filas = new Map<string, Promise<void>>();
  return <T>(chave: string, fn: () => Promise<T>): Promise<T> => {
    const anterior = filas.get(chave) ?? Promise.resolve();
    const atual = anterior.then(fn);
    const marco = atual.then(() => undefined, () => undefined);
    filas.set(chave, marco);
    void marco.finally(() => { if (filas.get(chave) === marco) filas.delete(chave); });
    return atual;
  };
}
