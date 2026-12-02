import type { EmQuarentena } from "../quarentena.ts";

/**
 * As decisões da quarentena (tests/quarentena.ts), puras para o teste conferir sem subir o vitest:
 * - "pula": CI dos passos obrigatórios (CI=1 sem NOD_QUARENTENA): o teste da lista não roda;
 * - "so": o passo da quarentena (NOD_QUARENTENA=so): só os da lista rodam;
 * - "desligada": fora da CI, tudo roda como sempre.
 */
export type ModoDaQuarentena = "pula" | "so" | "desligada";

export function modoDaQuarentena(env: Record<string, string | undefined>): ModoDaQuarentena {
  if (env.NOD_QUARENTENA === "so") return "so";
  return env.CI ? "pula" : "desligada";
}

/** O nome como o vitest mostra: os describe e o it, separados por " > " (sem o arquivo). */
export function nomeCompleto(task: { name: string; suite?: { name: string; suite?: unknown } | undefined }): string {
  const partes: string[] = [task.name];
  let s = task.suite as { name: string; suite?: unknown } | undefined;
  while (s) {
    if (s.name) partes.unshift(s.name);
    s = s.suite as { name: string; suite?: unknown } | undefined;
  }
  return partes.join(" > ");
}

export function papelNaQuarentena(lista: readonly EmQuarentena[], modo: ModoDaQuarentena, arquivo: string, nome: string): { pular: boolean; nota?: string } {
  const item = lista.find((q) => q.arquivo === arquivo && q.teste === nome);
  if (modo === "pula" && item) return { pular: true, nota: `quarentena ${item.issue}` };
  if (modo === "so" && !item) return { pular: true, nota: "fora da quarentena" };
  return { pular: false };
}

/** Os arquivos com teste em quarentena de um projeto do vitest (pela pasta), em ordem, sem repetir. */
export function arquivosEmQuarentena(lista: readonly EmQuarentena[], pasta: string, filtro: (arquivo: string) => boolean = () => true): string[] {
  const prefixo = pasta.endsWith("/") ? pasta : `${pasta}/`;
  return [...new Set(lista.map((q) => q.arquivo).filter((a) => a.startsWith(prefixo) && filtro(a)))].sort();
}
