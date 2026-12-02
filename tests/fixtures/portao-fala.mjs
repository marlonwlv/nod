import { existsSync, watch } from 'node:fs';
import { dirname } from 'node:path';
// Portão explícito: o teste libera cada fala; nenhum relógio determina a ordem.
export async function esperarFala(caminho) {
  if (existsSync(caminho)) return;
  await new Promise((resolve) => {
    const vigia = watch(dirname(caminho), () => conferir());
    function conferir() { if (existsSync(caminho)) { vigia.close(); resolve(); } }
    conferir();
  });
}
