import type { ResultadoDoCaso, TotaisDeAutonomia } from "../../contracts/autonomia.ts";
import type { GrupoColuna } from "../../contracts/quadro.ts";

/**
 * A classificação de um caso da Autonomia (definido em 2026-12-10, ADR-205, fase 1). Puro e determinístico: o resultado
 * sai só do histórico de mudanças de coluna da tarefa, das colunas do quadro e de dois sinais (respondeu, decidiu).
 * Nenhum modelo lê nada aqui.
 */

/** Uma mudança de coluna da tarefa, na ordem em que aconteceu. */
export type PassoDoCaso = { de: string | null; para: string | null; autor: "pessoa" | "agente" | "regra" };
type ColunaDoCaso = { id: string; grupo: GrupoColuna };

/** A marca "esperando a pessoa" (ADR-162): não é coluna, mas aparece no histórico como status. */
const ESPERA_PESSOA = "voce";

const terminal = (g: GrupoColuna | null): boolean => g === "feito" || g === "fechado";

/**
 * Os passos da volta atual da tarefa: os que vieram depois da última reabertura (saiu de Feito ou Fechado para uma
 * coluna aberta). Uma tarefa reaberta e terminada de novo é um caso novo, e o que aconteceu antes não conta nele.
 */
export function passosDaVolta(passos: readonly PassoDoCaso[], colunas: readonly ColunaDoCaso[]): PassoDoCaso[] {
  const grupo = grupoDe(colunas);
  let corte = 0;
  // O último passo é o que terminou a tarefa agora: a reabertura procurada é anterior a ele.
  for (let i = 0; i < passos.length - 1; i++) {
    const p = passos[i]!;
    if (terminal(grupo(p.de)) && !terminal(grupo(p.para))) corte = i + 1;
  }
  return passos.slice(corte);
}

function grupoDe(colunas: readonly ColunaDoCaso[]): (id: string | null) => GrupoColuna | null {
  const mapa = new Map(colunas.map((c) => [c.id, c.grupo]));
  return (id) => (id === null ? null : mapa.get(id) ?? null);
}

/**
 * O resultado do caso, ou null quando a tarefa terminou sem nunca ter andado (foi criada pronta, ou saiu direto de uma
 * coluna de não iniciado): aí não houve trabalho para medir.
 *
 * `passos`: as mudanças de coluna da volta atual (passosDaVolta), a última sendo a que terminou a tarefa.
 * `respondeu`: a pessoa respondeu uma pergunta da tarefa nesta volta. `decidiu`: ela decidiu um pedido ligado à tarefa.
 */
export function classificarCaso(p: { passos: readonly PassoDoCaso[]; colunas: readonly ColunaDoCaso[]; respondeu: boolean; decidiu: boolean }): ResultadoDoCaso | null {
  const grupo = grupoDe(p.colunas);
  const ordem = new Map(p.colunas.map((c, i) => [c.id, i]));
  const ultimo = p.passos.at(-1);
  if (!ultimo || !terminal(grupo(ultimo.para))) return null;
  const andou = p.passos.some((x) => grupo(x.de) === "iniciado" || grupo(x.para) === "iniciado" || x.de === ESPERA_PESSOA || x.para === ESPERA_PESSOA);
  if (!andou) return null;
  if (grupo(ultimo.para) === "fechado") return ultimo.autor === "pessoa" ? "corrigida" : "falhou";
  // A pessoa devolveu: tirou de uma etapa em andamento para uma coluna aberta que vem antes dela no quadro.
  const devolveu = p.passos.some((x) => {
    if (x.autor !== "pessoa" || grupo(x.de) !== "iniciado" || terminal(grupo(x.para))) return false;
    const de = ordem.get(x.de ?? ""), para = ordem.get(x.para ?? "");
    return de !== undefined && para !== undefined && para < de;
  });
  if (devolveu) return "corrigida";
  const esperou = p.passos.some((x) => x.de === ESPERA_PESSOA || x.para === ESPERA_PESSOA);
  const tirou = p.passos.some((x) => x.autor === "pessoa" && grupo(x.de) === "iniciado");
  return esperou || tirou || p.respondeu || p.decidiu ? "conferida" : "sozinha";
}

/** A tarefa foi reaberta: saiu de uma coluna terminal para uma aberta. */
export function reabriu(passo: PassoDoCaso, colunas: readonly ColunaDoCaso[]): boolean {
  const grupo = grupoDe(colunas);
  return terminal(grupo(passo.de)) && !terminal(grupo(passo.para));
}

/** A tarefa terminou: entrou numa coluna terminal vinda de uma aberta. */
export function terminouAgora(passo: PassoDoCaso, colunas: readonly ColunaDoCaso[]): boolean {
  const grupo = grupoDe(colunas);
  return terminal(grupo(passo.para)) && !terminal(grupo(passo.de));
}

export const TOTAIS_ZERADOS: TotaisDeAutonomia = { sozinha: 0, conferida: 0, corrigida: 0, falhou: 0 };
export const totalDe = (t: TotaisDeAutonomia): number => t.sozinha + t.conferida + t.corrigida + t.falhou;
