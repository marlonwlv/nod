/** Barreira explícita: o teste decide quando o trabalho pode continuar. */
export function portao(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}
